import fs from 'node:fs'
import path from 'node:path'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

const rootDir = import.meta.dirname
const shellDir = path.join(rootDir, 'shell')
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'))

// 产物统一放 output/dist/ 下：chrome / firefox 为扩展壳，web 为独立部署的前端页面
const outDirOf = (target) => path.resolve(rootDir, 'output', 'dist', target)

/**
 * web 产物：把 public/sw.js 里的 __WM_CACHE_VERSION__ 换成「版本号-构建时间」，每次部署 SW 都会更新缓存。
 * 扩展产物：拷入 manifest，并移除只属于前端的 sw.js（扩展壳不需要 Service Worker）。
 */
function manifestPlugin(target, outDir) {
  return {
    name: 'copy-manifest',
    apply: 'build',
    closeBundle() {
      const swFile = path.join(outDir, 'sw.js')
      if (target === 'web') {
        if (fs.existsSync(swFile)) {
          const stamp = `${pkg.version}-${Date.now().toString(36)}`
          const source = fs.readFileSync(swFile, 'utf8').replaceAll('__WM_CACHE_VERSION__', stamp)
          fs.writeFileSync(swFile, source)
        }
        return
      }
      fs.rmSync(swFile, { force: true })
      const from = path.join(rootDir, 'manifests', `manifest.${target}.json`)
      const to = path.join(outDir, 'manifest.json')
      fs.copyFileSync(from, to)
    }
  }
}

export default defineConfig(({ mode }) => {
  const target = mode === 'firefox' ? 'firefox' : mode === 'web' ? 'web' : 'chrome'
  const outDir = outDirOf(target)
  const sharedOutput = {
    entryFileNames: 'assets/[name].js',
    chunkFileNames: 'assets/[name].js',
    assetFileNames: 'assets/[name][extname]'
  }

  if (target === 'web') {
    // 前端页面：完整 Vue 应用（部署到 Nginx 等静态服务器）
    return {
      root: rootDir,
      base: './',
      plugins: [vue(), manifestPlugin(target, outDir)],
      build: {
        outDir,
        emptyOutDir: true,
        target: 'es2020',
        rollupOptions: { output: sharedOutput }
      }
    }
  }

  // 扩展壳：不含 Vue 应用，只有连接页 / 设置弹窗 / 跳转逻辑
  return {
    root: shellDir,
    base: './',
    publicDir: path.join(rootDir, 'public'),
    plugins: [manifestPlugin(target, outDir)],
    build: {
      outDir,
      emptyOutDir: true,
      target: target === 'firefox' ? 'firefox109' : 'chrome110',
      rollupOptions: {
        input: {
          index: path.join(shellDir, 'index.html'),
          setup: path.join(shellDir, 'setup.html')
        },
        output: sharedOutput
      }
    }
  }
})
