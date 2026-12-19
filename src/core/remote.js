/**
 * 自托管远端同步（加密 + 签名协议 v1）。
 *
 * 前端页面与后端同源部署（Nginx 把 /api 反代到 127.0.0.1:8923），接口固定为相对路径：
 *   {前端页面地址}/api/waymarktag/data
 * Token 由用户在前端连接页填写（或由扩展通过 URL # 片段传入），密钥全部在前端派生：
 *   tokenHash = hex(SHA-256(token))                                  用于服务端查找用户
 *   encKey    = HMAC-SHA256(key = token, msg = "waymarktag:enc:v1")  AES-256-GCM 加解密
 *   macKey    = HMAC-SHA256(key = token, msg = "waymarktag:mac:v1")  请求 / 响应 HMAC 签名
 *
 * 请求头：Authorization: Bearer <token>、X-WM-Timestamp（Unix 秒）、
 *         X-WM-Nonce（每次随机的 base64url 串）、X-WM-Signature
 * 请求签名串：METHOD \n /api/waymarktag/data \n TIMESTAMP \n NONCE \n hex(SHA-256(body))
 *             GET 的 body 为空字节；签名 = hex(HMAC-SHA256(macKey, 签名串))
 * PUT 请求体：AES-256-GCM 加密后的信封
 *             { v: 1, alg: "AES-256-GCM", iv: <base64 12 字节>, ct: <base64 密文+认证标签> }
 *             附加认证数据 AAD = "waymarktag:sync:v1"，明文为 { version, theme, engine, pages }
 *             → 200 / 204 表示保存成功
 * GET 响应：200 返回 { v: 1, iv, ct, ts, sig }，sig = HMAC-SHA256(macKey,
 *             "RESP\n/api/waymarktag/data\n<ts>\n<iv>\n<ct>")，客户端校验后解密
 *             404 表示该用户还没有保存过数据；401 / 403 表示 Token 无效或签名错误
 *
 * 连接后，本地每次 saveState() 都会防抖推送到远端；启动时会从远端拉取一次。
 * 本地存储只保存 Token 配置和最近一次同步的缓存。
 */
import { reactive } from 'vue'
import { gcm } from '@noble/ciphers/aes.js'
import { randomBytes } from '@noble/ciphers/utils.js'
import { hmac } from '@noble/hashes/hmac.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { sanitize } from './schema'
import { replaceAll, setSaveHook, snapshot } from './store'
import { toast } from './ui'

export const REMOTE_KEY = 'waymarktag-remote.v1'
export const REMOTE_PATH = '/api/waymarktag/data'

export const remote = reactive({
  enabled: false,
  token: '',
  syncing: false,
  // idle | ok | error
  status: 'idle',
  error: '',
  lastSyncAt: 0
})

export function validateToken(value) {
  const trimmed = String(value || '').trim()
  if (!trimmed) return { ok: false, error: '请输入用户 Token' }
  return { ok: true, token: trimmed }
}

/* ---------- 加密与签名（纯 JS 实现，HTTP / HTTPS 页面都可用） ---------- */

const ENC_LABEL = 'waymarktag:enc:v1'
const MAC_LABEL = 'waymarktag:mac:v1'
const AAD = new TextEncoder().encode('waymarktag:sync:v1')
const MAX_CLOCK_SKEW_SECONDS = 300
const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

function utf8(text) {
  return textEncoder.encode(text)
}

function bytesToBase64(bytes) {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

function base64ToBytes(value) {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function bytesToHex(bytes) {
  let out = ''
  for (let i = 0; i < bytes.length; i += 1) out += bytes[i].toString(16).padStart(2, '0')
  return out
}

function bytesToBase64Url(bytes) {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

let keyCache = { token: '', raw: null }

/** encKey / macKey 都直接由 Token 做 HMAC-SHA256 派生；不依赖 WebCrypto，普通 HTTP 前端也能加解密 */
function deriveRawKeys(token) {
  if (keyCache.token === token && keyCache.raw) return keyCache.raw
  const tokenBytes = utf8(token)
  const raw = {
    encKey: hmac(sha256, tokenBytes, utf8(ENC_LABEL)),
    macKey: hmac(sha256, tokenBytes, utf8(MAC_LABEL))
  }
  keyCache = { token, raw }
  return raw
}

function sha256Hex(bytes) {
  return bytesToHex(sha256(bytes))
}

function hmacSha256Hex(macKey, text) {
  return bytesToHex(hmac(sha256, macKey, utf8(text)))
}

function buildSignedHeaders(keys, token, method, bodyBytes) {
  const timestamp = String(Math.floor(Date.now() / 1000))
  const nonce = bytesToBase64Url(randomBytes(16))
  const bodyHash = sha256Hex(bodyBytes)
  const canonical = [method, REMOTE_PATH, timestamp, nonce, bodyHash].join('\n')
  const signature = hmacSha256Hex(keys.macKey, canonical)
  return {
    Authorization: 'Bearer ' + token,
    'X-WM-Timestamp': timestamp,
    'X-WM-Nonce': nonce,
    'X-WM-Signature': signature
  }
}

/* ---------- 远端读写 ---------- */

function httpError(message, status) {
  const error = new Error(message)
  error.status = status
  return error
}

/** 尽量读出服务端返回的 { error, message } 细节，方便定位 401/403 的具体原因 */
async function remoteErrorMessage(response, fallback) {
  try {
    const body = await response.json()
    if (body && typeof body.message === 'string' && body.message.trim()) {
      return fallback + '（' + body.message.trim() + '）'
    }
  } catch (e) {
    /* 非 JSON 响应体，用默认提示 */
  }
  return fallback
}

export async function fetchRemote(token) {
  let keys
  try {
    keys = deriveRawKeys(token)
  } catch (e) {
    throw new Error((e && e.message) || '初始化加密失败')
  }
  const headers = buildSignedHeaders(keys, token, 'GET', new Uint8Array(0))
  headers.Accept = 'application/json'

  let response
  try {
    response = await fetch(REMOTE_PATH, {
      method: 'GET',
      headers,
      cache: 'no-store'
    })
  } catch (e) {
    throw new Error('无法连接到同步服务')
  }
  if (response.status === 404) return { found: false, data: null }
  if (response.status === 401 || response.status === 403) {
    throw httpError(await remoteErrorMessage(response, 'Token 无效或没有权限'), response.status)
  }
  if (response.status === 429) {
    throw httpError(await remoteErrorMessage(response, '请求过于频繁，请稍后再试'), response.status)
  }
  if (!response.ok) {
    throw httpError(await remoteErrorMessage(response, '远端返回 HTTP ' + response.status), response.status)
  }

  let envelope
  try {
    envelope = await response.json()
  } catch (e) {
    throw new Error('远端返回的内容不是有效的 JSON')
  }
  if (!envelope || envelope.v !== 1 || typeof envelope.iv !== 'string' || typeof envelope.ct !== 'string'
    || typeof envelope.sig !== 'string' || typeof envelope.ts !== 'number') {
    throw new Error('远端数据格式不正确')
  }

  // 校验响应签名与时间戳，确认内容确实来自持有 Token 的服务端且不是旧响应
  const timestamp = String(envelope.ts)
  if (Math.abs(Math.floor(Date.now() / 1000) - envelope.ts) > MAX_CLOCK_SKEW_SECONDS) {
    throw new Error('远端响应时间戳异常，请校准设备时间')
  }
  const canonical = ['RESP', REMOTE_PATH, timestamp, envelope.iv, envelope.ct].join('\n')
  const expected = hmacSha256Hex(keys.macKey, canonical)
  if (!constantTimeEqual(expected, envelope.sig.toLowerCase())) {
    throw new Error('远端响应签名校验失败')
  }

  let plainText
  try {
    const plain = gcm(keys.encKey, base64ToBytes(envelope.iv), AAD).decrypt(base64ToBytes(envelope.ct))
    plainText = textDecoder.decode(plain)
  } catch (e) {
    throw new Error('远端数据解密失败（Token 不匹配或数据已损坏）')
  }

  let parsed
  try {
    parsed = JSON.parse(plainText)
  } catch (e) {
    throw new Error('远端返回的内容不是有效的 JSON')
  }
  const data = sanitize(parsed)
  if (!data) throw new Error('远端数据格式不正确')
  return { found: true, data }
}

export async function putRemote(token, payload) {
  if (!payload || !Array.isArray(payload.pages)) throw new Error('要同步的数据格式不正确')

  let keys
  try {
    keys = deriveRawKeys(token)
  } catch (e) {
    throw new Error((e && e.message) || '初始化加密失败')
  }

  let envelopeText
  try {
    const iv = randomBytes(12)
    const cipherBytes = gcm(keys.encKey, iv, AAD).encrypt(textEncoder.encode(JSON.stringify(payload)))
    envelopeText = JSON.stringify({
      v: 1,
      alg: 'AES-256-GCM',
      iv: bytesToBase64(iv),
      ct: bytesToBase64(cipherBytes)
    })
  } catch (e) {
    throw new Error('数据加密失败')
  }

  const bodyBytes = textEncoder.encode(envelopeText)
  const headers = buildSignedHeaders(keys, token, 'PUT', bodyBytes)
  headers['Content-Type'] = 'application/json'
  headers.Accept = 'application/json'

  let response
  try {
    response = await fetch(REMOTE_PATH, {
      method: 'PUT',
      headers,
      body: bodyBytes,
      cache: 'no-store'
    })
  } catch (e) {
    throw new Error('无法连接到同步服务')
  }
  if (response.status === 401 || response.status === 403) {
    throw httpError(await remoteErrorMessage(response, 'Token 无效或没有权限'), response.status)
  }
  if (response.status === 429) {
    throw httpError(await remoteErrorMessage(response, '请求过于频繁，请稍后再试'), response.status)
  }
  if (!response.ok) {
    throw httpError(await remoteErrorMessage(response, '远端返回 HTTP ' + response.status), response.status)
  }
}

/* ---------- 配置持久化 ---------- */

function persistConfig() {
  const cfg = { token: remote.token }
  try { localStorage.setItem(REMOTE_KEY, JSON.stringify(cfg)) } catch (e) { /* 忽略 */ }
}

/** 扩展打开前端时会在 URL # 里带 wm_token；读取后保存并清掉地址栏里的 hash */
function adoptTokenFromHash() {
  try {
    const raw = location.hash.startsWith('#') ? location.hash.slice(1) : ''
    if (!raw) return false
    const params = new URLSearchParams(raw)
    const token = params.get('wm_token')
    if (!token || !token.trim()) return false
    remote.token = token.trim()
    remote.enabled = true
    persistConfig()
    params.delete('wm_token')
    const rest = params.toString()
    history.replaceState(null, '', location.pathname + location.search + (rest ? '#' + rest : ''))
    return true
  } catch (e) {
    return false
  }
}

export async function loadRemoteConfig() {
  if (adoptTokenFromHash()) return
  let raw = null
  try { raw = localStorage.getItem(REMOTE_KEY) } catch (e) { raw = null }
  if (raw == null) return

  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (!parsed || typeof parsed !== 'object') return
    remote.token = typeof parsed.token === 'string' ? parsed.token : ''
    // 没有本地模式：只要存有 Token 就视为已配置并启用同步
    remote.enabled = Boolean(remote.token)
  } catch (e) {
    /* 配置损坏就当作未配置 */
  }
}

/* ---------- 配置 ---------- */

export function enableRemote(token) {
  remote.enabled = true
  remote.token = token
  remote.status = 'idle'
  remote.error = ''
  remote.lastSyncAt = 0
  persistConfig()
}

/** 清空连接配置（回到未配置状态，入口连接页会要求重新填写） */
export function clearRemoteConfig() {
  window.clearTimeout(pushTimer)
  pushTimer = 0
  pushQueued = false
  remote.enabled = false
  remote.token = ''
  remote.status = 'idle'
  remote.error = ''
  remote.lastSyncAt = 0
  persistConfig()
}

/* ---------- 拉取并替换本地 ---------- */

let applyingRemote = false

/** 把远端数据应用到本地（不会再把这次替换推回远端） */
export function applyPulledRemote(data) {
  window.clearTimeout(pushTimer)
  pushTimer = 0
  pushQueued = false
  applyingRemote = true
  try {
    replaceAll(data)
  } finally {
    applyingRemote = false
  }
}

/* ---------- 本地修改自动推送 ---------- */

let pushTimer = 0
let pushInFlight = false
let pushQueued = false

function onLocalSaved() {
  if (applyingRemote) return
  if (!remote.enabled) return
  schedulePush(350)
}

function schedulePush(delay) {
  if (!remote.enabled) return
  window.clearTimeout(pushTimer)
  pushTimer = window.setTimeout(() => {
    pushTimer = 0
    runPush(false)
  }, delay)
}

async function runPush(silent) {
  if (!remote.enabled) return
  if (pushInFlight) {
    pushQueued = true
    return
  }
  pushInFlight = true
  remote.syncing = true
  const hadError = remote.status === 'error'
  try {
    await putRemote(remote.token, snapshot())
    remote.status = 'ok'
    remote.error = ''
    remote.lastSyncAt = Date.now()
  } catch (e) {
    remote.status = 'error'
    remote.error = (e && e.message) || '同步失败'
    if (!silent && !hadError) toast('远端同步失败：' + remote.error)
  } finally {
    pushInFlight = false
    remote.syncing = false
    if (pushQueued) {
      pushQueued = false
      runPush(silent)
    }
  }
}

/** 立即把当前本地数据推送到远端（供入口连接页首次上传使用） */
export async function pushNow() {
  window.clearTimeout(pushTimer)
  pushTimer = 0
  await runPush(false)
}

/* ---------- 启动 ---------- */

/** 注册保存钩子，应在挂载前调用 */
export function initRemote() {
  setSaveHook(onLocalSaved)
}

/** 启动后从远端拉取一次；远端为空则上传当前数据。返回 { ok, status?, error? } */
export async function syncOnStartup() {
  if (!remote.enabled || !remote.token) return { ok: false, unconfigured: true }
  try {
    const { found, data } = await fetchRemote(remote.token)
    if (found) {
      if (JSON.stringify(snapshot()) !== JSON.stringify(data)) applyPulledRemote(data)
      remote.status = 'ok'
      remote.error = ''
      remote.lastSyncAt = Date.now()
      return { ok: true }
    }
  } catch (e) {
    remote.status = 'error'
    remote.error = (e && e.message) || '同步失败'
    return { ok: false, status: e && e.status, error: remote.error }
  }
  await runPush(true)
  if (remote.status === 'error') return { ok: false, error: remote.error }
  return { ok: true }
}
