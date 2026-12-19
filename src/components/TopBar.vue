<script setup>
import { remote } from '../core/remote'
import { toggleTheme } from '../core/store'
import { ui } from '../core/ui'

function openConnect() {
  ui.connect.error = remote.error ? '同步失败：' + remote.error : ''
  ui.connect.open = true
}
</script>

<template>
  <header class="topbar">
    <div class="brand"><span class="brand-dot" aria-hidden="true"></span>WayMarkTag</div>
    <div class="top-actions">
      <button
        v-if="remote.status === 'error'"
        type="button"
        class="icon-btn connect-alert"
        id="connectBtn"
        title="同步失败，点击重新连接"
        aria-label="同步失败，点击重新连接"
        @click="openConnect"
      >
        <svg class="od-icon icon-16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M12 8v5M12 16.5v.01"/><path d="M10.3 4.2 2.7 17.5A1.8 1.8 0 0 0 4.3 20h15.4a1.8 1.8 0 0 0 1.6-2.5L13.7 4.2a2 2 0 0 0-3.4 0Z"/></svg>
        <span class="sr-only">同步失败</span>
      </button>
      <button type="button" class="icon-btn" id="themeToggle" aria-label="切换明暗主题" @click="toggleTheme">
        <svg class="od-icon icon-16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 0 0 16Z" fill="currentColor" stroke="none"/></svg>
      </button>
      <button type="button" class="icon-btn" id="settingsBtn" aria-haspopup="dialog" aria-controls="settingsDialog" @click="ui.settings.open = true">
        <svg class="od-icon icon-16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h9M17 17h3"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="15" cy="17" r="2"/></svg>
        <span class="btn-label">设置</span>
      </button>
    </div>
  </header>
</template>
