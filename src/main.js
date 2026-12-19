import { createApp } from 'vue'
import App from './App.vue'
import { initRemote, loadRemoteConfig, syncOnStartup } from './core/remote'
import { loadState } from './core/store'

// 等持久化数据就绪再挂载，避免先渲染默认数据再被替换导致的闪动
Promise.all([loadState(), loadRemoteConfig()]).then(() => {
  initRemote()
  createApp(App).mount('#app')
  // 后台从远端拉取最新数据；界面先按本地数据渲染
  syncOnStartup()
})
