import test from 'node:test'
import assert from 'node:assert/strict'
import { installDesktop } from '../desktop.mjs'
import { recoveredTurns } from '../recovery.mjs'

const original = { name: 'behavior:progress-updates', order: 5, text: 'native guidance' }
const assembly = { sections: [{ name: 'other', text: 'unchanged' }, original] }
function host() {
  const handlers = {}
  let mode = 'adaptive'
  const ctx = { on(name, fn) { handlers[name] = fn } }
  installDesktop(ctx, () => mode, original)
  function open() {
    const session = {}
    const agent = { session }
    const event = (type, data = {}) => handlers['session/event'](session, { type, data: { turn: 1, ...data } })
    const claim = (source = { kind: 'user', rpcId: 'abc' }, turn = 1) =>
      handlers['agent/inbox/claimed']({ agent, message: { source }, turn })
    const get = (base = assembly, who = agent) =>
      handlers['system-prompt/assemble'](base, { session, agent: who }, async () => base)
    const close = () => handlers['agent/disposed']({ agent })
    event('turn/start')
    return { get, claim, close, event }
  }
  return { open, mode(m) { mode = m } }
}

test('桌面仅调整本人交互轮的原生段，不改其他段、后台会话、自定义提示或已关闭的轮次', async () => {
  const h = host(), a = h.open(), b = h.open()
  a.claim()
  b.claim({ kind: 'user' })
  const x = await a.get()
  assert.equal(x.sections.length, 2)
  assert.equal(x.sections[0], assembly.sections[0])
  assert.equal(x, assembly)
  assert.equal(original.text, 'native guidance')
  assert.equal(await b.get(), assembly)
  assert.equal(await a.get(assembly, {}), assembly)
  for (const sections of [[], [{ ...original, text: 'custom' }], [{ ...original, retire: true }],
    [original, { name: 'full', complete: true }], [original, original]]) {
    const base = { sections }
    assert.equal(await a.get(base), base)
  }
  a.event('turn/end', { turn: 2 })
  a.event('tool/result', { message: { isError: true } })
  assert.match((await a.get()).sections[1].text, /^native guidance\nIf this is a blocking failure/)
  a.event('turn/end')
  assert.equal(await a.get(), assembly)
  const c = h.open()
  c.claim()
  c.close()
  assert.equal(await c.get(), assembly)
})

test('原生模式、失配轮次、远程参与者和任务调度不注入，切换不复用过期状态', async () => {
  const h = host()
  for (const source of [{ kind: 'job', rpcId: 'x' }, { kind: 'user', rpcId: '' },
    { kind: 'user', rpcId: 'x', principal: { kind: 'guest' } }]) {
    const s = h.open()
    s.claim(source)
    s.event('tool/result', { message: { isError: true } })
    assert.equal(await s.get(), assembly)
  }
  const mixed = h.open()
  mixed.claim()
  mixed.claim({ kind: 'user', rpcId: 'r', principal: { kind: 'guest' } })
  mixed.event('tool/result', { message: { isError: true } })
  assert.equal(await mixed.get(), assembly)
  const s = h.open()
  s.claim(undefined, 2)
  assert.equal(await s.get(), assembly)
  s.claim()
  s.event('assistant/message', { message: { content: [] } })
  s.event('tool/result', { message: { isError: true } })
  assert.match((await s.get()).sections[1].text, /blocking failure/)
  h.mode('native')
  assert.equal(await s.get(), assembly)
  const b = h.open()
  b.claim()
  h.mode('adaptive')
  assert.equal(await b.get(), assembly)
})

test('仅相邻、明确继续并正常产出最终文字的任务可收起旧步骤', () => {
  function fixture(word, reason = 'completed', closing = { finalNode: { seq: 4 }, blocks: [{ kind: 'text', text: 'done' }] }, prior = 'aborted') {
    const row = (turn, kind) => ({ turn, start: {}, status: 'closed', end: { data: { reason: { kind } } },
      steps: [{ data: new Map([['assistant-step', closing]]) }],
      data: new Map([['turn-tail', { closing, branchUnavailable: false }]]) })
    const timeline = { turnOrder: [1, 2], turns: new Map([[1, row(1, prior)], [2, row(2, reason)]]) }
    const entries = [{ kind: 'user', data: { source: { kind: 'user', rpcId: 'fixture' }, content: [{ type: 'text', text: word }] } }]
    return { timeline, locations: { getTurn: () => Object.keys(entries) }, nodes: { get: k => entries[k] }, entries }
  }
  for (const word of ['继续', '继续。', 'Continue', '重试']) assert.deepEqual(recoveredTurns(fixture(word)), [1])
  for (const f of [fixture('继续做另一件事'), fixture('继续', 'error'), fixture('继续', 'completed', null),
    fixture('继续', 'completed', {}, 'completed')]) assert.deepEqual(recoveredTurns(f), [])
  // rc.2 允许在之前的正文处分叉，最后一步仍然可能只有工具或无输出。
  const toolsOnly = fixture('继续')
  toolsOnly.timeline.turns.get(2).steps.push({ data: new Map([['assistant-step', { finalNode: { seq: 5 }, blocks: [] }]]) })
  assert.deepEqual(recoveredTurns(toolsOnly), [])
  const preface = fixture('继续')
  preface.timeline.turns.get(2).data.get('turn-tail').closing.blocks.push({ kind: 'tool-call' })
  assert.deepEqual(recoveredTurns(preface), [])
  const earlier = fixture('继续')
  earlier.timeline.turns.get(2).data.get('turn-tail').branchUnavailable = true
  assert.deepEqual(recoveredTurns(earlier), [])
  for (const source of [undefined, { kind: 'user' }, { kind: 'user', rpcId: 'r', principal: { kind: 'guest' } }]) {
    const remote = fixture('继续')
    remote.entries[0].data.source = source
    assert.deepEqual(recoveredTurns(remote), [])
  }
  const job = fixture('继续')
  job.locations.getTurn = id => id === 1 ? [] : ['0']
  assert.deepEqual(recoveredTurns(job), [])
  const empty = fixture('继续')
  empty.entries[0].data.content = []
  assert.deepEqual(recoveredTurns(empty), [])
  const retry = fixture('继续')
  retry.entries[0] = { kind: 'turn-trigger', data: { source: { kind: 'retry', rpcId: 'r' }, content: [] } }
  assert.deepEqual(recoveredTurns(retry), [1])
  const f = fixture('继续')
  f.entries.push({ kind: 'steering' })
  assert.deepEqual(recoveredTurns(f), [])
})

test('官方时间线接管规划时保留全部原生段，避免第二套进度催促', async () => {
  const a = host().open()
  a.claim()
  a.event('tool/result', { message: { isError: true } })
  const combined = { sections: [...assembly.sections, { name: 'timeline:planning', text: 'plan' }] }
  assert.equal(await a.get(combined), combined)
  assert.notEqual(await a.get(assembly), assembly)
})
