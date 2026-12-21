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
import ResetTokenPage from './components/ResetTokenPage.vue'
import StickyNotePage from './components/StickyNotePage.vue'
import MoveDialog from './components/MoveDialog.vue'
import LinkMenu from './components/LinkMenu.vue'
import CtxMenu from './components/CtxMenu.vue'
import Toast from './components/Toast.vue'
import { currentRoute, ROUTES } from './core/routes'
import { ui } from './core/ui'

// SPA 页面：/resetToken（重置 Token 页）、/stickyNote（便签页），也支持 #/resetToken、#/stickyNote
const route = currentRoute()
const isResetTokenPage = route === ROUTES.resetToken
const isStickyNotePage = route === ROUTES.stickyNote
</script>

<template>
  <ResetTokenPage v-if="isResetTokenPage" />
  <ConnectPage v-else-if="ui.connect.open" />
  <StickyNotePage v-else-if="isStickyNotePage" />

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
    <MoveDialog />

    <LinkMenu />
    <CtxMenu />
  </template>

  <ConfirmDialog v-if="!isResetTokenPage" />
  <Toast />
</template>
