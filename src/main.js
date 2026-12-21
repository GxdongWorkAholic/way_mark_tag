import { createApp } from 'vue'
import App from './App.vue'
import { clearPageCache, hasClearCacheCommand, registerPageCache } from './core/cache'
import { initRemote, loadProfile, loadRemoteConfig, remote, syncOnStartup } from './core/remote'
import { loadState } from './core/store'
import { toast, ui } from './core/ui'

/** 扩展弹窗点了「清理缓存」：前端在后台标签页里清完缓存就自动关闭 */
async function runClearCacheCommand() {
  const appEl = document.getElementById('app')
  if (appEl) appEl.innerHTML = '<div class="cache-clear-screen">正在清理页面缓存…</div>'
  try { await clearPageCache() } catch (e) { /* 忽略 */ }
  try { history.replaceState(null, '', location.pathname + location.search) } catch (e) { /* 忽略 */ }
  document.title = 'WayMarkTag · 缓存已清理'
  if (appEl) appEl.innerHTML = '<div class="cache-clear-screen">页面缓存已清理，可以关闭此标签页</div>'
  window.setTimeout(() => {
    try { window.close() } catch (e) { /* 忽略 */ }
  }, 80)
}

if (hasClearCacheCommand()) {
  runClearCacheCommand()
} else {
  // 等持久化数据就绪再挂载，避免先渲染默认数据再被替换导致的闪动
  Promise.all([loadState(), loadRemoteConfig()]).then(() => {
    initRemote()
    createApp(App).mount('#app')
    // 后台注册页面缓存（HTTPS / localhost 下生效），不阻塞首屏
    registerPageCache()
    // 没有本地模式：未配置时进入即显示整页连接界面
    if (!remote.enabled) {
      ui.connect.open = true
      return
    }
    // 后台拉取当前角色与工具栏权限（决定工具栏 / 工具箱显示哪些按钮）
    loadProfile()
    // 后台从远端拉取最新数据；界面先按本地缓存渲染
    syncOnStartup().then((result) => {
      if (result.ok) return
      if (result.status === 401 || result.status === 403) {
        // Token 失效：切到整页连接界面让用户重新填写
        ui.connect.error = '同步失败：' + result.error
        ui.connect.open = true
      } else if (result.error) {
        toast('远端同步失败：' + result.error)
      }
    })
  })
}
