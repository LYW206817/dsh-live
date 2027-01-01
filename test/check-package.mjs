import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { browserSource } from './desktop-source.mjs'
import { inspectContent } from './sensitive-content.mjs'

// 只读核对由 npm pack 生成的本地包。归档名称不参与产品或版本判定。
assert.ok(process.argv[2], 'Usage: node test/check-package.mjs <bundle.tgz>')
const archive = resolve(process.argv[2])
const tar = (...args) => execFileSync('tar', args, { windowsHide: true })
const files = tar('-tzf', archive).toString().trim().split(/\r?\n/)
const manifestPath = 'package/package.json'
const extract = name => tar('-xOzf', archive, name)
assert.equal(files.filter(name => name === manifestPath).length, 1, 'expected one package manifest')
const manifest = JSON.parse(extract(manifestPath))
assert.ok(['dsh-acp-stream', 'dsh-desktop-progress'].includes(manifest.name), 'unknown bundle')
const desktop = manifest.name === 'dsh-desktop-progress'
const source = name => readFileSync(new URL('../' + name, import.meta.url))
const expected = JSON.parse(source('package.json'))
const desktopSource = 'packages/dsh-desktop-progress/'
assert.equal(manifest.version, expected.version)
const common = ['CHANGELOG.md', 'LICENSE', 'README.md', 'README.zh-CN.md', 'package.json',
  'docs/README.md', 'docs/images/waiting.png', 'docs/images/steered.png', 'docs/images/included.png']
const allowed = [...common, ...(desktop ? [
  'client.js', 'desktop.patch.yml', 'desktop-entry.mjs', 'desktop.mjs', 'recovery.mjs', 'progress.mjs',
] : [
  'bridge.mjs', 'cordis.patch.yml', 'timeline.mjs', 'entry.mjs', 'live-text.mjs', 'progress.mjs',
])].map(name => 'package/' + name)
assert.deepEqual(files.sort(), allowed.sort())
for (const name of files) {
  const bytes = extract(name)
  if (desktop && name === manifestPath) {
    assert.ok(bytes.equals(source(desktopSource + 'package.json')), 'Desktop manifest differs from the catalog source')
    assert.equal(manifest.type, 'module')
    assert.equal(manifest.license, expected.license)
    assert.deepEqual(manifest.engines, { node: expected.engines.node, dsh: '0.4.0-rc.2' })
    assert.deepEqual(manifest.os, ['win32'])
    assert.deepEqual(manifest.exports, { '.': './desktop-entry.mjs', './client': './client.js', './package.json': './package.json' })
    assert.deepEqual(manifest.dsh, { bundle: { patch: './desktop.patch.yml' },
      client: { platform: 'web', inject: ['@deepseek-ai/dsh-client-ui-chat'] } })
    assert.ok(!['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies',
      'bundledDependencies', 'bundleDependencies', 'scripts', 'bin'].some(key => Object.hasOwn(manifest, key)),
    'unexpected Desktop runtime fields')
  } else if (desktop && name === 'package/client.js') {
    assert.equal(bytes.toString(), browserSource)
  } else if (desktop && name === 'package/desktop.patch.yml') {
    assert.ok(bytes.equals(source(desktopSource + 'desktop.patch.yml')), 'Desktop patch differs from source')
  } else {
    assert.ok(bytes.equals(source(name.slice(8))), 'content differs from source in ' + name)
  }
  inspectContent(name, bytes)
}
console.log(manifest.name, manifest.version, 'allowlist, source byte comparison and sensitive-pattern scan OK', files.length, 'files')
console.log('SHA256', createHash('sha256').update(readFileSync(archive)).digest('hex'))
