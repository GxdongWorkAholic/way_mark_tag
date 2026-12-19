<script setup>
import { computed, ref } from 'vue'
import { hmac } from '@noble/hashes/hmac.js'
import { sha256 } from '@noble/hashes/sha2.js'

import { toast } from '../core/ui'

const MAC_LABEL = 'waymarktag:mac:v1'
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
const TOKEN_LENGTH = 32

const encoder = new TextEncoder()

function bytesToHex(bytes) {
  let out = ''
  for (let i = 0; i < bytes.length; i += 1) out += bytes[i].toString(16).padStart(2, '0')
  return out
}

/** 均匀取随机字符：用拒绝采样避免取模偏差 */
function randomToken(length = TOKEN_LENGTH) {
  const limit = 256 - (256 % ALPHABET.length)
  let out = ''
  while (out.length < length) {
    const buf = new Uint8Array(length * 2)
    crypto.getRandomValues(buf)
    for (let i = 0; i < buf.length && out.length < length; i += 1) {
      if (buf[i] < limit) out += ALPHABET[buf[i] % ALPHABET.length]
    }
  }
  return out
}

const userId = ref('waymarktag')
const token = ref(randomToken())

const username = computed(() => userId.value.trim())
const usernameError = computed(() => (username.value ? '' : '请输入用户 ID（wmt_user.username）'))

const sql = computed(() => {
  if (!username.value) return ''
  const tokenBytes = encoder.encode(token.value)
  const tokenHash = bytesToHex(sha256(tokenBytes))
  const macKey = bytesToHex(hmac(sha256, tokenBytes, encoder.encode(MAC_LABEL)))
  const sqlUsername = username.value.replace(/'/g, "''")
  return `INSERT INTO wmt_user (username, token_hash, mac_key) VALUES ('${sqlUsername}', '${tokenHash}', '${macKey}')
ON CONFLICT (username) DO UPDATE SET token_hash = EXCLUDED.token_hash, mac_key = EXCLUDED.mac_key;`
})

function regenerate() {
  token.value = randomToken()
  toast('已生成新 Token')
}

function legacyCopy(text) {
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  } catch (e) {
    return false
  }
}

async function copyText(text) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch (e) {
      return legacyCopy(text)
    }
  }
  return legacyCopy(text)
}

async function copy(text, okMessage) {
  if (!text) {
    if (usernameError.value) toast(usernameError.value)
    return
  }
  const ok = await copyText(text)
  toast(ok ? okMessage : '复制失败，请手动选择复制')
}
</script>

<template>
  <div class="connect-page token-page">
    <div class="connect-card token-card">
      <div class="connect-brand">
        <span class="brand-dot" aria-hidden="true"></span>
        WayMarkTag
      </div>
      <h1 class="connect-title">生成 Token 与 SQL</h1>
      <p class="connect-lead">输入用户 ID，生成一串 32 位大小写字母 + 数字的随机 Token，并给出写入数据库的 SQL。SQL 里只有摘要，不含 Token 明文。</p>

      <div class="token-body">
        <div class="field">
          <label for="tokenUserId">用户 ID（wmt_user.username）</label>
          <div class="token-row">
            <input
              id="tokenUserId"
              v-model="userId"
              type="text"
              autocomplete="off"
              spellcheck="false"
              placeholder="例如 waymarktag"
            >
            <button type="button" class="btn btn-primary token-btn" @click="regenerate">重新生成 Token</button>
          </div>
        </div>

        <div class="field">
          <label for="tokenValue">Token（只在浏览器里生成，填入扩展/前端连接页）</label>
          <div class="token-row">
            <input id="tokenValue" :value="token" type="text" readonly class="token-mono">
            <button type="button" class="btn token-btn" @click="copy(token, 'Token 已复制')">复制 Token</button>
          </div>
        </div>

        <div class="field">
          <label for="tokenSql">在 waymarktag 数据库执行的 SQL</label>
          <textarea id="tokenSql" :value="sql" class="token-sql" readonly spellcheck="false" rows="6"></textarea>
          <div class="token-actions">
            <button type="button" class="btn" @click="copy(sql, 'SQL 已复制')">复制 SQL</button>
          </div>
        </div>

        <p class="connect-error" role="alert" v-if="usernameError">{{ usernameError }}</p>
      </div>

      <p class="connect-hint">
        数据库 <code>wmt_user</code> 只保存 <code>token_hash = SHA-256(token)</code> 和 <code>mac_key = HMAC-SHA256(token, "waymarktag:mac:v1")</code>，不保存 Token 明文；同名用户已存在时 SQL 会更新它的 Token（旧 Token 立即失效）。由于数据库里只有摘要，无法从数据库反推 Token，请先复制保存好上面生成的 Token。
      </p>
    </div>
    <p class="connect-foot">WayMarkTag · 自托管加密同步</p>
  </div>
</template>

<style scoped>
.token-card { width: min(660px, 100%); }

.token-body { margin-top: 24px; }

.token-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.token-row input { flex: 1 1 auto; min-width: 0; }

.token-card .field input {
  height: 48px;
  padding: 0 14px;
  border-radius: 12px;
  border-color: var(--stroke);
  background: var(--field);
  font-size: 15px;
  transition: border-color var(--dur) var(--ease), box-shadow var(--dur) var(--ease);
}

.token-card .field input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}

.token-card .field input:read-only { color: var(--text); }

.token-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 14px !important; }

.token-btn { flex: none; height: 48px; padding: 0 16px; border-radius: 12px; }

.token-sql {
  display: block;
  width: 100%;
  padding: 12px 14px;
  border: 1px solid var(--stroke);
  border-radius: 12px;
  background: var(--field);
  color: var(--text);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12.5px;
  line-height: 1.6;
  resize: vertical;
  outline: none;
  user-select: text;
  -webkit-user-select: text;
  transition: border-color var(--dur) var(--ease), box-shadow var(--dur) var(--ease);
}

.token-sql:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}

.token-actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 10px;
}

@media (max-width: 560px) {
  .token-row { flex-wrap: wrap; }
  .token-row input { flex-basis: 100%; }
  .token-btn { width: 100%; }
}
</style>
