<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ENGINES, clone, countNodes, sanitize, totalSites } from '../core/schema'
import {
  addPagePrompt,
  deletePagePrompt,
  renamePagePrompt
} from '../core/menus'
import { extensionApi } from '../core/browser'
import {
  applyPulledRemote,
  disableRemote,
  enableRemote,
  fetchRemote,
  pushNow,
  remote,
  validateRemoteConfig
} from '../core/remote'
import { moveArrayItem, replaceAll, saveState, setEngine, setTheme, snapshot, state } from '../core/store'
import { askConfirm, toast, ui } from '../core/ui'

const dialogEl = ref(null)
const listEl = ref(null)
const importEl = ref(null)
const remoteAddrEl = ref(null)
const remoteDialogEl = ref(null)

const draggingId = ref(null)

watch(() => ui.settings.open, async (open) => {
  if (!open) return
  await nextTick()
  if (dialogEl.value && !dialogEl.value.open) dialogEl.value.showModal()
})

function close() {
  if (dialogEl.value) dialogEl.value.close()
}

function onClose() {
  ui.settings.open = false
  if (remoteDialogEl.value && remoteDialogEl.value.open) remoteDialogEl.value.close()
  remotePanel.value = false
}

/* ---------- 自托管 ---------- */

const remotePanel = ref(false)
const remoteAddr = ref('')
const remoteToken = ref('')
const remoteError = ref('')
const remoteBusy = ref(false)

const remoteStatus = computed(() => {
  if (!remote.enabled) return { kind: 'off', text: '未开启' }
  if (remote.syncing) return { kind: 'busy', text: '同步中…' }
  if (remote.status === 'error') return { kind: 'error', text: '同步失败：' + remote.error }
  if (remote.lastSyncAt) return { kind: 'ok', text: '已连接，最近同步 ' + formatClock(remote.lastSyncAt) }
  return { kind: 'ok', text: '已连接' }
})

function formatClock(ts) {
  const d = new Date(ts)
  const pad = (n) => String(n).padStart(2, '0')
  return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds())
}

function openRemotePanel() {
  remoteAddr.value = remote.url
  remoteToken.value = remote.token
  remoteError.value = ''
  remotePanel.value = true
  nextTick(() => {
    const dlg = remoteDialogEl.value
    if (dlg && !dlg.open) dlg.showModal()
    if (remoteAddrEl.value) remoteAddrEl.value.focus()
  })
}

function closeRemoteDialog() {
  const dlg = remoteDialogEl.value
  if (dlg && dlg.open) dlg.close()
  remotePanel.value = false
  remoteError.value = ''
}

function closeRemotePanel() {
  if (remoteBusy.value) return
  closeRemoteDialog()
}

function onRemoteClose() {
  remotePanel.value = false
  remoteError.value = ''
  remoteBusy.value = false
}

function onRemoteCancel(event) {
  if (remoteBusy.value) {
    event.preventDefault()
    return
  }
  remoteError.value = ''
}

async function ensureOriginPermission(url) {
  const api = extensionApi()
  if (!api || !api.permissions || typeof api.permissions.request !== 'function') return true
  let pattern
  try {
    const parsed = new URL(url)
    pattern = parsed.protocol + '//' + parsed.hostname + '/*'
  } catch (e) {
    return true
  }
  try {
    return Boolean(await api.permissions.request({ origins: [pattern] }))
  } catch (e) {
    return false
  }
}

async function onConnect() {
  if (remoteBusy.value) return
  remoteError.value = ''

  const checked = validateRemoteConfig(remoteAddr.value, remoteToken.value)
  if (!checked.ok) {
    remoteError.value = checked.error
    return
  }

  remoteBusy.value = true
  try {
    const granted = await ensureOriginPermission(checked.url)
    if (!granted) {
      remoteError.value = '未获得访问该地址的权限，请重试并在弹窗中允许'
      return
    }

    let result
    try {
      result = await fetchRemote(checked.url, checked.token)
    } catch (e) {
      remoteError.value = (e && e.message) || '连接失败'
      return
    }

    if (result.found) {
      if (JSON.stringify(snapshot()) === JSON.stringify(result.data)) {
        enableRemote(checked.url, checked.token)
        remote.status = 'ok'
        remote.lastSyncAt = Date.now()
        closeRemoteDialog()
        toast('已连接自托管')
        return
      }
      const incoming = result.data
      askConfirm({
        title: '从远端拉取数据',
        message: '远端已有 ' + incoming.pages.length + ' 个分页、' + totalSites(incoming.pages)
          + ' 个网站，将替换本地当前数据，并开启自托管同步。',
        okLabel: '拉取并开启',
        onOk: () => {
          enableRemote(checked.url, checked.token)
          applyPulledRemote(incoming)
          remote.status = 'ok'
          remote.lastSyncAt = Date.now()
          closeRemoteDialog()
          toast('已从远端拉取数据，自托管已开启')
        }
      })
      return
    }

    // 远端还没有这个用户的数据：开启自托管并把本地数据上传上去
    const previous = { enabled: remote.enabled, url: remote.url, token: remote.token }
    enableRemote(checked.url, checked.token)
    await pushNow()
    if (remote.status === 'error') {
      const message = remote.error
      if (previous.enabled) {
        enableRemote(previous.url, previous.token)
      } else {
        disableRemote()
      }
      remoteError.value = '上传本地数据失败：' + message
      return
    }
    closeRemoteDialog()
    toast('已开启自托管并上传本地数据')
  } finally {
    remoteBusy.value = false
  }
}

async function onPushNow() {
  if (remoteBusy.value || !remote.enabled) return
  remoteError.value = ''
  remoteBusy.value = true
  try {
    await pushNow()
    if (remote.status === 'ok') toast('已推送到远端')
    else remoteError.value = '推送失败：' + remote.error
  } finally {
    remoteBusy.value = false
  }
}

function onDisconnect() {
  askConfirm({
    title: '关闭自托管',
    message: '关闭后本地修改不再自动同步到远端，已保存在远端的数据会保留。',
    okLabel: '关闭',
    danger: true,
    onOk: () => {
      disableRemote()
      remoteAddr.value = ''
      remoteToken.value = ''
      remoteError.value = ''
      closeRemoteDialog()
      toast('已关闭自托管')
    }
  })
}

/* ---------- 分页排序 ---------- */

const pmDrag = { pointerId: null, id: null, startX: 0, startY: 0, active: false, snapshot: null }

function onPmPointerDown(event) {
  if (event.pointerType === 'touch') return
  if (event.button !== 0) return
  if (!event.target.closest || !event.target.closest('.pm-grip')) return
  const row = event.target.closest('.pm-row')
  if (!row) return
  pmDrag.pointerId = event.pointerId
  pmDrag.id = row.dataset.pageId
  pmDrag.startX = event.clientX
  pmDrag.startY = event.clientY
  pmDrag.active = false
  pmDrag.snapshot = state.pages.map((page) => page.id)
}

function onPmPointerMove(event) {
  if (pmDrag.pointerId === null || event.pointerId !== pmDrag.pointerId) return
  const dx = event.clientX - pmDrag.startX
  const dy = event.clientY - pmDrag.startY

  if (!pmDrag.active) {
    if (Math.sqrt(dx * dx + dy * dy) < 6) return
    pmDrag.active = true
    draggingId.value = pmDrag.id
    document.body.classList.add('is-row-dragging')
  }
  if (event.cancelable) event.preventDefault()

  const rows = Array.from(listEl.value.querySelectorAll('.pm-row'))
  let refIndex = rows.length
  for (let i = 0; i < rows.length; i += 1) {
    const rect = rows[i].getBoundingClientRect()
    if (event.clientY < rect.top + rect.height / 2) { refIndex = i; break }
  }

  const from = state.pages.findIndex((page) => page.id === pmDrag.id)
  let to = refIndex
  if (from < to) to -= 1
  if (to === from || to < 0 || to >= state.pages.length) return
  moveArrayItem(state.pages, from, to)
}

function onPmPointerUp(event) {
  if (pmDrag.pointerId === null || event.pointerId !== pmDrag.pointerId) return
  const wasActive = pmDrag.active
  pmDrag.pointerId = null
  pmDrag.active = false
  draggingId.value = null
  document.body.classList.remove('is-row-dragging')
  if (wasActive) {
    saveState()
    toast('已调整分页顺序')
  }
}

function onPmPointerCancel() {
  if (pmDrag.active && pmDrag.snapshot) {
    const rank = new Map(pmDrag.snapshot.map((id, index) => [id, index]))
    state.pages.sort((a, b) => rank.get(a.id) - rank.get(b.id))
  }
  pmDrag.pointerId = null
  pmDrag.active = false
  draggingId.value = null
  document.body.classList.remove('is-row-dragging')
}

/* ---------- 导入 / 导出 ---------- */

function exportData() {
  const payload = {
    app: 'waymarktag-start',
    version: 3,
    exportedAt: new Date().toISOString(),
    theme: state.theme,
    engine: state.engine,
    pages: clone(state.pages)
  }
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const now = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  const stamp = String(now.getFullYear()) + pad(now.getMonth() + 1) + pad(now.getDate())
    + pad(now.getHours()) + pad(now.getMinutes()) + pad(now.getSeconds())
  // 同一秒内多次导出也不会重名
  const rand = Math.random().toString(36).slice(2, 6).padEnd(4, '0')
  const link = document.createElement('a')
  link.href = url
  link.download = 'WayMarkTag-' + stamp + '-' + rand + '.json'
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  toast('已导出备份文件')
}

function triggerImport() {
  if (!importEl.value) return
  importEl.value.value = ''
  importEl.value.click()
}

async function onImportFile() {
  const file = importEl.value && importEl.value.files && importEl.value.files[0]
  if (!file) return

  let text
  try {
    text = await file.text()
  } catch (e) {
    toast('读取文件失败，请重试')
    return
  }

  let parsed = null
  try { parsed = JSON.parse(text) } catch (e) { parsed = null }

  const incoming = sanitize(parsed)
  if (!incoming) {
    toast('文件格式不正确，未导入任何内容')
    return
  }

  askConfirm({
    title: '导入备份',
    message: '将用备份中的 ' + incoming.pages.length + ' 个分页、' + totalSites(incoming.pages)
      + ' 个网站完整替换当前数据，现在的分页、文件夹和网站都会被清掉。',
    okLabel: '导入',
    onOk: () => {
      replaceAll(incoming)
      toast('导入完成')
    }
  })
}

onMounted(() => {
  if (listEl.value) listEl.value.addEventListener('pointerdown', onPmPointerDown)
  window.addEventListener('pointermove', onPmPointerMove, { passive: false })
  window.addEventListener('pointerup', onPmPointerUp)
  window.addEventListener('pointercancel', onPmPointerCancel)
})

onBeforeUnmount(() => {
  if (listEl.value) listEl.value.removeEventListener('pointerdown', onPmPointerDown)
  window.removeEventListener('pointermove', onPmPointerMove)
  window.removeEventListener('pointerup', onPmPointerUp)
  window.removeEventListener('pointercancel', onPmPointerCancel)
})
</script>

<template>
  <dialog id="settingsDialog" class="settings" aria-labelledby="settingsTitle" ref="dialogEl" @close="onClose">
    <div class="dlg-head settings-head">
      <h2 id="settingsTitle">设置</h2>
      <button type="button" class="dlg-close" aria-label="关闭" @click="close">
        <svg class="od-icon icon-17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>
      </button>
    </div>
    <div class="settings-scroll">
      <h3>主题</h3>
      <fieldset class="seg">
        <legend class="sr-only">主题</legend>
        <label class="seg-item">
          <input type="radio" name="theme" value="light" :checked="state.theme === 'light'" @change="setTheme('light')">
          <span class="swatch swatch-light" aria-hidden="true"><i></i><i></i><i></i></span>
          <span class="seg-label">浅色</span>
        </label>
        <label class="seg-item">
          <input type="radio" name="theme" value="dark" :checked="state.theme === 'dark'" @change="setTheme('dark')">
          <span class="swatch swatch-dark" aria-hidden="true"><i></i><i></i><i></i></span>
          <span class="seg-label">深色</span>
        </label>
      </fieldset>

      <h3>默认搜索引擎</h3>
      <label class="sr-only" for="engineSelect">默认搜索引擎</label>
      <select class="select" id="engineSelect" :value="state.engine" @change="setEngine($event.target.value)">
        <option v-for="engine in ENGINES" :key="engine.id" :value="engine.id">{{ engine.name }}</option>
      </select>

      <h3>分页管理</h3>
      <div class="pm-list" id="pageManage" ref="listEl">
        <div
          v-for="page in state.pages"
          :key="page.id"
          class="pm-row"
          :class="{ 'is-dragging': draggingId === page.id }"
          :data-page-id="page.id"
        >
          <span class="pm-grip" title="拖动调整顺序" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="13" height="18" fill="currentColor" aria-hidden="true"><circle cx="9" cy="6" r="1.4"/><circle cx="15" cy="6" r="1.4"/><circle cx="9" cy="12" r="1.4"/><circle cx="15" cy="12" r="1.4"/><circle cx="9" cy="18" r="1.4"/><circle cx="15" cy="18" r="1.4"/></svg>
          </span>
          <button type="button" class="pm-name" title="点击重命名" @click="renamePagePrompt(page)">{{ page.name }}</button>
          <span class="pm-count">{{ countNodes(page.items) }} 项</span>
          <button
            type="button"
            class="pm-btn pm-del"
            :aria-label="'删除分页 ' + page.name"
            :disabled="state.pages.length <= 1"
            @click="deletePagePrompt(page)"
          >×</button>
        </div>
      </div>
      <button type="button" class="btn btn-block" id="addPageBtn" @click="addPagePrompt">新增分页</button>
      <p class="hint">拖动分页左侧的手柄可调整顺序。</p>

      <h3>本地备份</h3>
      <div class="data-actions">
        <button type="button" class="btn btn-primary" id="exportBtn" @click="exportData">导出备份</button>
        <button type="button" class="btn" id="importBtn" @click="triggerImport">导入备份</button>
      </div>
      <p class="hint">备份为 JSON 文件，包含所有分页、网站、文件夹、搜索引擎和主题设置。导入会替换当前数据。</p>

      <h3>数据</h3>
      <div class="data-actions data-actions-single">
        <button type="button" class="btn" id="selfHostBtn" @click="openRemotePanel">自托管</button>
      </div>
      <p class="remote-status" :class="'is-' + remoteStatus.kind">
        <i aria-hidden="true"></i>
        <span>{{ remoteStatus.text }}</span>
      </p>
      <p class="hint">开启自托管后，会从远端拉取该 Token 用户名下的数据；此后本地所有修改都会自动保存到远端。Token 只保存在本机，不会写入备份文件。</p>
    </div>
    <input type="file" id="importFile" accept=".json,application/json" hidden ref="importEl" @change="onImportFile">
  </dialog>

  <dialog
    id="remoteDialog"
    class="remote-panel"
    aria-labelledby="remoteTitle"
    ref="remoteDialogEl"
    @close="onRemoteClose"
    @cancel="onRemoteCancel"
  >
    <form novalidate @submit.prevent="onConnect">
      <div class="dlg-head">
        <h2 id="remoteTitle">自托管</h2>
        <button type="button" class="dlg-close" aria-label="关闭" :disabled="remoteBusy" @click="closeRemotePanel">
          <svg class="od-icon icon-17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>
        </button>
      </div>
      <div class="remote-body">
        <div class="field">
          <label for="remoteAddr">地址</label>
          <input
            id="remoteAddr"
            ref="remoteAddrEl"
            v-model="remoteAddr"
            type="text"
            inputmode="url"
            autocomplete="off"
            spellcheck="false"
            placeholder="https://sync.example.com"
            :disabled="remoteBusy"
            @input="remoteError = ''"
          >
        </div>
        <div class="field">
          <label for="remoteToken">用户 Token</label>
          <input
            id="remoteToken"
            v-model="remoteToken"
            type="password"
            autocomplete="off"
            spellcheck="false"
            placeholder="请输入用户 Token"
            :disabled="remoteBusy"
            @input="remoteError = ''"
          >
        </div>
        <p class="field-error remote-error" role="alert" v-if="remoteError">{{ remoteError }}</p>
        <p class="hint">连接后会读取远端保存的同格式 JSON；远端有数据时会替换本地，远端为空时会把本地数据上传。</p>
      </div>
      <div class="remote-foot">
        <button v-if="remote.enabled" type="button" class="btn remote-disconnect" :disabled="remoteBusy" @click="onDisconnect">断开</button>
        <span class="od-fill"></span>
        <button v-if="remote.enabled" type="button" class="btn" :disabled="remoteBusy" @click="onPushNow">{{ remote.syncing ? '同步中…' : '立即推送' }}</button>
        <button type="submit" class="btn btn-primary" :disabled="remoteBusy">{{ remoteBusy ? '连接中…' : '保存并拉取' }}</button>
      </div>
    </form>
  </dialog>
</template>
