<script setup>
import { computed, nextTick, onMounted, ref } from 'vue'
import {
  applyPulledRemote,
  clearRemoteConfig,
  enableRemote,
  fetchRemote,
  loadProfile,
  pushNow,
  remote,
  validateToken
} from '../core/remote'
import { snapshot } from '../core/store'
import { toast, ui } from '../core/ui'

const tokenEl = ref(null)
const token = ref(remote.token || '')
const showToken = ref(false)
const busy = ref(false)
const error = ref(ui.connect.error || '')

// 还没有配置过时不能返回（没有本地模式，必须先连上自托管服务）
const required = computed(() => !remote.enabled)

onMounted(() => {
  nextTick(() => {
    if (tokenEl.value) tokenEl.value.focus()
  })
})

function closePage() {
  if (busy.value) return
  ui.connect.open = false
  ui.connect.error = ''
}

async function onConnect() {
  if (busy.value) return
  error.value = ''

  const checked = validateToken(token.value)
  if (!checked.ok) {
    error.value = checked.error
    return
  }

  busy.value = true
  try {
    let result
    try {
      result = await fetchRemote(checked.token)
    } catch (e) {
      error.value = (e && e.message) || '连接失败'
      return
    }

    if (result.found) {
      enableRemote(checked.token)
      if (JSON.stringify(snapshot()) !== JSON.stringify(result.data)) {
        applyPulledRemote(result.data)
      }
      remote.status = 'ok'
      remote.error = ''
      remote.lastSyncAt = Date.now()
      await loadProfile()
      ui.connect.open = false
      ui.connect.error = ''
      toast('已连接，已同步远端数据')
      return
    }

    // 远端还没有这个用户的数据：把当前数据上传上去
    const previousToken = remote.enabled ? remote.token : null
    enableRemote(checked.token)
    await pushNow()
    if (remote.status === 'error') {
      const message = remote.error
      if (previousToken) {
        enableRemote(previousToken)
      } else {
        clearRemoteConfig()
      }
      error.value = '上传当前数据失败：' + message
      return
    }
    await loadProfile()
    ui.connect.open = false
    ui.connect.error = ''
    toast('已连接，已上传当前数据')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="connect-page">
    <div class="connect-card">
      <div class="connect-brand">
        <span class="brand-dot" aria-hidden="true"></span>
        WayMarkTag
      </div>
      <h1 class="connect-title">连接自托管服务</h1>
      <p class="connect-lead">输入用户 Token，连接当前站点同源的同步服务，之后所有修改都会加密后自动同步。</p>

      <form class="connect-form" novalidate @submit.prevent="onConnect">
        <div class="field">
          <label for="connectToken">用户 Token</label>
          <div class="connect-token">
            <input
              id="connectToken"
              ref="tokenEl"
              v-model="token"
              :type="showToken ? 'text' : 'password'"
              autocomplete="off"
              spellcheck="false"
              placeholder="请输入用户 Token"
              :disabled="busy"
              @input="error = ''"
            >
            <button
              type="button"
              class="connect-token-toggle"
              :aria-label="showToken ? '隐藏 Token' : '显示 Token'"
              :disabled="busy"
              @click="showToken = !showToken"
            >{{ showToken ? '隐藏' : '显示' }}</button>
          </div>
        </div>

        <p class="connect-error" role="alert" v-if="error">{{ error }}</p>

        <button type="submit" class="btn btn-primary connect-submit" :disabled="busy">
          <span v-if="busy" class="connect-spinner" aria-hidden="true"></span>
          {{ busy ? '连接中…' : '连接并同步' }}
        </button>
      </form>

      <p class="connect-hint">
        同步接口固定为当前站点的 <code>/api/waymarktag/data</code>（由 Nginx / Caddy 转发到后端 127.0.0.1:8923）。连接后会读取远端保存的数据：远端有数据时使用远端数据，远端为空时上传当前数据。
      </p>
      <p class="connect-hint connect-hint-compact" v-if="!required">
        如果是从扩展打开本页，也可以点击浏览器工具栏的 WayMarkTag 图标更新 Token。
      </p>

      <div v-if="!required" class="connect-back-row">
        <button type="button" class="connect-back" :disabled="busy" @click="closePage">返回（使用缓存数据）</button>
      </div>
    </div>
    <p class="connect-foot">WayMarkTag · 自托管加密同步</p>
  </div>
</template>
