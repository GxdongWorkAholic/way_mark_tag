/**
 * 清理构建产物（不动 .keys/ 下的扩展打包私钥）：
 *   npm run clean
 *
 * 清理后执行 npm run package 即可从头重新生成 output/release/。
 */
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const targets = [
  path.join(root, 'output', 'dist'),
  path.join(root, 'output', 'release'),
  path.join(root, 'server', 'target'),
  path.join(root, 'server', 'logs')
]

for (const target of targets) {
  if (!fs.existsSync(target)) continue
  fs.rmSync(target, { recursive: true, force: true })
  console.log('clean ' + path.relative(root, target))
}
