/**
 * WayMarkTag 扩展壳（Chrome / Firefox）：
 *  - 新标签页：未配置时显示整页连接表单（前端页面地址 + Token）；已配置时直接跳转到远端前端页面
 *  - 工具栏弹出页（setup.html）：右上角齿轮打开连接设置（地址 / Token）；主视图展示连接状态与页面缓存清理
 * Token 通过 URL # 片段（#wm_token=...）交给前端页面，由前端保存并清掉 hash。
 * 扩展本身不包含书签界面，也不直接请求同步接口；前端更新只需重新部署静态文件。
 * 页面缓存由前端页面自己的 Service Worker（sw.js）维护；弹窗的「清理缓存」通过后台标签页
 * 打开「{前端地址}#wm_clear_cache=...」通知前端清理，清理完该标签页会自动关闭。
 */
const CONFIG_KEY = 'waymarktag-shell.v1'

const appEl = document.getElementById('app')
const isPopup = /setup\.html$/i.test(location.pathname) || new URLSearchParams(location.search).has('setup')

/* ---------- 存储 ---------- */

function storageArea() {
  const api = (globalThis.browser && globalThis.browser.storage) ? globalThis.browser
    : (globalThis.chrome && globalThis.chrome.storage) ? globalThis.chrome : null
  return api && api.storage && api.storage.local ? api.storage.local : null
}

function tabsApi() {
  if (globalThis.browser && globalThis.browser.tabs) return globalThis.browser
  if (globalThis.chrome && globalThis.chrome.tabs) return globalThis.chrome
  return null
}

function normalizeConfig(value) {
  if (!value || typeof value !== 'object') return null
  const frontendUrl = typeof value.frontendUrl === 'string' ? value.frontendUrl : ''
  const token = typeof value.token === 'string' ? value.token : ''
  return frontendUrl && token ? { frontendUrl, token } : null
}

async function readConfig() {
  const area = storageArea()
  if (area) {
    try {
      const bag = await area.get(CONFIG_KEY)
      const cfg = normalizeConfig(bag && bag[CONFIG_KEY])
      if (cfg) return cfg
    } catch (e) { /* 落到 localStorage */ }
  }
  try {
    const raw = localStorage.getItem(CONFIG_KEY)
    if (raw) return normalizeConfig(JSON.parse(raw))
  } catch (e) { /* 忽略 */ }
  return null
}

async function writeConfig(cfg) {
  const area = storageArea()
  if (area) {
    try { await area.set({ [CONFIG_KEY]: cfg }) } catch (e) { /* 忽略 */ }
  }
  try { localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg)) } catch (e) { /* 忽略 */ }
}

async function clearConfig() {
  const area = storageArea()
  if (area) {
    try { await area.remove(CONFIG_KEY) } catch (e) { /* 忽略 */ }
  }
  try { localStorage.removeItem(CONFIG_KEY) } catch (e) { /* 忽略 */ }
}

/* ---------- 地址与跳转 ---------- */

function normalizeFrontendUrl(value) {
  const raw = String(value || '').trim()
  if (!raw) return ''
  let candidate = raw
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    const hostPart = candidate.split('/')[0].split(':')[0]
    const useHttp = hostPart === 'localhost' || /^\d{1,3}(\.\d{1,3}){3}$/.test(hostPart)
    candidate = (useHttp ? 'http://' : 'https://') + candidate
  }
  try {
    const parsed = new URL(candidate)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
    if (!parsed.hostname) return ''
    if (/\s/.test(parsed.hostname)) return ''
    if (parsed.hostname !== 'localhost' && parsed.hostname.indexOf('.') === -1 && parsed.hostname.indexOf(':') === -1) return ''
    parsed.hash = ''
    return parsed.href.replace(/\/+$/, '')
  } catch (e) {
    return ''
  }
}

function buildTargetUrl(frontendUrl, token) {
  const url = new URL(frontendUrl)
  url.hash = 'wm_token=' + encodeURIComponent(token)
  return url.href
}

/** 页面缓存（Service Worker）只在安全上下文可用：HTTPS 或 localhost */
function pageCacheAvailable(frontendUrl) {
  try {
    const parsed = new URL(frontendUrl)
    if (parsed.protocol === 'https:') return true
    return parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]' || parsed.hostname === '::1'
  } catch (e) {
    return false
  }
}

function buildClearCacheUrl(frontendUrl) {
  const url = new URL(frontendUrl)
  url.hash = 'wm_clear_cache=' + Date.now().toString(36)
  return url.href
}

/**
 * 通过后台标签页让前端页面清理它自己的页面缓存（Cache Storage）。
 * 前端清理完会 window.close()；若前端没能自行关闭，这里在加载完成后兜底关闭该标签页。
 */
function clearFrontendPageCache(frontendUrl) {
  const api = tabsApi()
  if (!api || !api.tabs || typeof api.tabs.create !== 'function') {
    return Promise.resolve({ ok: false, error: '当前环境不支持自动清理，请在页面设置里清理' })
  }

  let tabPromise
  try {
    tabPromise = api.tabs.create({ url: buildClearCacheUrl(frontendUrl), active: false })
  } catch (e) {
    return Promise.resolve({ ok: false, error: '无法打开前端页面' })
  }

  return Promise.resolve(tabPromise).then((tab) => {
    const tabId = tab && typeof tab.id === 'number' ? tab.id : null
    if (tabId === null) return { ok: true }

    return new Promise((resolve) => {
      let finished = false
      let graceTimer = 0

      const cleanup = () => {
        window.clearTimeout(timeout)
        window.clearTimeout(graceTimer)
        try { if (api.tabs.onUpdated) api.tabs.onUpdated.removeListener(onUpdated) } catch (e) { /* 忽略 */ }
        try { if (api.tabs.onRemoved) api.tabs.onRemoved.removeListener(onRemoved) } catch (e) { /* 忽略 */ }
      }

      const finish = (ok) => {
        if (finished) return
        finished = true
        cleanup()
        // 兜底关闭后台标签页（已经自行关闭时会失败，忽略即可）
        try {
          const ret = api.tabs.remove(tabId)
          if (ret && typeof ret.catch === 'function') ret.catch(() => {})
        } catch (e) { /* 忽略 */ }
        resolve({ ok })
      }

      const onUpdated = (id, info) => {
        if (id !== tabId || !info || info.status !== 'complete') return
        window.clearTimeout(graceTimer)
        graceTimer = window.setTimeout(() => finish(true), 600)
      }

      const onRemoved = (id) => {
        if (id === tabId) finish(true)
      }

      const timeout = window.setTimeout(() => finish(true), 8000)

      try {
        if (api.tabs.onUpdated) api.tabs.onUpdated.addListener(onUpdated)
        if (api.tabs.onRemoved) api.tabs.onRemoved.addListener(onRemoved)
      } catch (e) { /* 忽略 */ }
    })
  }).catch(() => ({ ok: false, error: '无法打开前端页面' }))
}

/* ---------- 页面 ---------- */

function renderLoading(text) {
  appEl.innerHTML = `<div class="shell-loading"></div>`
  appEl.firstElementChild.textContent = text
}

function formHtml(submitLabel) {
  return `
    <form class="shell-form" novalidate>
      <div class="shell-field">
        <label for="shellFrontendUrl">前端页面地址</label>
        <input id="shellFrontendUrl" type="text" inputmode="url" autocomplete="off" spellcheck="false" placeholder="例如 https://your-domain.example">
      </div>
      <div class="shell-field">
        <label for="shellToken">用户 Token</label>
        <div class="shell-token">
          <input id="shellToken" type="password" autocomplete="off" spellcheck="false" placeholder="请输入用户 Token">
          <button type="button" class="shell-token-toggle" aria-label="显示 Token">显示</button>
        </div>
      </div>
      <p class="shell-error" role="alert" hidden></p>
      <button type="submit" class="shell-submit">${submitLabel}</button>
    </form>
  `
}

const FORM_HINT = '前端页面地址是静态服务器（Nginx / Caddy）上部署的 frontend 目录地址（例如 https://your-domain.example）；Token 只保存在本机浏览器中。'

/**
 * 绑定通用连接表单（地址 + Token）。root 需包含 formHtml() 生成的节点。
 */
function createConnectionForm(root, options) {
  const form = root.querySelector('.shell-form')
  const urlInput = root.querySelector('#shellFrontendUrl')
  const tokenInput = root.querySelector('#shellToken')
  const toggle = root.querySelector('.shell-token-toggle')
  const errorEl = root.querySelector('.shell-error')
  const submit = root.querySelector('.shell-submit')
  const secondary = root.querySelector('.shell-secondary')
  const clearBtn = root.querySelector('#shellClear')

  toggle.addEventListener('click', () => {
    const show = tokenInput.type === 'password'
    tokenInput.type = show ? 'text' : 'password'
    toggle.textContent = show ? '隐藏' : '显示'
    toggle.setAttribute('aria-label', show ? '隐藏 Token' : '显示 Token')
  })

  const hideError = () => { errorEl.hidden = true }
  urlInput.addEventListener('input', hideError)
  tokenInput.addEventListener('input', hideError)

  const showError = (message, focusEl) => {
    errorEl.textContent = message
    errorEl.hidden = false
    if (focusEl) focusEl.focus()
  }

  const clearHandler = async () => {
    await clearConfig()
    urlInput.value = ''
    tokenInput.value = ''
    hideError()
    if (options.onCleared) options.onCleared()
  }

  if (clearBtn) clearBtn.addEventListener('click', clearHandler)

  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    const frontendUrl = normalizeFrontendUrl(urlInput.value)
    if (!frontendUrl) {
      showError('请输入有效的前端页面地址（http:// 或 https://）', urlInput)
      return
    }
    const token = tokenInput.value.trim()
    if (!token) {
      showError('请输入用户 Token', tokenInput)
      return
    }

    submit.disabled = true
    try {
      const cfg = { frontendUrl, token }
      await writeConfig(cfg)
      submit.disabled = false
      if (options.onSaved) options.onSaved(cfg)
    } catch (e) {
      submit.disabled = false
      showError('保存失败，请重试', null)
    }
  })

  return {
    setValues(cfg) {
      urlInput.value = cfg ? cfg.frontendUrl : ''
      tokenInput.value = cfg ? cfg.token : ''
      hideError()
    },
    setSecondaryVisible(visible) {
      if (secondary) secondary.hidden = !visible
    },
    focusUrl() {
      urlInput.focus()
    }
  }
}

function renderConnectPage(config) {
  appEl.innerHTML = `
    <div class="shell-page">
      <div class="shell-card">
        <div class="shell-brand"><span class="shell-dot" aria-hidden="true"></span>WayMarkTag</div>
        <h1 class="shell-title">连接 WayMarkTag</h1>
        <p class="shell-lead">填写你部署的前端页面地址和用户 Token，新标签页会直接打开该前端页面。</p>
        ${formHtml('保存并进入')}
        <p class="shell-hint">${FORM_HINT}</p>
      </div>
      <p class="shell-foot">WayMarkTag · 自托管加密同步</p>
    </div>
  `

  const form = createConnectionForm(appEl, {
    onSaved(cfg) {
      location.replace(buildTargetUrl(cfg.frontendUrl, cfg.token))
    }
  })
  form.setValues(config)
}

/* ---------- 工具栏弹窗 ---------- */

function renderPopup(config) {
  const hasConfig = Boolean(config)
  appEl.innerHTML = `
    <div class="shell-page popup-page">
      <div class="shell-card popup-card">
        <header class="popup-head">
          <div class="shell-brand"><span class="shell-dot" aria-hidden="true"></span>WayMarkTag</div>
          <button type="button" class="popup-gear" id="shellGear" aria-label="连接设置" title="连接设置" aria-pressed="false" hidden>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="3.2"></circle>
              <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.56 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.56-1.11 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34h.08A1.7 1.7 0 0 0 10 3.09V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87v.08A1.7 1.7 0 0 0 20.91 10H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1Z"></path>
            </svg>
          </button>
        </header>

        <div class="popup-panel" id="panelMain" hidden>
          <div class="popup-status">
            <span class="popup-status-dot" aria-hidden="true"></span>
            <div class="popup-status-body">
              <div class="popup-status-title">已连接自托管前端</div>
              <div class="popup-status-url" id="shellUrlText"></div>
            </div>
          </div>

          <section class="popup-section" aria-labelledby="shellCacheTitle">
            <div class="popup-section-head">
              <h2 id="shellCacheTitle">页面缓存</h2>
              <span class="popup-tag" id="shellCacheTag"></span>
            </div>
            <p class="popup-desc">前端页面的脚本和样式会缓存在浏览器本地，之后打开新标签页更快。页面更新或显示异常时可以清理缓存，不会影响书签和同步数据。</p>
            <div class="popup-cache-actions">
              <button type="button" class="shell-btn" id="shellClearCache">清理缓存</button>
            </div>
          </section>
        </div>

        <div class="popup-panel" id="panelSettings" hidden>
          <h1 class="shell-title">连接设置</h1>
          <p class="shell-lead">修改前端页面地址和用户 Token，保存后新开标签页生效。</p>
          ${formHtml('保存')}
          <p class="shell-hint">${FORM_HINT}</p>
          <div class="shell-secondary" hidden>
            <button type="button" class="shell-link" id="shellClear">清除配置</button>
          </div>
        </div>

        <p class="popup-notice" id="shellNotice" role="status" aria-live="polite" hidden></p>
      </div>
      <p class="shell-foot">WayMarkTag · 自托管加密同步</p>
    </div>
  `

  const gear = appEl.querySelector('#shellGear')
  const panelMain = appEl.querySelector('#panelMain')
  const panelSettings = appEl.querySelector('#panelSettings')
  const urlText = appEl.querySelector('#shellUrlText')
  const cacheTag = appEl.querySelector('#shellCacheTag')
  const clearCacheBtn = appEl.querySelector('#shellClearCache')
  const notice = appEl.querySelector('#shellNotice')

  let currentConfig = config
  let noticeTimer = 0
  let clearing = false

  function showNotice(text) {
    window.clearTimeout(noticeTimer)
    notice.textContent = text
    notice.hidden = false
    noticeTimer = window.setTimeout(() => { notice.hidden = true }, 3200)
  }

  function refreshChrome() {
    const connected = Boolean(currentConfig)
    gear.hidden = !connected
    if (connected) {
      urlText.textContent = currentConfig.frontendUrl
      urlText.title = currentConfig.frontendUrl
      const available = pageCacheAvailable(currentConfig.frontendUrl)
      cacheTag.textContent = available ? '已启用' : '需 HTTPS'
      cacheTag.classList.toggle('is-off', !available)
      cacheTag.title = available ? '前端页面会自动缓存静态资源' : '当前地址不是 HTTPS，浏览器不允许启用页面缓存'
      clearCacheBtn.disabled = !available
    } else {
      cacheTag.textContent = ''
    }
    form.setSecondaryVisible(connected)
  }

  function showView(view) {
    const settings = view === 'settings'
    panelMain.hidden = settings || !currentConfig
    panelSettings.hidden = !settings
    gear.setAttribute('aria-pressed', settings ? 'true' : 'false')
    gear.setAttribute('aria-label', settings ? '返回' : '连接设置')
    gear.title = settings ? '返回' : '连接设置'
    if (settings) form.setValues(currentConfig)
  }

  const form = createConnectionForm(appEl, {
    onSaved(cfg) {
      currentConfig = cfg
      refreshChrome()
      showView('main')
      showNotice('已保存，新开标签页生效')
    },
    onCleared() {
      currentConfig = null
      refreshChrome()
      showView('settings')
      showNotice('已清除配置')
    }
  })
  form.setValues(config)

  gear.addEventListener('click', () => {
    if (!currentConfig) return
    showView(panelMain.hidden ? 'main' : 'settings')
    if (!panelMain.hidden) return
    form.focusUrl()
  })

  clearCacheBtn.addEventListener('click', async () => {
    if (clearing || !currentConfig) return
    clearing = true
    clearCacheBtn.disabled = true
    clearCacheBtn.textContent = '清理中…'
    const result = await clearFrontendPageCache(currentConfig.frontendUrl)
    clearing = false
    clearCacheBtn.textContent = '清理缓存'
    clearCacheBtn.disabled = !pageCacheAvailable(currentConfig.frontendUrl)
    showNotice(result && result.ok ? '页面缓存已清理' : ((result && result.error) || '清理失败，请稍后重试'))
  })

  refreshChrome()
  showView(currentConfig ? 'main' : 'settings')
}

/* ---------- 启动 ---------- */

readConfig().then((config) => {
  if (!isPopup) {
    if (config) {
      location.replace(buildTargetUrl(config.frontendUrl, config.token))
      return
    }
    renderConnectPage(null)
    return
  }
  renderPopup(config)
})
