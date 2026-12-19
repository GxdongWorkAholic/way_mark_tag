import { createApp } from 'vue'
import App from './App.vue'
import { initRemote, loadRemoteConfig, remote, syncOnStartup } from './core/remote'
import { loadState } from './core/store'
import { toast, ui } from './core/ui'

// 等持久化数据就绪再挂载，避免先渲染默认数据再被替换导致的闪动
Promise.all([loadState(), loadRemoteConfig()]).then(() => {
  initRemote()
  createApp(App).mount('#app')
  // 没有本地模式：未配置时进入即显示整页连接界面
  if (!remote.enabled) {
    ui.connect.open = true
    return
  }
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
