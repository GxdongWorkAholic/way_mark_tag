/*
 * WayMarkTag 前端页面缓存（Service Worker）。
 *
 * 只在前端站点（HTTPS 或 localhost）生效，由 src/core/cache.js 注册。
 * 策略：同源 GET 资源全部 stale-while-revalidate —— 有缓存先立即返回，同时在后台拉最新版本更新缓存；
 * 缓存未命中时走网络，断网时导航请求回落到缓存的 index.html。
 * /api/ 同步接口不经过缓存。
 *
 * 缓存名带构建戳（vite.config.js 写入 __WM_CACHE_VERSION__），前端重新部署后 SW 会更新并清掉旧缓存。
 */
const CACHE_PREFIX = 'waymarktag-page-'
const CACHE_NAME = CACHE_PREFIX + '__WM_CACHE_VERSION__'

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    try { await precache() } catch (e) { /* 预缓存失败不影响页面正常打开 */ }
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    try {
      const keys = await caches.keys()
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    } catch (e) { /* 忽略 */ }
    await self.clients.claim()
  })())
})

function isCacheable(response) {
  return Boolean(response) && response.ok && response.type === 'basic'
}

/** 安装时预缓存入口 HTML 及其引用到的同源脚本 / 样式，首次打开后下一次新标签页即可命中缓存 */
async function precache() {
  const cache = await caches.open(CACHE_NAME)
  const scopeUrl = self.registration.scope
  const indexUrl = new URL('./index.html', scopeUrl).href
  const response = await fetch(indexUrl, { cache: 'no-cache' })
  if (!isCacheable(response)) return

  const html = await response.clone().text()
  await cache.put(indexUrl, response.clone())
  await cache.put(scopeUrl, response)

  const urls = new Set([new URL('./theme-boot.js', scopeUrl).href])
  const attrPattern = /(?:src|href)\s*=\s*["']([^"']+)["']/gi
  let match
  while ((match = attrPattern.exec(html))) {
    try {
      const resolved = new URL(match[1], indexUrl)
      if (resolved.origin === self.location.origin) urls.add(resolved.href.split('#')[0])
    } catch (e) { /* 忽略非法地址 */ }
  }

  await Promise.all(Array.from(urls).map(async (url) => {
    try {
      const res = await fetch(url, { cache: 'no-cache' })
      if (isCacheable(res)) await cache.put(url, res)
    } catch (e) { /* 单个资源失败不影响其余缓存 */ }
  }))
}

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return

  let url
  try { url = new URL(request.url) } catch (e) { return }
  if (url.origin !== self.location.origin) return
  // 同步接口（GET /api/waymarktag/data）和字节范围请求不缓存
  if (url.pathname.indexOf('/api/') !== -1) return
  if (request.headers.has('range')) return

  let persist = Promise.resolve()
  const network = fetch(request).then((response) => {
    if (!isCacheable(response)) return response
    const copy = response.clone()
    persist = caches.open(CACHE_NAME)
      .then((cache) => cache.put(request, copy))
      .catch(() => {})
    return response
  })

  // 无论本次响应直接返回网络内容还是命中缓存，都等后台更新缓存写完再结束 SW 事件
  event.waitUntil(network.then(() => persist, () => {}))

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME)
    const cached = await cache.match(request)
    if (cached) return cached
    try {
      return await network
    } catch (e) {
      if (request.mode === 'navigate') {
        const fallback = await cache.match(new URL('./index.html', self.registration.scope).href)
        if (fallback) return fallback
      }
      throw e
    }
  })())
})
