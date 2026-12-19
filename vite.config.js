import fs from 'node:fs'
import path from 'node:path'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

const rootDir = import.meta.dirname
const shellDir = path.join(rootDir, 'shell')

// 产物统一放 output/dist/ 下：chrome / firefox 为扩展壳，web 为独立部署的前端页面
const outDirOf = (target) => path.resolve(rootDir, 'output', 'dist', target)

/**
 * 把对应浏览器的 manifest 拷进构建产物根目录（web 前端不需要 manifest）。
 */
function manifestPlugin(target, outDir) {
  return {
    name: 'copy-manifest',
    apply: 'build',
    closeBundle() {
      if (target === 'web') return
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
