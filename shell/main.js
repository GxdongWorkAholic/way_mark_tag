/**
 * WayMarkTag 扩展壳（Chrome / Firefox）：
 *  - 新标签页：未配置时显示整页连接表单（前端页面地址 + Token）；已配置时直接跳转到远端前端页面
 *  - 工具栏弹出页（setup.html）：随时修改前端页面地址 / Token
 * Token 通过 URL # 片段（#wm_token=...）交给前端页面，由前端保存并清掉 hash。
 * 扩展本身不包含书签界面，也不直接请求同步接口；前端更新只需重新部署静态文件。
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

/* ---------- 页面 ---------- */

function renderLoading(text) {
  appEl.innerHTML = `<div class="shell-loading"></div>`
  appEl.firstElementChild.textContent = text
}

function renderForm(config) {
  const hasConfig = Boolean(config && config.frontendUrl && config.token)
  appEl.innerHTML = `
    <div class="shell-page">
      <div class="shell-card">
        <div class="shell-brand"><span class="shell-dot" aria-hidden="true"></span>WayMarkTag</div>
        <h1 class="shell-title"></h1>
        <p class="shell-lead"></p>
        <form class="shell-form" novalidate>
          <div class="shell-field">
            <label for="shellFrontendUrl">前端页面地址</label>
            <input id="shellFrontendUrl" type="text" inputmode="url" autocomplete="off" spellcheck="false" placeholder="例如 http://101.200.220.106/">
          </div>
          <div class="shell-field">
            <label for="shellToken">用户 Token</label>
            <div class="shell-token">
              <input id="shellToken" type="password" autocomplete="off" spellcheck="false" placeholder="请输入用户 Token">
              <button type="button" class="shell-token-toggle" id="shellTokenToggle" aria-label="显示 Token">显示</button>
            </div>
          </div>
          <p class="shell-error" role="alert" hidden></p>
          <button type="submit" class="shell-submit" id="shellSubmit"></button>
        </form>
        <p class="shell-hint"></p>
        <div class="shell-secondary" hidden>
          <button type="button" class="shell-link" id="shellClear">清除配置</button>
        </div>
      </div>
      <p class="shell-foot">WayMarkTag · 自托管加密同步</p>
    </div>
  `

  const title = appEl.querySelector('.shell-title')
  const lead = appEl.querySelector('.shell-lead')
  const form = appEl.querySelector('.shell-form')
  const urlInput = appEl.querySelector('#shellFrontendUrl')
  const tokenInput = appEl.querySelector('#shellToken')
  const toggle = appEl.querySelector('#shellTokenToggle')
  const errorEl = appEl.querySelector('.shell-error')
  const submit = appEl.querySelector('#shellSubmit')
  const hint = appEl.querySelector('.shell-hint')
  const secondary = appEl.querySelector('.shell-secondary')
  const clearBtn = appEl.querySelector('#shellClear')

  title.textContent = isPopup ? '连接设置' : '连接 WayMarkTag'
  lead.textContent = isPopup
    ? '修改前端页面地址和用户 Token，保存后新开标签页生效。'
    : '填写你部署的前端页面地址和用户 Token，新标签页会直接打开该前端页面。'
  submit.textContent = isPopup ? '保存' : '保存并进入'
  hint.textContent = '前端页面地址是静态服务器（Nginx / Caddy）上部署的 frontend 目录地址（例如 https://your-domain.example）；Token 只保存在本机浏览器中。'
  urlInput.value = hasConfig ? config.frontendUrl : ''
  tokenInput.value = hasConfig ? config.token : ''

  if (isPopup && hasConfig) secondary.hidden = false

  toggle.addEventListener('click', () => {
    const show = tokenInput.type === 'password'
    tokenInput.type = show ? 'text' : 'password'
    toggle.textContent = show ? '隐藏' : '显示'
    toggle.setAttribute('aria-label', show ? '隐藏 Token' : '显示 Token')
  })

  urlInput.addEventListener('input', () => { errorEl.hidden = true })
  tokenInput.addEventListener('input', () => { errorEl.hidden = true })

  clearBtn.addEventListener('click', async () => {
    await clearConfig()
    urlInput.value = ''
    tokenInput.value = ''
    secondary.hidden = true
    errorEl.hidden = true
  })

  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    const frontendUrl = normalizeFrontendUrl(urlInput.value)
    if (!frontendUrl) {
      errorEl.textContent = '请输入有效的前端页面地址（http:// 或 https://）'
      errorEl.hidden = false
      urlInput.focus()
      return
    }
    const token = tokenInput.value.trim()
    if (!token) {
      errorEl.textContent = '请输入用户 Token'
      errorEl.hidden = false
      tokenInput.focus()
      return
    }

    submit.disabled = true
    try {
      const cfg = { frontendUrl, token }
      await writeConfig(cfg)
      if (isPopup) {
        submit.textContent = '已保存'
        window.setTimeout(() => { try { window.close() } catch (e) { /* 忽略 */ } }, 350)
        return
      }
      location.replace(buildTargetUrl(frontendUrl, token))
    } catch (e) {
      submit.disabled = false
      errorEl.textContent = '保存失败，请重试'
      errorEl.hidden = false
    }
  })
}

/* ---------- 启动 ---------- */

readConfig().then((config) => {
  if (!isPopup && config) {
    location.replace(buildTargetUrl(config.frontendUrl, config.token))
    return
  }
  renderForm(config)
})
