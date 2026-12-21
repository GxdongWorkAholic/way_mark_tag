<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { effectivePermissions, remote } from '../core/remote'
import { ROUTES, navigateRoute } from '../core/routes'
import { toggleTheme } from '../core/store'
import { ui } from '../core/ui'

const trayOpen = ref(false)
const trayWrap = ref(null)

// 工具箱里的按钮由角色权限控制（wmt_toolbar_permission / GET /api/waymarktag/profile）
const TOOL_DEFS = {
  stickyNote: { key: 'stickyNote', label: '便签', open: () => navigateRoute(ROUTES.stickyNote) },
  resetToken: { key: 'resetToken', label: '重置 Token', open: () => navigateRoute(ROUTES.resetToken) }
}

const tools = computed(() => effectivePermissions()
  .map((key) => TOOL_DEFS[key])
  .filter(Boolean))

function openConnect() {
  ui.connect.error = remote.error ? '同步失败：' + remote.error : ''
  ui.connect.open = true
}

function toggleTray() {
  trayOpen.value = !trayOpen.value
}

function openTool(tool) {
  trayOpen.value = false
  tool.open()
}

function onDocPointerDown(event) {
  if (!trayOpen.value) return
  if (trayWrap.value && trayWrap.value.contains(event.target)) return
  trayOpen.value = false
}

function onDocKeydown(event) {
  if (event.key === 'Escape') trayOpen.value = false
}

onMounted(() => {
  document.addEventListener('pointerdown', onDocPointerDown)
  document.addEventListener('keydown', onDocKeydown)
})

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocPointerDown)
  document.removeEventListener('keydown', onDocKeydown)
})
</script>

<template>
  <header class="topbar">
    <div class="brand"><span class="brand-dot" aria-hidden="true"></span>WayMarkTag</div>
    <div class="top-actions">
      <div class="toolbox-wrap" ref="trayWrap">
        <button
          type="button"
          class="icon-btn icon-btn--icon"
          id="toolboxBtn"
          title="工具箱"
          aria-label="工具箱"
          aria-haspopup="menu"
          aria-controls="toolboxTray"
          :aria-expanded="trayOpen ? 'true' : 'false'"
          @click="toggleTray"
        >
          <svg class="od-icon icon-16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h16v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8Z"/><path d="M9 8V6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2"/><path d="M4 13h16"/><path d="M12 13v3"/></svg>
        </button>

        <div v-if="trayOpen" id="toolboxTray" class="toolbox-tray" role="menu" aria-label="工具箱">
          <button
            v-for="tool in tools"
            :key="tool.key"
            type="button"
            class="tray-item"
            role="menuitem"
            :title="tool.label"
            :aria-label="tool.label"
            @click="openTool(tool)"
          >
            <span class="tray-icon" aria-hidden="true">
              <svg v-if="tool.key === 'resetToken'" class="od-icon icon-20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="8.5" cy="15.5" r="4"/><path d="m11.4 12.6 8.1-8.1"/><path d="m16.4 7.6 2.6 2.6"/><path d="m19.4 4.6 2 2"/></svg>
              <svg v-else class="od-icon icon-20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4h14a1 1 0 0 1 1 1v10l-5 5H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z"/><path d="M15 20v-4a1 1 0 0 1 1-1h4"/><path d="M8 9h8M8 13h5"/></svg>
            </span>
          </button>
          <p v-if="!tools.length" class="tray-empty">暂无可用工具</p>
        </div>
      </div>

      <button
        v-if="remote.status === 'error'"
        type="button"
        class="icon-btn icon-btn--icon connect-alert"
        id="connectBtn"
        title="同步失败，点击重新连接"
        aria-label="同步失败，点击重新连接"
        @click="openConnect"
      >
        <svg class="od-icon icon-16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M12 8v5M12 16.5v.01"/><path d="M10.3 4.2 2.7 17.5A1.8 1.8 0 0 0 4.3 20h15.4a1.8 1.8 0 0 0 1.6-2.5L13.7 4.2a2 2 0 0 0-3.4 0Z"/></svg>
        <span class="sr-only">同步失败</span>
      </button>
      <button type="button" class="icon-btn icon-btn--icon" id="themeToggle" aria-label="切换明暗主题" title="切换明暗主题" @click="toggleTheme">
        <svg class="od-icon icon-16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 0 0 16Z" fill="currentColor" stroke="none"/></svg>
      </button>
      <button type="button" class="icon-btn" id="settingsBtn" aria-haspopup="dialog" aria-controls="settingsDialog" title="设置" @click="ui.settings.open = true">
        <svg class="od-icon icon-16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h9M17 17h3"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="15" cy="17" r="2"/></svg>
        <span class="btn-label">设置</span>
      </button>
    </div>
  </header>
</template>
