#!/usr/bin/env node
/**
 * 生成 WayMarkTag 同步用户的 Token，并输出对应的 PostgreSQL upsert 语句。
 *
 *   node scripts/make-token.mjs <用户名>                 随机生成 Token
 *   node scripts/make-token.mjs <用户名> --token <自定值>  使用自己记得住的值（如密码）
 *
 * 同一用户名已存在时会更新它的 token_hash / mac_key（旧 Token 立即失效），
 * 所以忘记 Token 时可以重新执行一次。数据库只保留 Token 的 SHA-256 摘要和派生的 MAC 密钥。
 */
import { createHash, createHmac, randomBytes } from 'node:crypto'
import process from 'node:process'

const MAC_LABEL = 'waymarktag:mac:v1'
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
const TOKEN_LENGTH = 32

/** 32 位大小写字母 + 数字随机串（与前端 /resetToken 页面一致） */
function randomToken() {
  const limit = 256 - (256 % ALPHABET.length)
  let out = ''
  while (out.length < TOKEN_LENGTH) {
    const buf = randomBytes(TOKEN_LENGTH * 2)
    for (let i = 0; i < buf.length && out.length < TOKEN_LENGTH; i += 1) {
      if (buf[i] < limit) out += ALPHABET[buf[i] % ALPHABET.length]
    }
  }
  return out
}

function usage() {
  console.log('用法: node scripts/make-token.mjs <用户名> [--token <自定义Token>]')
  console.log('不传 --token 时随机生成 32 位大小写字母 + 数字 Token；传入时会用你给的值，方便自己记住。')
  console.log('输出一段可直接执行的 SQL（同名用户存在则更新，不存在则创建）。')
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

let customToken = null
const positional = []
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i]
  if (arg === '--token' || arg === '-t') {
    if (i + 1 >= args.length) fail('--token 后面需要跟自定义 Token')
    customToken = args[i + 1]
    i += 1
  } else if (arg.startsWith('--token=')) {
    customToken = arg.slice('--token='.length)
  } else if (arg.startsWith('-')) {
    fail('未知参数: ' + arg)
  } else {
    positional.push(arg)
  }
}

if (positional.length !== 1) {
  usage()
  process.exit(1)
}

const username = positional[0].trim()
if (!username) fail('用户名不能为空')
if (username.length > 64) fail('用户名不能超过 64 个字符')

let token
if (customToken !== null) {
  token = customToken.trim()
  if (!token) fail('自定义 Token 不能为空')
  if (token.length < 8) fail('自定义 Token 至少 8 个字符（建议 12 位以上的密码）')
  if (token.length > 256) fail('自定义 Token 不能超过 256 个字符')
} else {
  token = randomToken()
}

const tokenHash = createHash('sha256').update(token, 'utf8').digest('hex')
const macKey = createHmac('sha256', Buffer.from(token, 'utf8')).update(MAC_LABEL, 'utf8').digest('hex')
const sqlUsername = username.replace(/'/g, "''")

console.log('用户名: ' + username)
console.log('Token : ' + token)
console.log('')
console.log('在数据库中执行下面的 SQL（同名用户已存在时更新 Token，旧 Token 立即失效）：')
console.log(`INSERT INTO wmt_user (username, token_hash, mac_key) VALUES ('${sqlUsername}', '${tokenHash}', '${macKey}')
ON CONFLICT (username) DO UPDATE SET token_hash = EXCLUDED.token_hash, mac_key = EXCLUDED.mac_key;`)
console.log('')
console.log('然后在扩展入口的「连接自托管服务」弹窗里填入服务地址和上面的 Token（填一次后浏览器会记住）。')
