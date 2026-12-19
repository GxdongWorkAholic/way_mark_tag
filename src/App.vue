<script setup>
import TopBar from './components/TopBar.vue'
import ClockHero from './components/ClockHero.vue'
import SearchBar from './components/SearchBar.vue'
import Board from './components/Board.vue'
import SiteDialog from './components/SiteDialog.vue'
import PromptDialog from './components/PromptDialog.vue'
import ConfirmDialog from './components/ConfirmDialog.vue'
import SettingsDialog from './components/SettingsDialog.vue'
import ConnectPage from './components/ConnectPage.vue'
import TokenGenPage from './components/TokenGenPage.vue'
import MoveDialog from './components/MoveDialog.vue'
import LinkMenu from './components/LinkMenu.vue'
import CtxMenu from './components/CtxMenu.vue'
import Toast from './components/Toast.vue'
import { ui } from './core/ui'

// Token 生成页是前端 SPA 里的一个 Vue 页面：/token（Nginx try_files 回落到 index.html）或 #/token
const cleanPath = location.pathname.replace(/\/+$/, '')
const isTokenPage = cleanPath.endsWith('/token') || location.hash === '#/token'
</script>

<template>
  <TokenGenPage v-if="isTokenPage" />
  <ConnectPage v-else-if="ui.connect.open" />

  <template v-else>
    <div class="app">
      <TopBar />
      <main class="main">
        <section class="hero" aria-labelledby="greeting">
          <ClockHero />
          <SearchBar />
        </section>
        <Board />
      </main>
    </div>

    <SiteDialog />
    <PromptDialog />
    <SettingsDialog />
    <ConfirmDialog />
    <MoveDialog />

    <LinkMenu />
    <CtxMenu />
  </template>

  <Toast />
</template>
