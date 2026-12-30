import { basename, join, resolve } from 'node:path'
import { copyFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { sandbox } from './host.mjs'

const lab = sandbox()
const profile = ['--profile', 'stream-test']
const config = () => lab.run(...profile, '--dump-config')
try {
  const before = config()
  const source = resolve(process.argv[3] ?? '.')
  const tarball = source.endsWith('.tgz')
  if (tarball) copyFileSync(source, join(lab.cwd, basename(source)))
  lab.run('plugin', ...profile, 'add', tarball ? './' + basename(source) : source)
  const after = config()
  const rows = after.split(/^- id: /m).filter(row => /^acp\r?\n/.test(row))
  assert.equal(rows.length, 2)
  assert.match(rows[0], /@deepseek-ai\/dsh-acp'/)
  assert.match(rows[0], /disabled: true/)
  assert.match(rows[1], /entry\.mjs/)
  assert.doesNotMatch(rows[1], /disabled: true/)
  console.log('Installed', source)
  const c = lab.connect('installed')
  try {
    await c.rpc('initialize', { protocolVersion: 1, clientCapabilities: {} })
    const id = await c.create()
    await c.prompt(id, 'early')
    const parts = c.packets.filter(p => p.params?.update?.sessionUpdate === 'agent_message_chunk')
    assert.equal(parts[0].params.update.content.text, 'early-A')
    assert.equal(parts.map(p => p.params.update.content.text).join(''), 'early-ABC')
    console.log('Confirmed stdio stream from bundle')
  } finally { await c.close() }
  lab.run('plugin', ...profile, 'remove', 'dsh-acp-stream')
  assert.equal(config(), before)
  console.log('Removed, identical original config')
} finally { lab.cleanup() }
