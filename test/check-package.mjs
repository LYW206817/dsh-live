import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { browserSource } from './desktop-source.mjs'

// 只检查本项目由 npm pack 生成的本地包，不解压到磁盘。
const archive = resolve(process.argv[2] ?? './dsh-acp-stream-0.9.0.tgz')
const tar = (...args) => execFileSync('tar', args, { windowsHide: true })
const desktop = archive.endsWith('dsh-desktop-progress-0.9.0.tgz')
const allowed = (desktop ? [
  'CHANGELOG.md', 'LICENSE', 'README.md', 'README.zh-CN.md', 'client.js',
  'desktop.patch.yml', 'desktop-entry.mjs', 'desktop.mjs', 'recovery.mjs', 'progress.mjs', 'package.json',
] : [
  'CHANGELOG.md', 'LICENSE', 'README.md', 'README.zh-CN.md', 'bridge.mjs',
  'cordis.patch.yml', 'timeline.mjs', 'entry.mjs', 'live-text.mjs', 'progress.mjs', 'package.json',
]).map(name => 'package/' + name)
const files = tar('-tzf', archive).toString().trim().split(/\r?\n/)
assert.deepEqual(files.sort(), allowed.sort())
const suspicious = [
  /[a-z]:[\\/](?:users|softwaredownload|dev-starter|dsh-acp-stream)\b/i,
  /\/(?:home|Users)\/[^/]+\//, /\.dsh[\\/]profiles/i, /\.bak\b/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\b(?:sk-|gh[pousr]_|github_pat_)[\w-]{12,}/,
  /\bBearer\s+\S+/i, /\b(?:api[_-]?key|password|secret|access[_-]?token)\s*[:=]\s*['"]?[^\s'"]+/i,
  /[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}/i,
]
for (const name of files) {
  const bytes = tar('-xOzf', archive, name)
  if (desktop && name === 'package/package.json') {
    const pkg = JSON.parse(bytes)
    assert.equal(pkg.name, 'dsh-desktop-progress')
    assert.equal(pkg.version, '0.9.0')
    assert.equal(pkg.dsh.bundle.patch, './desktop.patch.yml')
    assert.equal(pkg.exports['./client'], './client.js')
    assert.ok(!pkg.dependencies && !pkg.scripts)
  } else if (desktop && name === 'package/client.js') {
    assert.equal(bytes.toString(), browserSource)
  } else {
    const local = readFileSync(new URL('../' + name.slice(8), import.meta.url))
    assert.ok(bytes.equals(local), 'content differs from source in ' + name)
  }
  for (const pattern of suspicious) assert.ok(!pattern.test(bytes.toString()), 'review ' + name)
}
console.log('Allowlist, source byte comparison and sensitive-pattern scan OK', files.length, 'files')
console.log('SHA256', createHash('sha256').update(readFileSync(archive)).digest('hex'))
