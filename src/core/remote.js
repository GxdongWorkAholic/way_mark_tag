/**
 * 自托管远端同步（加密 + 签名协议 v1）。
 *
 * 密钥全部由用户在设置里填写的 Token 在前端派生，服务端只保存派生出的 MAC 密钥和密文：
 *   tokenHash = hex(SHA-256(token))                                  用于服务端查找用户
 *   encKey    = HMAC-SHA256(key = token, msg = "waymarktag:enc:v1")  AES-256-GCM 加解密
 *   macKey    = HMAC-SHA256(key = token, msg = "waymarktag:mac:v1")  请求 / 响应 HMAC 签名
 *
 * 接口：{地址}/api/waymarktag/data
 *   请求头：Authorization: Bearer <token>、X-WM-Timestamp（Unix 秒）、
 *           X-WM-Nonce（每次随机的 base64url 串）、X-WM-Signature
 *   请求签名串：METHOD \n /api/waymarktag/data \n TIMESTAMP \n NONCE \n hex(SHA-256(body))
 *               GET 的 body 为空字节；签名 = hex(HMAC-SHA256(macKey, 签名串))
 *   PUT 请求体：AES-256-GCM 加密后的信封
 *               { v: 1, alg: "AES-256-GCM", iv: <base64 12 字节>, ct: <base64 密文+认证标签> }
 *               附加认证数据 AAD = "waymarktag:sync:v1"，明文为 { version, theme, engine, pages }
 *               → 200 / 204 表示保存成功
 *   GET 响应：200 返回 { v: 1, iv, ct, ts, sig }，sig = HMAC-SHA256(macKey,
 *               "RESP\n/api/waymarktag/data\n<ts>\n<iv>\n<ct>")，客户端校验后解密
 *               404 表示该用户还没有保存过数据；401 / 403 表示 Token 无效或签名错误
 *
 * 开启后，本地每次 saveState() 都会防抖推送到远端；扩展启动时会从远端拉取一次。
 */
import { reactive } from 'vue'
import { extensionApi } from './browser'
import { sanitize } from './schema'
import { replaceAll, setSaveHook, snapshot } from './store'
import { toast } from './ui'

export const REMOTE_KEY = 'waymarktag-remote.v1'
export const REMOTE_PATH = '/api/waymarktag/data'

export const remote = reactive({
  enabled: false,
  url: '',
  token: '',
  syncing: false,
  // idle | ok | error
  status: 'idle',
  error: '',
  lastSyncAt: 0
})

/* ---------- 地址校验 ---------- */

export function normalizeRemoteUrl(value) {
  const raw = String(value || '').trim()
  if (!raw) return ''
  let candidate = raw
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) candidate = 'https://' + candidate
  try {
    const parsed = new URL(candidate)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
    const host = parsed.hostname
    if (!host) return ''
    if (/\s/.test(host)) return ''
    // 允许 localhost、域名和 IPv4 / IPv6，拒绝 "not a url" 这类无效主机
    if (host !== 'localhost' && host.indexOf('.') === -1 && host.indexOf(':') === -1) return ''
    const pathname = parsed.pathname.replace(/\/+$/, '')
    return parsed.origin + pathname
  } catch (e) {
    return ''
  }
}

export function validateRemoteConfig(url, token) {
  const normalized = normalizeRemoteUrl(url)
  if (!normalized) return { ok: false, error: '请输入有效的地址（http:// 或 https://）' }
  const trimmed = String(token || '').trim()
  if (!trimmed) return { ok: false, error: '请输入用户 Token' }
  return { ok: true, url: normalized, token: trimmed }
}

function endpointOf(base) {
  return String(base || '').replace(/\/+$/, '') + REMOTE_PATH
}

/* ---------- 加密与签名（WebCrypto） ---------- */

const ENC_LABEL = 'waymarktag:enc:v1'
const MAC_LABEL = 'waymarktag:mac:v1'
const AAD = new TextEncoder().encode('waymarktag:sync:v1')
const MAX_CLOCK_SKEW_SECONDS = 300
const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

function ensureSubtle() {
  const subtle = globalThis.crypto && globalThis.crypto.subtle
  if (!subtle) throw new Error('当前环境不支持加密（需要扩展页面或 HTTPS）')
  return subtle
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

let keyCache = { token: '', keys: null }

async function deriveKeys(token) {
  if (keyCache.token === token && keyCache.keys) return keyCache.keys
  const subtle = ensureSubtle()
  const tokenBytes = textEncoder.encode(token)
  const baseKey = await subtle.importKey('raw', tokenBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const derive = async (label) => new Uint8Array(
    await subtle.sign('HMAC', baseKey, textEncoder.encode(label))
  )
  const encRaw = await derive(ENC_LABEL)
  const macRaw = await derive(MAC_LABEL)
  const aesKey = await subtle.importKey('raw', encRaw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
  const macKey = await subtle.importKey('raw', macRaw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const keys = { aesKey, macKey }
  keyCache = { token, keys }
  return keys
}

async function sha256Hex(bytes) {
  const subtle = ensureSubtle()
  return bytesToHex(new Uint8Array(await subtle.digest('SHA-256', bytes)))
}

async function signHex(macKey, text) {
  const subtle = ensureSubtle()
  return bytesToHex(new Uint8Array(await subtle.sign('HMAC', macKey, textEncoder.encode(text))))
}

async function buildSignedHeaders(keys, token, method, bodyBytes) {
  const timestamp = String(Math.floor(Date.now() / 1000))
  const nonce = bytesToBase64Url(globalThis.crypto.getRandomValues(new Uint8Array(16)))
  const bodyHash = await sha256Hex(bodyBytes)
  const canonical = [method, REMOTE_PATH, timestamp, nonce, bodyHash].join('\n')
  const signature = await signHex(keys.macKey, canonical)
  return {
    Authorization: 'Bearer ' + token,
    'X-WM-Timestamp': timestamp,
    'X-WM-Nonce': nonce,
    'X-WM-Signature': signature
  }
}

/* ---------- 远端读写 ---------- */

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

export async function fetchRemote(base, token) {
  let keys
  try {
    keys = await deriveKeys(token)
  } catch (e) {
    throw new Error((e && e.message) || '初始化加密失败')
  }
  const headers = await buildSignedHeaders(keys, token, 'GET', new Uint8Array(0))
  headers.Accept = 'application/json'

  let response
  try {
    response = await fetch(endpointOf(base), {
      method: 'GET',
      headers,
      cache: 'no-store'
    })
  } catch (e) {
    throw new Error('无法连接到远端地址')
  }
  if (response.status === 404) return { found: false, data: null }
  if (response.status === 401 || response.status === 403) {
    throw new Error(await remoteErrorMessage(response, 'Token 无效或没有权限'))
  }
  if (response.status === 429) {
    throw new Error(await remoteErrorMessage(response, '请求过于频繁，请稍后再试'))
  }
  if (!response.ok) {
    throw new Error(await remoteErrorMessage(response, '远端返回 HTTP ' + response.status))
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
  const expected = await signHex(keys.macKey, canonical)
  if (!constantTimeEqual(expected, envelope.sig.toLowerCase())) {
    throw new Error('远端响应签名校验失败')
  }

  let plainText
  try {
    const subtle = ensureSubtle()
    const plainBuf = await subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(envelope.iv), additionalData: AAD, tagLength: 128 },
      keys.aesKey,
      base64ToBytes(envelope.ct)
    )
    plainText = textDecoder.decode(plainBuf)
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

export async function putRemote(base, token, payload) {
  if (!payload || !Array.isArray(payload.pages)) throw new Error('要同步的数据格式不正确')

  let keys
  try {
    keys = await deriveKeys(token)
  } catch (e) {
    throw new Error((e && e.message) || '初始化加密失败')
  }

  let envelopeText
  try {
    const subtle = ensureSubtle()
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12))
    const cipherBuf = await subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: AAD, tagLength: 128 },
      keys.aesKey,
      textEncoder.encode(JSON.stringify(payload))
    )
    envelopeText = JSON.stringify({
      v: 1,
      alg: 'AES-256-GCM',
      iv: bytesToBase64(iv),
      ct: bytesToBase64(new Uint8Array(cipherBuf))
    })
  } catch (e) {
    throw new Error('数据加密失败')
  }

  const bodyBytes = textEncoder.encode(envelopeText)
  const headers = await buildSignedHeaders(keys, token, 'PUT', bodyBytes)
  headers['Content-Type'] = 'application/json'
  headers.Accept = 'application/json'

  let response
  try {
    response = await fetch(endpointOf(base), {
      method: 'PUT',
      headers,
      body: bodyBytes,
      cache: 'no-store'
    })
  } catch (e) {
    throw new Error('无法连接到远端地址')
  }
  if (response.status === 401 || response.status === 403) {
    throw new Error(await remoteErrorMessage(response, 'Token 无效或没有权限'))
  }
  if (response.status === 429) {
    throw new Error(await remoteErrorMessage(response, '请求过于频繁，请稍后再试'))
  }
  if (!response.ok) {
    throw new Error(await remoteErrorMessage(response, '远端返回 HTTP ' + response.status))
  }
}

/* ---------- 配置持久化 ---------- */

function persistConfig() {
  const cfg = { enabled: remote.enabled, url: remote.url, token: remote.token }
  try { localStorage.setItem(REMOTE_KEY, JSON.stringify(cfg)) } catch (e) { /* 忽略 */ }
  const api = extensionApi()
  if (!api) return
  try {
    const result = api.storage.local.set({ [REMOTE_KEY]: cfg })
    if (result && typeof result.catch === 'function') result.catch(() => {})
  } catch (e) {
    /* 忽略写失败 */
  }
}

export async function loadRemoteConfig() {
  let raw = null
  const api = extensionApi()
  if (api) {
    try {
      const bag = await api.storage.local.get(REMOTE_KEY)
      if (bag && bag[REMOTE_KEY] != null) raw = bag[REMOTE_KEY]
    } catch (e) {
      /* 读不到就走下面的镜像 */
    }
  }
  if (raw == null) {
    try { raw = localStorage.getItem(REMOTE_KEY) } catch (e) { raw = null }
  }
  if (raw == null) return

  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (!parsed || typeof parsed !== 'object') return
    remote.url = typeof parsed.url === 'string' ? parsed.url : ''
    remote.token = typeof parsed.token === 'string' ? parsed.token : ''
    remote.enabled = Boolean(parsed.enabled) && !!remote.url && !!remote.token
  } catch (e) {
    /* 配置损坏就当作未开启 */
  }
}

/* ---------- 开启 / 关闭 ---------- */

export function enableRemote(url, token) {
  remote.enabled = true
  remote.url = url
  remote.token = token
  remote.status = 'idle'
  remote.error = ''
  remote.lastSyncAt = 0
  persistConfig()
}

export function disableRemote() {
  window.clearTimeout(pushTimer)
  pushTimer = 0
  pushQueued = false
  remote.enabled = false
  remote.status = 'idle'
  remote.error = ''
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
    await putRemote(remote.url, remote.token, snapshot())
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

/** 立即把当前本地数据推送到远端（供面板里的手动推送使用） */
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

/** 已开启自托管时，启动后从远端拉取一次；远端为空则上传本地 */
export async function syncOnStartup() {
  if (!remote.enabled || !remote.url || !remote.token) return
  try {
    const { found, data } = await fetchRemote(remote.url, remote.token)
    if (found) {
      if (JSON.stringify(snapshot()) !== JSON.stringify(data)) applyPulledRemote(data)
      remote.status = 'ok'
      remote.error = ''
      remote.lastSyncAt = Date.now()
      return
    }
  } catch (e) {
    remote.status = 'error'
    remote.error = (e && e.message) || '同步失败'
    return
  }
  await runPush(true)
}
