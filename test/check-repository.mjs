import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { lstatSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { inspectContent } from './sensitive-content.mjs'

const root = new URL('../', import.meta.url)
const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
  { cwd: fileURLToPath(root), windowsHide: true }).toString().split('\0').filter(Boolean)

for (const name of new Set(files)) {
  const file = fileURLToPath(root) + name
  const stats = lstatSync(file, { throwIfNoEntry: false })
  if (!stats) continue // Git still lists unstaged deletions in the index.
  assert.ok(!/(^|\/)(?:\.env(?:\.[^/]+)?|\.npmrc|\.dsh|profiles|sessions)(?:\/|$)|\.(?:pem|pfx|key|jsonl|har|log|bak|sqlite3?|db|tgz|zip)$/i.test(name),
    'review file path ' + name)
  assert.ok(stats.isFile(), 'review non-regular file ' + name)
  let bytes = readFileSync(file)
  // 精确排除两条声明。其余内容（包括这些文件的其他行）仍扫描。
  if (name === '.gitignore') bytes = Buffer.from(bytes.toString().replace(/^\*\.bak\r?$/m, ''))
  if (name === 'test/desktop-integration.mjs') {
    bytes = Buffer.from(bytes.toString().replace(/^  const secret\s=\srandomBytes\(32\)\.toString\('base64url'\)\r?$/m, ''))
  }
  inspectContent(name, bytes)
}
console.log('Repository path, text and PNG scan OK', new Set(files).size, 'files')
