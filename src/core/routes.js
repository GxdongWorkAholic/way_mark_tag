/**
 * 前端 SPA 路由。
 * 静态服务器（Nginx / Caddy）对找不到文件的路径回落到 index.html，因此支持两种写法：
 *   /resetToken、/stickyNote      以及  #/resetToken、#/stickyNote
 */
export const ROUTES = {
  home: '',
  resetToken: 'resetToken',
  stickyNote: 'stickyNote'
}

export function currentRoute() {
  const cleanPath = location.pathname.replace(/\/+$/, '')
  const hash = location.hash || ''
  if (cleanPath.endsWith('/' + ROUTES.resetToken) || hash === '#/' + ROUTES.resetToken) return ROUTES.resetToken
  if (cleanPath.endsWith('/' + ROUTES.stickyNote) || hash === '#/' + ROUTES.stickyNote) return ROUTES.stickyNote
  return ROUTES.home
}

/** 生成路由地址：相对当前页面所在目录解析，部署在子路径下也能正确跳转 */
export function routeHref(route) {
  const name = route || ''
  const base = document.baseURI || location.href
  return new URL(name ? './' + name : './', base).href
}

export function navigateRoute(route) {
  location.assign(routeHref(route))
}
