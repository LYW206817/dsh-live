import { collectDiagnostics, checkedEvents } from './diagnostics.mjs'
import assert from 'node:assert/strict'
import { appendFileSync, copyFileSync, readdirSync, readFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import { sandbox } from './host.mjs'

const marker = 'Interactive progress ('
const engine = 'Send the user a 1–2 sentence update'
const init = { protocolVersion: 1, clientCapabilities: {} }
const lab = sandbox()

// 在一次性测试目录检查官方准入后的系统段，绝不读取真实用户目录。
function systemText(id) {
  const files = readdirSync(lab.cwd, { recursive: true })
    .filter(p => p.endsWith('session.v4.jsonl.zstd') && p.includes(id))
  assert.equal(files.length, 1)
  const raw = zstdDecompressSync(readFileSync(join(lab.cwd, files[0]))).toString()
  const messages = raw.trim().split('\n').map(line => JSON.parse(line))
  const latest = messages.findLast(e => e.type === 'turn/start').data.turn
  const segments = messages.filter(e => e.type === 'system/message')
    .map(e => ({ step: e.data.step, turn: e.data.turn, sections: e.data.message.source.sections,
      text: e.data.message.content.map(b => b.text).join('\n') }))
  return { latest, segments }
}

const update = p => p.params?.update
async function run(mode, selected, resume, override) {
  const c = lab.connect(mode, override)
  const trace = collectDiagnostics(c.child.stderr)
  let id
  try {
    await c.rpc('initialize', init)
    if (resume) {
      id = resume
      await c.rpc('session/resume', { sessionId: id, ...c.workspace })
    } else id = await c.create()
    c.decision = 'allow-once'
    const pos = c.packets.length
    assert.equal((await c.prompt(id, 'progress')).stopReason, 'end_turn')
    const events = c.packets.slice(pos).map(update).filter(Boolean)
    const texts = events.filter(u => u.sessionUpdate === 'agent_message_chunk')
    assert.equal(texts.map(u => u.content.text).join(''), '检查样例。样例通过，复核结果。复核完成。')
    assert.equal(new Set(texts.map(u => u.messageId)).size, 3)
    assert.equal(events.filter(u => u.sessionUpdate === 'tool_call_update' && u.status === 'completed').length, 2)
    if (['patched', 'guide-drift', 'installed'].includes(mode)) assert.ok(texts.length > 3)
    await c.rpc('session/close', { sessionId: id })
  } finally { await c.close() }
  const diagnostics = checkedEvents(trace, 'acp')
  if (selected === 'adaptive') assert.ok(diagnostics.includes('checkpoint'))
  else assert.equal(diagnostics.length, 0)
  const { latest, segments } = systemText(id)
  const last = segments.filter(e => e.turn === latest)
  if (selected) {
    if (selected === 'adaptive') {
      const guides = last.filter(e => e.sections.some(s => s.name === 'dsh-acp-stream:progress' && s.state !== 'retired'))
      assert.ok(guides.length > 0)
      for (const e of guides) {
        assert.ok(e.text.includes(engine))
        assert.doesNotMatch(e.text, /Quiet phase|skip the preamble|Lead with the outcome/)
      }
    } else {
      assert.ok(last.some(e => e.text.includes(marker + selected + ')')))
      assert.ok(last.some(e => e.text.includes(engine)))
      if (selected === 'verbose') assert.ok(last.some(e => e.text.includes('milestone reached')))
    }
  } else {
    assert.ok(!last.some(e => e.sections.some(s => s.name === 'dsh-acp-stream:progress' && s.state !== 'retired')))
    assert.ok(!last.some(e => e.text.includes(marker) || e.text.includes('At this checkpoint')), 'unexpected guidance')
    if (resume) assert.ok(last.some(retired), 'old progress section still active after restart')
  }
  console.log(mode, selected ?? 'native', resume ? 'resumed' : 'new', 'OK')
  return id
}

function retired(e) {
  return e.sections?.some(s => s.name === 'dsh-acp-stream:progress' && s.state === 'retired')
}

async function batched() {
  const c = lab.connect()
  let id
  try {
    await c.rpc('initialize', init)
    id = await c.create()
    c.decision = 'allow-once'
    assert.equal((await c.prompt(id, 'batched')).stopReason, 'end_turn')
    assert.equal(c.packets.map(update).filter(u => u?.sessionUpdate === 'agent_message_chunk')
      .map(u => u.content.text).join(''), '检查样例。复核完成。')
    await c.rpc('session/close', { sessionId: id })
  } finally { await c.close() }
  const { segments } = systemText(id)
  assert.ok(segments.some(e => e.step === 1 && e.text.includes(engine)))
  assert.ok(segments.some(e => e.step === 2 && e.text.includes('At this checkpoint') && e.text.includes(engine)))
  assert.ok(!segments.some(e => e.text.includes('Quiet phase')))
  console.log('first input + tool-only step keep upstream guidance')
}

async function background() {
  const c = lab.connect()
  let id
  try {
    await c.rpc('initialize', init)
    id = await c.create()
    await c.prompt(id, 'schedule')
    await c.wait(p => update(p)?.content?.text?.endsWith('C'))
    await c.rpc('session/close', { sessionId: id })
  } finally { await c.close() }
  const { segments } = systemText(id)
  assert.ok(segments.some(e => e.turn === 1 && e.text.includes(engine)))
  assert.ok(segments.some(e => e.turn === 2 && retired(e)), 'host did not retire foreground instructions')
  assert.ok(!segments.some(e => e.turn === 2 && e.text.includes(engine)))
  console.log('background turn retired foreground guidance')
}

try {
  const id = await run('patched')
  await run('patched', 'concise', undefined, 'concise')
  appendFileSync(join(lab.cwd, 'offline.yml'),
    '- id: acp\n  config:\n    provider: offline\n    model: mock\n    progress:\n      mode: adaptive\n      minIntervalMs: 0\n      diagnostics: true\n')
  const adaptive = await run('patched', 'adaptive')
  await batched()
  await run('patched', 'adaptive', id)
  const verbose = await run('patched', 'verbose', undefined, 'verbose')
  await run('guide-drift', null, verbose)
  await run('patched', null, adaptive, 'native')
  await run('patched', null, undefined, 'invalid')
  await background()
  await run('off', null, id)
  await run('mismatch')
  if (process.argv[3]) {
    const profile = ['--profile', 'stream-test']
    const before = lab.run(...profile, '--dump-config')
    const source = resolve(process.argv[3])
    copyFileSync(source, join(lab.cwd, basename(source)))
    lab.run('plugin', ...profile, 'add', './' + basename(source))
    await run('installed', 'adaptive')
    lab.run('plugin', ...profile, 'remove', 'dsh-acp-stream')
    assert.equal(lab.run(...profile, '--dump-config'), before)
  }
} finally { lab.cleanup() }
