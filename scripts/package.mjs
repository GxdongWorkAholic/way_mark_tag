/**
 * 打包并组装交付目录 output/release/：
 *
 *   extension/  扩展（chrome/、firefox/ 解压目录 + zip / crx / xpi + 打包私钥）
 *   frontend/   可直接部署的静态前端页面（web 构建产物）
 *   backend/    后端 jar、建表脚本与运维脚本
 *
 *   npm run package
 *
 * 会依次：构建前端与扩展 → 用 Maven 打包后端 jar → 清理并重建 output/release。
 * Chrome 的 .crx 由本机 Chrome 的 --pack-extension 生成（私钥保存在 extension/waymarktag.pem，
 * 复用同一个私钥可以保证扩展 ID 稳定）。机器上找不到 Chrome 时只出 .zip。
 * .xpi 就是 ZIP，换个后缀而已，不引入任何第三方依赖。
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

const root = path.resolve(import.meta.dirname, '..')
const release = path.join(root, 'output', 'release')
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version
const CHROME = process.env.CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'

/* ---------- 极简 ZIP 写入（store / deflate，UTF-8 文件名） ---------- */

function crc32(buf) {
  const table = crc32.table || (crc32.table = (() => {
    const t = new Uint32Array(256)
    for (let n = 0; n < 256; n += 1) {
      let c = n
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      t[n] = c >>> 0
    }
    return t
  })())
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i += 1) crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function listFiles(dir, prefix = '') {
  const out = []
  for (const name of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, name)
    const rel = prefix ? prefix + '/' + name : name
    if (fs.statSync(full).isDirectory()) out.push(...listFiles(full, rel))
    else out.push({ name: rel, full })
  }
  return out
}

function zipDirectory(dir) {
  const now = new Date()
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()

  const local = []
  const central = []
  let offset = 0

  for (const entry of listFiles(dir)) {
    const data = fs.readFileSync(entry.full)
    const deflated = zlib.deflateRawSync(data, { level: 9 })
    const useDeflate = deflated.length < data.length
    const body = useDeflate ? deflated : data
    const nameBuf = Buffer.from(entry.name, 'utf8')
    const crc = crc32(data)

    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50, 0)
    header.writeUInt16LE(20, 4)
    header.writeUInt16LE(0x0800, 6) // UTF-8 文件名
    header.writeUInt16LE(useDeflate ? 8 : 0, 8)
    header.writeUInt16LE(dosTime, 10)
    header.writeUInt16LE(dosDate, 12)
    header.writeUInt32LE(crc, 14)
    header.writeUInt32LE(body.length, 18)
    header.writeUInt32LE(data.length, 22)
    header.writeUInt16LE(nameBuf.length, 26)
    header.writeUInt16LE(0, 28)

    local.push(header, nameBuf, body)

    const record = Buffer.alloc(46)
    record.writeUInt32LE(0x02014b50, 0)
    record.writeUInt16LE(20, 4)
    record.writeUInt16LE(20, 6)
    record.writeUInt16LE(0x0800, 8)
    record.writeUInt16LE(useDeflate ? 8 : 0, 10)
    record.writeUInt16LE(dosTime, 12)
    record.writeUInt16LE(dosDate, 14)
    record.writeUInt32LE(crc, 16)
    record.writeUInt32LE(body.length, 20)
    record.writeUInt32LE(data.length, 24)
    record.writeUInt16LE(nameBuf.length, 28)
    record.writeUInt16LE(0, 30)
    record.writeUInt16LE(0, 32)
    record.writeUInt16LE(0, 34)
    record.writeUInt16LE(0, 36)
    record.writeUInt32LE(0, 38)
    record.writeUInt32LE(offset, 42)

    central.push(record, nameBuf)
    offset += header.length + nameBuf.length + body.length
  }

  const centralBuf = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(0, 4)
  end.writeUInt16LE(0, 6)
  end.writeUInt16LE(central.length / 2, 8)
  end.writeUInt16LE(central.length / 2, 10)
  end.writeUInt32LE(centralBuf.length, 12)
  end.writeUInt32LE(offset, 16)
  end.writeUInt16LE(0, 20)

  return Buffer.concat([...local, centralBuf, end])
}

/* ---------- 主流程 ---------- */

const distChrome = path.join(root, 'output', 'dist', 'chrome')
const distFirefox = path.join(root, 'output', 'dist', 'firefox')
const distWeb = path.join(root, 'output', 'dist', 'web')
for (const dir of [distChrome, distFirefox]) {
  if (!fs.existsSync(path.join(dir, 'manifest.json'))) {
    console.error('缺少构建产物：' + path.relative(root, dir) + '，请先 npm run build')
    process.exit(1)
  }
}
if (!fs.existsSync(path.join(distWeb, 'index.html'))) {
  console.error('缺少构建产物：' + path.relative(root, distWeb) + '，请先 npm run build')
  process.exit(1)
}

/* 1) 后端 jar：调用 Maven 打包（跳过测试） */
const serverDir = path.join(root, 'server')
const jarName = 'waymarktag-sync-server-1.0.0.jar'
console.log('mvn   打包后端 jar ...')
const mvnArgs = ['-B', '-q', 'package', '-DskipTests']
const mvnResult = process.platform === 'win32'
  ? spawnSync(['mvn.cmd', ...mvnArgs].join(' '), { cwd: serverDir, stdio: 'inherit', shell: true })
  : spawnSync('mvn', mvnArgs, { cwd: serverDir, stdio: 'inherit' })
const jarPath = path.join(serverDir, 'target', jarName)
if (mvnResult.status !== 0 || !fs.existsSync(jarPath)) {
  console.error('后端构建失败：' + path.relative(root, jarPath))
  process.exit(1)
}

/* 2) 清理旧交付目录，但保留 Chrome 打包私钥（保证扩展 ID 不变） */
const keyStore = path.join(root, '.keys', 'waymarktag.pem')
const keyCandidates = [
  keyStore,
  path.join(release, 'extension', 'waymarktag.pem'),
  path.join(release, 'waymarktag.pem')
]
let keyBuf = null
for (const candidate of keyCandidates) {
  if (fs.existsSync(candidate)) { keyBuf = fs.readFileSync(candidate); break }
}
fs.rmSync(release, { recursive: true, force: true })
fs.mkdirSync(path.dirname(keyStore), { recursive: true })
if (keyBuf) fs.writeFileSync(keyStore, keyBuf)

const extDir = path.join(release, 'extension')
const frontendDir = path.join(release, 'frontend')
const backendDir = path.join(release, 'backend')
for (const dir of [extDir, frontendDir, backendDir]) fs.mkdirSync(dir, { recursive: true })

/* 3) 扩展 */
fs.cpSync(distChrome, path.join(extDir, 'chrome'), { recursive: true })
fs.cpSync(distFirefox, path.join(extDir, 'firefox'), { recursive: true })

const chromeZip = path.join(extDir, `waymarktag-chrome-${version}.zip`)
fs.writeFileSync(chromeZip, zipDirectory(distChrome))
console.log('zip   ' + path.relative(root, chromeZip))

const firefoxXpi = path.join(extDir, `waymarktag-firefox-${version}.xpi`)
fs.writeFileSync(firefoxXpi, zipDirectory(distFirefox))
console.log('xpi   ' + path.relative(root, firefoxXpi))

const keyFile = path.join(extDir, 'waymarktag.pem')
if (keyBuf) fs.writeFileSync(keyFile, keyBuf)

// Chrome 有 --pack-extension 才能出 .crx
if (fs.existsSync(CHROME)) {
  const hasKey = fs.existsSync(keyFile)
  const args = [`--pack-extension=${distChrome}`]
  if (hasKey) args.push(`--pack-extension-key=${keyFile}`)

  const result = spawnSync(CHROME, args, { stdio: 'ignore' })
  const producedCrx = distChrome + '.crx'
  const producedPem = distChrome + '.pem'

  if (result.status === 0 && fs.existsSync(producedCrx)) {
    const crx = path.join(extDir, `waymarktag-chrome-${version}.crx`)
    fs.renameSync(producedCrx, crx)
    console.log('crx   ' + path.relative(root, crx))

    if (!hasKey && fs.existsSync(producedPem)) {
      fs.renameSync(producedPem, keyFile)
      fs.writeFileSync(keyStore, fs.readFileSync(keyFile))
      console.log('key   ' + path.relative(root, keyFile) + '（保留它，下次打包扩展 ID 才不变）')
    }
    if (fs.existsSync(producedPem)) fs.rmSync(producedPem)
  } else {
    console.warn('跳过 .crx：Chrome 打包失败（可用环境变量 CHROME 指定 chrome.exe）')
  }
} else {
  console.warn('跳过 .crx：没找到 Chrome（' + CHROME + '）')
}

/* 4) 前端：可直接放到任意静态服务器 / 反向代理的目录，并额外打一个 zip 方便 deploy-frontend.sh 上传 */
fs.cpSync(distWeb, frontendDir, { recursive: true })
console.log('web   ' + path.relative(root, frontendDir))
const now = new Date()
const pad2 = (n) => String(n).padStart(2, '0')
const frontendZipName = `frontend_${String(now.getFullYear()).slice(-2)}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}01.zip`
const frontendZip = path.join(frontendDir, frontendZipName)
fs.writeFileSync(frontendZip, zipDirectory(distWeb))
console.log('zip   ' + path.relative(root, frontendZip))

/* 5) 后端：交付目录只放可执行 jar（建表 / Token 脚本留在仓库 server/ 下） */
fs.copyFileSync(jarPath, path.join(backendDir, jarName))
console.log('jar   ' + path.relative(root, path.join(backendDir, jarName)))

/* 6) 交付目录说明 */
const releaseReadme = `# WayMarkTag 交付目录（v${version}）

- \`extension/\`：浏览器扩展壳（新标签页读取前端页面地址 + Token 后跳转到远端前端）
  - \`chrome/\`、\`firefox/\`：已解压的扩展目录，可在浏览器开发者模式直接加载
  - \`waymarktag-chrome-${version}.zip\` / \`.crx\`、\`waymarktag-firefox-${version}.xpi\`：扩展安装包
  - \`waymarktag.pem\`：Chrome 打包私钥，保留可保持扩展 ID 不变
- \`frontend/\`：静态前端页面（含页面缓存脚本 \`sw.js\`，HTTPS / localhost 下自动启用），部署到 Nginx / Caddy 等静态服务器；前端请求同源 \`/api/waymarktag/data\`，由反向代理原样转发到后端 \`127.0.0.1:8923\`（Caddy 用 \`handle /api/* { reverse_proxy 127.0.0.1:8923 }\`）
  - \`${frontendZipName}\`：同目录内容打成的 zip，可用 \`scripts/deploy-frontend.sh\` 上传部署
- \`backend/\`：自托管同步后端，仅包含可执行 jar（JDK 21）
  - 启动：\`java -jar ${jarName} --spring.profiles.active=prod\`
  - 建表脚本见仓库 \`server/db/schema.sql\`；本次变更（角色 / 工具箱权限 / 便签）见仓库 \`server/db/migration-20261221.sql\`，已有库升级需执行一次
  - Token / 导入脚本见仓库 \`scripts/\`
`
fs.writeFileSync(path.join(release, 'README.md'), releaseReadme)
console.log('\n交付目录: ' + path.relative(root, release))
console.log('  extension/  扩展（chrome、firefox、zip/crx/xpi）')
console.log('  frontend/   静态前端页面')
console.log('  backend/    后端 jar')
