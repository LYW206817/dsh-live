import test from 'node:test'
import assert from 'node:assert/strict'
import { TurnProgress, progressOptions } from '../progress.mjs'
import * as bridge from '../bridge.mjs'

test('21:48 首批工具超过 30 秒，官方段始终保留，提示落空不重置计时', () => {
  let ms = 0
  const p = new TurnProgress(progressOptions({ mode: 'adaptive' }), () => ms)
  const read = () => p.text('ORIGINAL')
  assert.equal(read(), 'ORIGINAL')
  function step(at, text = '') {
    ms = at
    p.event({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text }] } } })
    p.event({ type: 'tool/result', data: { message: {} } })
  }
  step(9170)
  ms = 35580
  assert.match(read(), /^ORIGINAL\n.*checkpoint/)
  step(41260)
  ms = 47370
  assert.match(read(), /^ORIGINAL\n.*checkpoint/)
  step(54150, '阶段结论')
  assert.equal(read(), 'ORIGINAL')
})

test('ACP 仅更新仍在执行的原有工具并恢复标题，不创建正文或重放输入', async () => {
  const sent = []
  let fire
  const wait = new bridge.ToolWait('s', { enqueue: async f => f(), write: async p => sent.push(p) },
    'zh', f => { fire = f })
  const start = { sessionUpdate: 'tool_call', toolCallId: 't', title: 'read', status: 'in_progress', rawInput: 'PRIVATE' }
  wait.start(start)
  await fire()
  assert.equal(sent.length, 1)
  assert.equal(sent[0].params.update.sessionUpdate, 'tool_call_update')
  assert.equal(sent[0].params.update.toolCallId, 't')
  assert.doesNotMatch(JSON.stringify(sent), /PRIVATE/)
  const end = { sessionUpdate: 'tool_call_update', toolCallId: 't', status: 'failed', content: [] }
  assert.deepEqual(wait.finish(end), { ...end, title: 'read' })
  await fire()
  assert.equal(sent.length, 1)
})
test('ACP 在途提醒遇到审批或取消就失效，不向下次同名工具泄漏', async () => {
  const sent = []
  let fire, deliver
  const wait = new bridge.ToolWait('s', {
    enqueue: work => { deliver = work; return Promise.resolve() },
    write: async packet => sent.push(packet),
  }, 'en', f => { fire = f })
  const call = { toolCallId: 'a', title: 'probe', status: 'in_progress' }
  wait.start(call)
  await fire()
  wait.permission(3, 'a')
  await deliver()
  assert.equal(sent.length, 0)
  wait.answered(3)
  await fire()
  await deliver()
  assert.equal(sent.length, 1)
  await fire()
  wait.stop()
  await deliver()
  assert.equal(sent.length, 1)
  assert.equal(wait.finish({ toolCallId: 'a', status: 'completed' }).title, 'probe')
  assert.equal(wait.finish({ toolCallId: 'a', status: 'failed' }).title, undefined)
})

test('ACP 审批暂停计时，恢复剩余秒数，第二阶段结束后不再计时', async () => {
  const sent = [], timers = []
  let now = 0
  const wait = new bridge.ToolWait('s', { enqueue: async work => work(), write: async p => sent.push(p) },
    'zh', (fire, delay) => { timers.push({ fire, delay }) }, () => now)
  wait.start({ toolCallId: 'a', title: 't', status: 'in_progress' })
  now = 5000
  wait.permission(1, 'a')
  now = 18000
  wait.answered(1)
  assert.equal(timers.at(-1).delay, 7000)
  await timers[0].fire()
  assert.equal(sent.length, 0)
  now = 25000
  await timers.at(-1).fire()
  now += 10000
  wait.permission(2, 'a')
  now += 50000
  wait.answered(2)
  assert.equal(timers.at(-1).delay, 38000)
  now += 38000
  await timers.at(-1).fire()
  assert.deepEqual(sent.map(p => p.params.update.title), ['t · 等待返回 ≥ 12 秒', 't · 等待返回 ≥ 60 秒'])
  wait.permission(3, 'a')
  wait.answered(3)
  assert.equal(timers.length, 4)
})

test('同类失败在用户已获反馈后不反复提醒，恢复后新故障仍可提示', () => {
  const p = new TurnProgress(progressOptions({ mode: 'adaptive' }), () => 100)
  const tool = isError => p.event({ type: 'tool/result', data: { message: { isError } } })
  const reply = () => p.event({ type: 'assistant/message', data: { message: { content: [{type:'text',text:'已告知'}] } } })
  tool(true)
  assert.match(p.text('ORIGINAL'), /blocking failure/)
  reply()
  tool(true)
  assert.equal(p.text('ORIGINAL'), 'ORIGINAL')
  reply()
  tool(false)
  reply()
  tool(true)
  assert.match(p.text('ORIGINAL'), /blocking failure/)
})

test('D47 慢工具和密集结果提前检查，明确间隔不提前，真实消息后重新计数', () => {
  let now = 0
  function fixture(extra = {}) {
    const p = new TurnProgress(progressOptions({ mode: 'adaptive', ...extra }), () => now)
    return { emit: (type, message = {}) => p.event({ type, data: { message } }), read: () => p.text('BASE') }
  }
  const slow = fixture(), many = fixture(), exact = fixture({ minIntervalMs: 30000 }), quiet = fixture()
  slow.emit('tool/call')
  for (const f of [many, exact]) for (let i = 0; i < 3; i++) f.emit('tool/result')
  now = 19999
  slow.emit('tool/result')
  assert.equal(slow.read(), 'BASE')
  now = 20000
  for (const f of [slow, many]) {
    assert.match(f.read(), /^BASE\nAt this checkpoint/)
    f.emit('assistant/message', { content: [{ type: 'text', text: 'report' }] })
    f.emit('tool/result')
  }
  assert.equal(exact.read(), 'BASE')
  now = 43000
  for (const f of [slow, many, quiet]) assert.equal(f.read(), 'BASE')
  assert.match(exact.read(), /checkpoint/)
})

test('可选诊断只接受固定信号，不输出文本、标识符或参数，重复计时不刷屏', async () => {
  const { createTrace } = await import('../progress.mjs')
  const log = []
  const sink = s => log.push(s)
  createTrace(false, 'ui', sink)?.('waiting')
  assert.equal(log.length, 0)
  const emit = createTrace(true, 'ui', sink)
  for (const key of ['waiting', 'waiting', 'PRIVATE', 'queued', 'included', 'end']) emit(key)
  assert.equal(log.length, 4)
  assert.doesNotMatch(log.join(''), /PRIVATE/)
  assert.match(log[3], /end.*previousMs/)
  for (let i = 0; i < 100; i++) emit(i % 2 ? 'waiting' : 'queued')
  assert.ok(log.length <= 64)
  assert.throws(() => progressOptions({ mode: 'adaptive', diagnostics: 'true' }))
  assert.equal(progressOptions({ mode: 'native', diagnostics: true }), null)
  assert.doesNotThrow(() => createTrace(true, 'host', () => { throw Error('sink') })('ready'))
})

test('关闭潜在阻塞即时提醒时，常规工具失败只记录普通检查点', () => {
  let ms = 0
  const events = []
  const p = new TurnProgress(progressOptions({ mode: 'adaptive', onBlocked: false }),
    () => ms, event => events.push(event))
  p.event({ type: 'tool/result', data: { message: { isError: true } } })
  assert.equal(p.text('original'), 'original')
  ms = 30000
  assert.match(p.text('original'), /A tool failed/)
  assert.equal(events.at(-1), 'checkpoint')
  assert.ok(!events.includes('blocked'))
})
