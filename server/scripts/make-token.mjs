#!/usr/bin/env node
/**
 * 生成 WayMarkTag 同步用户 Token，并输出对应的 PostgreSQL INSERT 语句。
 *
 *   node server/scripts/make-token.mjs <用户名>
 *
 * Token 只在这里显示一次；数据库只保留它的 SHA-256 摘要和派生的 MAC 密钥，
 * 服务器无法从中还原 Token，也无法解密同步数据。
 */
import { createHash, createHmac, randomBytes } from 'node:crypto'
import process from 'node:process'

const MAC_LABEL = 'waymarktag:mac:v1'

function usage() {
  console.log('用法: node server/scripts/make-token.mjs <用户名>')
  console.log('用户名最长 64 个字符，输出一段可直接执行的 SQL（INSERT INTO wmt_user）。')
}

function fail(message) {
  console.error('错误: ' + message)
  process.exit(1)
}

const args = process.argv.slice(2)
if (args.includes('-h') || args.includes('--help')) {
  usage()
  process.exit(0)
}
const positional = args.filter((arg) => !arg.startsWith('-'))
if (positional.length !== 1) {
  usage()
  process.exit(1)
}

const username = positional[0].trim()
if (!username) fail('用户名不能为空')
if (username.length > 64) fail('用户名不能超过 64 个字符')

const token = randomBytes(32).toString('base64url')
const tokenHash = createHash('sha256').update(token, 'utf8').digest('hex')
const macKey = createHmac('sha256', Buffer.from(token, 'utf8')).update(MAC_LABEL, 'utf8').digest('hex')
const sqlUsername = username.replace(/'/g, "''")

console.log('用户名: ' + username)
console.log('Token : ' + token)
console.log('')
console.log('在数据库中执行下面的 SQL 创建用户：')
console.log(`INSERT INTO wmt_user (username, token_hash, mac_key) VALUES ('${sqlUsername}', '${tokenHash}', '${macKey}');`)
console.log('')
console.log('然后在扩展「设置 → 数据 → 自托管」中填入服务地址和上面的 Token。')
