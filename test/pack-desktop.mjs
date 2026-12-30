import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { browserSource } from './desktop-source.mjs'

// 桌面包独立构建，沿用官方模块注册格式。由白名单选择发布文件。
const src = name => new URL('../' + name, import.meta.url)
const { version, license, engines } = JSON.parse(readFileSync(src('package.json')))
const name = 'dsh-desktop-progress'
const root = mkdtempSync(join(tmpdir(), 'dsh-desktop-build-'))
const out = resolve(process.argv[2] ?? '.')
const manifest = {
  name, version, license, engines, type: 'module',
  description: 'Optional adaptive progress for DeepSeek Harness Desktop',
  exports: { '.': './desktop-entry.mjs', './client': './client.js', './package.json': './package.json' },
  dsh: { bundle: { patch: './desktop.patch.yml' },
    client: { platform: 'web', inject: ['@deepseek-ai/dsh-client-ui-chat'] } },
}
try {
  mkdirSync(join(root, 'docs/images'), { recursive: true })
  for (const file of ['desktop-entry.mjs', 'desktop.mjs', 'desktop.patch.yml', 'recovery.mjs', 'progress.mjs',
    'README.md', 'README.zh-CN.md', 'LICENSE', 'CHANGELOG.md', 'docs/README.md',
    'docs/images/waiting.png', 'docs/images/steered.png', 'docs/images/included.png']) copyFileSync(src(file), join(root, file))
  writeFileSync(join(root, 'package.json'), JSON.stringify(manifest, null, 2) + '\n')
  writeFileSync(join(root, 'client.js'), browserSource)
  if (!process.env.npm_execpath) throw Error('Use npm run pack:desktop -- <output directory>')
  execFileSync(process.execPath, [process.env.npm_execpath, 'pack', '--ignore-scripts', '--silent',
    '--pack-destination', out], { cwd: root, windowsHide: true, stdio: 'inherit' })
} finally {
  rmSync(root, { recursive: true, force: true })
}
