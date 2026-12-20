/**
 * 前端页面缓存（Service Worker + Cache Storage）。
 *
 * 页面静态资源（index.html / assets/index.js / assets/index.css / theme-boot.js 等）由同源 sw.js 缓存，
 * 再次打开新标签页时先命中本地缓存，同时在后台更新，网络慢时也能快速显示页面。
 * 页面数据（书签、Token）仍保存在 localStorage，清理页面缓存不会动它们。
 *
 * sw.js 只在安全上下文可用（HTTPS 或 localhost）；普通 HTTP 地址会自动降级为不启用。
 * 扩展弹窗的「清理缓存」会让前端以 #wm_clear_cache=... 打开后台标签页，由本模块执行 clearPageCache()。
 */
import { reactive } from 'vue'

export const PAGE_CACHE_PREFIX = 'waymarktag-page-'
export const CLEAR_CACHE_PARAM = 'wm_clear_cache'

const SW_URL = './sw.js'

export const pageCache = reactive({
  supported: false,
  registered: false,
  controlled: false,
  count: 0,
  bytes: 0
})

function isSupported() {
  if (typeof navigator === 'undefined' || typeof caches === 'undefined') return false
  if (!('serviceWorker' in navigator)) return false
  if (typeof window !== 'undefined' && window.isSecureContext === false) return false
  return true
}

export function formatBytes(bytes) {
  const value = Number(bytes) || 0
  if (value < 1024) return value + ' B'
  if (value < 1024 * 1024) return (value / 1024).toFixed(1) + ' KB'
  return (value / 1024 / 1024).toFixed(2) + ' MB'
}

/** 刷新缓存状态（文件数 / 体积 / 是否已注册并接管当前页面） */
export async function refreshPageCache() {
  if (!isSupported()) {
    pageCache.supported = false
    pageCache.registered = false
    pageCache.controlled = false
    pageCache.count = 0
    pageCache.bytes = 0
    return
  }

  pageCache.supported = true
  try {
    pageCache.controlled = Boolean(navigator.serviceWorker.controller)
    const registration = await navigator.serviceWorker.getRegistration()
    pageCache.registered = Boolean(registration)

    const keys = (await caches.keys()).filter((key) => key.startsWith(PAGE_CACHE_PREFIX))
    let count = 0
    let bytes = 0
    for (const key of keys) {
      const cache = await caches.open(key)
      const requests = await cache.keys()
      count += requests.length
      for (const request of requests) {
        const response = await cache.match(request)
        if (!response) continue
        const length = Number(response.headers.get('content-length'))
        if (length > 0) {
          bytes += length
        } else {
          try { bytes += (await response.clone().blob()).size } catch (e) { /* 忽略 */ }
        }
      }
    }
    pageCache.count = count
    pageCache.bytes = bytes
  } catch (e) {
    /* 读取缓存状态失败不影响页面本身 */
  }
}

/** 注册页面缓存 SW（重复调用安全；每次都会触发浏览器检查 sw.js 更新） */
export async function registerPageCache() {
  if (!isSupported()) {
    await refreshPageCache()
    return false
  }
  try {
    await navigator.serviceWorker.register(SW_URL)
    await refreshPageCache()
    return true
  } catch (e) {
    pageCache.registered = false
    await refreshPageCache()
    return false
  }
}

/** 清理页面缓存（只删页面静态资源缓存，不影响书签数据与 Token） */
export async function clearPageCache() {
  let cleared = 0
  if (typeof caches !== 'undefined') {
    try {
      const keys = await caches.keys()
      await Promise.all(
        keys
          .filter((key) => key.startsWith(PAGE_CACHE_PREFIX))
          .map(async (key) => { if (await caches.delete(key)) cleared += 1 })
      )
    } catch (e) { /* 忽略 */ }
  }
  await refreshPageCache()
  return cleared
}

/** 是否由扩展发起的一次性清理指令（#wm_clear_cache=...） */
export function hasClearCacheCommand() {
  try {
    const raw = location.hash.startsWith('#') ? location.hash.slice(1) : ''
    if (!raw) return false
    return new URLSearchParams(raw).has(CLEAR_CACHE_PARAM)
  } catch (e) {
    return false
  }
}
