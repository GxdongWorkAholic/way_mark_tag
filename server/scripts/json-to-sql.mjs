#!/usr/bin/env node
/**
 * 把 WayMarkTag 导出的 JSON 文件转换成 PostgreSQL 数据导入 SQL（写入结构化表，可直接被同步接口读取）。
 *
 *   node server/scripts/json-to-sql.mjs <导出文件.json> --user-id <id> [--username waymarktag] [--rotate-token] [-o out.sql]
 *
 * 默认在 JSON 同目录生成同名 .sql 文件（如 WayMarkTag-20261219-abcd.json → WayMarkTag-20261219-abcd.sql）。
 * 生成的 SQL 在一个事务里：
 *   1. wmt_user：id 已存在则只更新 theme / engine / data_version（不改 Token）；不存在则新建用户并写入新 Token；
 *      只有显式传 --rotate-token 时，已存在用户的 Token（token_hash / mac_key）才会被替换；
 *   2. 删除该用户已有的 wmt_page（级联删除 wmt_node / wmt_link）；
 *   3. 重新插入分页、节点（按层级）与链接。
 *
 * 节点父子关系通过 (user_id, node_key) / (user_id, page_key) 的子查询关联，因此可重复执行。
 */
import { createHash, createHmac, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'

const MAC_LABEL = 'waymarktag:mac:v1'
const THEMES = ['light', 'dark']
const ENGINES = ['google', 'baidu']
const MAX_NAME = 32
const MAX_KEY = 64
const MAX_URL = 2048

function usage() {
  console.log('用法: node server/scripts/json-to-sql.mjs <导出文件.json> --user-id <id> [--username waymarktag] [--rotate-token] [-o out.sql]')
  console.log('')
  console.log('  --user-id N     目标用户 wmt_user.id，默认 1（已存在则保留其 Token，只更新数据与偏好）')
  console.log('  --username      用户不存在时新建用户使用的用户名，默认 waymarktag')
  console.log('  --rotate-token  强制轮换已存在用户的 Token（旧 Token 失效；默认不改 Token）')
  console.log('  -o, --output    SQL 输出路径；默认输出到 JSON 文件同目录的同名 .sql 文件')
  console.log('')
  console.log('Token 永不过期：仅新建用户或显式 --rotate-token 时才会变化，运行后会打印出来。')
}

function fail(message) {
  console.error('错误: ' + message)
  process.exit(1)
}

function parseArgs(argv) {
  let input = ''
  let output = ''
  let username = 'waymarktag'
  let userId = 1
  let rotateToken = false
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '-h' || arg === '--help') {
      usage()
      process.exit(0)
    } else if (arg === '--rotate-token') {
      rotateToken = true
    } else if (arg === '--user-id' || arg === '-u') {
      userId = Number(argv[++i])
    } else if (arg.startsWith('--user-id=')) {
      userId = Number(arg.slice('--user-id='.length))
    } else if (arg === '--username') {
      username = argv[++i] || ''
    } else if (arg.startsWith('--username=')) {
      username = arg.slice('--username='.length)
    } else if (arg === '-o' || arg === '--output') {
      output = argv[++i] || ''
    } else if (arg.startsWith('--output=')) {
      output = arg.slice('--output='.length)
    } else if (arg.startsWith('-')) {
      fail('未知参数: ' + arg)
    } else if (!input) {
      input = arg
    } else {
      fail('只能指定一个 JSON 文件')
    }
  }
  if (!input) {
    usage()
    process.exit(1)
  }
  if (!Number.isInteger(userId) || userId <= 0) fail('--user-id 必须是正整数')
  username = username.trim()
  if (!username) fail('--username 不能为空')
  if (username.length > 64) fail('--username 不能超过 64 个字符')
  return { input, output, userId, username, rotateToken }
}

const sqlText = (value) => "'" + String(value).replace(/'/g, "''") + "'"

function requireString(value, what, maxLength) {
  if (typeof value !== 'string' || !value.trim()) fail(what + ' 必须是非空字符串')
  const text = value.trim()
  if (text.length > maxLength) fail(what + ' 超过 ' + maxLength + ' 个字符: ' + text)
  return text
}

function buildModel(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('导出文件顶层必须是 JSON 对象')
  if (!Array.isArray(raw.pages)) {
    fail('导出文件缺少 pages 数组（请使用当前版本扩展导出的备份文件）')
  }

  const model = {
    version: Number.isInteger(raw.version) && raw.version > 0 ? raw.version : 3,
    theme: THEMES.includes(raw.theme) ? raw.theme : 'light',
    engine: ENGINES.includes(raw.engine) ? raw.engine : 'google',
    pages: [],
    nodes: [],
    links: []
  }

  const pageKeys = new Set()
  const nodeKeys = new Set()

  function walkItems(items, pageKey, parentKey, depth, where) {
    if (items == null) return
    if (!Array.isArray(items)) fail(where + ' 必须是数组')
    items.forEach((item, index) => {
      const at = where + '[' + index + ']'
      if (!item || typeof item !== 'object') fail(at + ' 不是对象')
      const key = requireString(item.id, at + '.id', MAX_KEY)
      if (nodeKeys.has(key)) fail('节点 id 重复: ' + key)
      nodeKeys.add(key)

      if (item.type !== 'site' && item.type !== 'folder') {
        fail(at + '.type 必须是 "site" 或 "folder"')
      }
      const name = requireString(item.name, at + '.name', MAX_NAME)
      const node = {
        key,
        pageKey,
        parentKey,
        type: item.type,
        name,
        sort: index,
        depth
      }
      model.nodes.push(node)

      if (item.type === 'folder') {
        walkItems(item.items, pageKey, key, depth + 1, at + '.items')
        return
      }

      if (!Array.isArray(item.links) || item.links.length === 0) {
        fail(at + ' 是网站节点但没有 links 数组')
      }
      item.links.forEach((link, linkIndex) => {
        const linkAt = at + '.links[' + linkIndex + ']'
        if (!link || typeof link !== 'object') fail(linkAt + ' 不是对象')
        const url = requireString(link.url, linkAt + '.url', MAX_URL)
        const label = typeof link.label === 'string' ? link.label.trim() : ''
        if (label.length > MAX_NAME) fail(linkAt + '.label 超过 ' + MAX_NAME + ' 个字符')
        model.links.push({ nodeKey: key, label, url, sort: linkIndex })
      })
    })
  }

  raw.pages.forEach((page, index) => {
    const at = 'pages[' + index + ']'
    if (!page || typeof page !== 'object') fail(at + ' 不是对象')
    const key = requireString(page.id, at + '.id', MAX_KEY)
    if (pageKeys.has(key)) fail('分页 id 重复: ' + key)
    pageKeys.add(key)
    const name = requireString(page.name, at + '.name', MAX_NAME)
    model.pages.push({ key, name, sort: index })
    walkItems(page.items, key, null, 0, at + '.items')
  })

  return model
}

function generateSql(model, options, tokenHash, macKey, sourceFile) {
  const { userId, username, rotateToken } = options
  const lines = []
  lines.push('-- WayMarkTag 导出数据导入 SQL（PostgreSQL 16+）')
  lines.push('-- 来源文件: ' + String(sourceFile).replace(/[\r\n]/g, ' '))
  lines.push('-- 目标用户: wmt_user.id = ' + userId)
  lines.push(rotateToken
    ? '-- Token: 已指定 --rotate-token，已存在用户的 token_hash / mac_key 会被替换（旧 Token 失效）'
    : '-- Token: 默认不改已存在用户的 Token；仅当该 id 不存在、新建用户时写入本次生成的新 Token')
  lines.push('-- 执行前请确认已执行 server/db/schema.sql 建表')
  lines.push('')
  lines.push('BEGIN;')
  lines.push('')
  lines.push('DO $$')
  lines.push('BEGIN')
  lines.push('    IF EXISTS (SELECT 1 FROM wmt_user WHERE id = ' + userId + ') THEN')
  lines.push('        UPDATE wmt_user')
  lines.push('           SET theme = ' + sqlText(model.theme) + ',')
  if (rotateToken) {
    lines.push('               token_hash = ' + sqlText(tokenHash) + ',')
    lines.push('               mac_key = ' + sqlText(macKey) + ',')
  }
  lines.push('               engine = ' + sqlText(model.engine) + ',')
  lines.push('               data_version = ' + model.version + ',')
  lines.push('               updated_at = now()')
  lines.push('         WHERE id = ' + userId + ';')
  lines.push('    ELSE')
  lines.push('        INSERT INTO wmt_user (id, username, token_hash, mac_key, data_version, theme, engine)')
  lines.push('        VALUES (' + userId + ', ' + sqlText(username) + ', ' + sqlText(tokenHash) + ', ' + sqlText(macKey) + ', ' + model.version + ', ' + sqlText(model.theme) + ', ' + sqlText(model.engine) + ');')
  lines.push('        PERFORM setval(pg_get_serial_sequence(\'wmt_user\', \'id\'),')
  lines.push('                       GREATEST((SELECT COALESCE(MAX(id), 1) FROM wmt_user), 1));')
  lines.push('    END IF;')
  lines.push('END $$;')
  lines.push('')
  lines.push('DELETE FROM wmt_page WHERE user_id = ' + userId + ';')

  if (model.pages.length) {
    lines.push('')
    lines.push('INSERT INTO wmt_page (user_id, page_key, name, sort_order) VALUES')
    lines.push(model.pages.map((page) =>
      '    (' + userId + ', ' + sqlText(page.key) + ', ' + sqlText(page.name) + ', ' + page.sort + ')'
    ).join(',\n') + ';')
  }

  const depths = [...new Set(model.nodes.map((node) => node.depth))].sort((a, b) => a - b)
  for (const depth of depths) {
    const rows = model.nodes.filter((node) => node.depth === depth)
    lines.push('')
    lines.push('-- 第 ' + depth + ' 层节点')
    lines.push('INSERT INTO wmt_node (user_id, page_id, parent_id, node_key, node_type, name, sort_order, depth) VALUES')
    lines.push(rows.map((node) => {
      const pageId = '(SELECT id FROM wmt_page WHERE user_id = ' + userId + ' AND page_key = ' + sqlText(node.pageKey) + ')'
      const parentId = node.parentKey === null
        ? 'NULL'
        : '(SELECT id FROM wmt_node WHERE user_id = ' + userId + ' AND node_key = ' + sqlText(node.parentKey) + ')'
      return '    (' + [
        userId,
        pageId,
        parentId,
        sqlText(node.key),
        sqlText(node.type),
        sqlText(node.name),
        node.sort,
        node.depth
      ].join(', ') + ')'
    }).join(',\n') + ';')
  }

  if (model.links.length) {
    lines.push('')
    lines.push('INSERT INTO wmt_link (node_id, label, url, sort_order) VALUES')
    lines.push(model.links.map((link) => {
      const nodeId = '(SELECT id FROM wmt_node WHERE user_id = ' + userId + ' AND node_key = ' + sqlText(link.nodeKey) + ')'
      return '    (' + [nodeId, sqlText(link.label), sqlText(link.url), link.sort].join(', ') + ')'
    }).join(',\n') + ';')
  }

  lines.push('')
  lines.push('COMMIT;')
  lines.push('')
  return lines.join('\n')
}

const options = parseArgs(process.argv.slice(2))

let text
try {
  text = fs.readFileSync(options.input, 'utf8')
} catch (e) {
  fail('无法读取文件 ' + options.input + ': ' + e.message)
}
if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)

let raw
try {
  raw = JSON.parse(text)
} catch (e) {
  fail('JSON 解析失败: ' + e.message)
}

const model = buildModel(raw)

// 生成永不过期的 Token：服务端只存摘要和派生出的签名密钥，Token 明文只在这里输出一次
const token = randomBytes(32).toString('base64url')
const tokenHash = createHash('sha256').update(token, 'utf8').digest('hex')
const macKey = createHmac('sha256', Buffer.from(token, 'utf8')).update(MAC_LABEL, 'utf8').digest('hex')

const parsedInput = path.parse(options.input)
const output = options.output || path.join(parsedInput.dir, (parsedInput.name || parsedInput.base) + '.sql')
const sql = generateSql(model, options, tokenHash, macKey, options.input)

fs.writeFileSync(output, sql, 'utf8')
console.log('已生成 SQL: ' + output)
console.log('目标用户: wmt_user.id = ' + options.userId + '（不存在时新建用户名 ' + options.username + '）')
console.log('数据统计: ' + model.pages.length + ' 个分页，' + model.nodes.length + ' 个节点，' + model.links.length + ' 条链接')
console.log('')
if (options.rotateToken) {
  console.log('Token（已指定 --rotate-token：执行 SQL 后该用户旧 Token 失效，请把新 Token 填到扩展）：')
} else {
  console.log('Token（永不过期；仅当 wmt_user.id = ' + options.userId + ' 不存在、新建用户时生效，已存在的用户 Token 保持不变）：')
}
console.log(token)
