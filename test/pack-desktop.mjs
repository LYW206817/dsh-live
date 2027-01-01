import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { browserSource } from './desktop-source.mjs'

// 桌面包独立构建，沿用官方模块注册格式。由白名单选择发布文件。
const src = name => new URL('../' + name, import.meta.url)
const desktop = new URL('../packages/dsh-desktop-progress/', import.meta.url)
const manifest = JSON.parse(readFileSync(new URL('package.json', desktop)))
assert.equal(manifest.version, JSON.parse(readFileSync(src('package.json'))).version, 'bundle versions must match')
const root = mkdtempSync(join(tmpdir(), 'dsh-desktop-build-'))
const out = resolve(process.argv[2] ?? '.')
try {
  mkdirSync(join(root, 'docs/images'), { recursive: true })
  for (const file of ['desktop-entry.mjs', 'desktop.mjs', 'recovery.mjs', 'progress.mjs',
    'README.md', 'README.zh-CN.md', 'LICENSE', 'CHANGELOG.md', 'docs/README.md',
    'docs/images/waiting.png', 'docs/images/steered.png', 'docs/images/included.png']) copyFileSync(src(file), join(root, file))
  for (const file of ['package.json', 'desktop.patch.yml']) copyFileSync(new URL(file, desktop), join(root, file))
  writeFileSync(join(root, 'client.js'), browserSource)
  if (!process.env.npm_execpath) throw Error('Use npm run pack:desktop -- <output directory>')
  execFileSync(process.execPath, [process.env.npm_execpath, 'pack', '--ignore-scripts', '--silent',
    '--pack-destination', out], { cwd: root, windowsHide: true, stdio: 'inherit' })
} finally {
  rmSync(root, { recursive: true, force: true })
}
