import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { applyBridge } from '../bridge.mjs'

class Assembler {
  push(chunk) { this.text = (this.text ?? '') + chunk.text }
  blocks() { return [{ type: 'text', text: this.text }] }
}

async function bridge(guidance) {
  const agent = { id: 'a', session: { id: 's', header: { id: 's' } } }
  const events = new Map(), sent = [], warnings = []
  let api, input, output, disposeCount = 0, rejectWrite = false
  const source = new TransformStream()
  const sink = new WritableStream({ write(p) {
    if (rejectWrite) throw Error('broken pipe')
    sent.push(p)
  } })
  const ctx = {
    agents: { get: () => agent, async create() { return { agent, dispose: () => { disposeCount++ } } } },
    on: (key, fn) => events.set(key, fn), logger: { warn: msg => warnings.push(msg) },
  }
  const acp = {
    apply(facade, { stream }) {
      api = facade
      input = stream.readable.getReader()
      output = stream.writable.getWriter()
    },
  }
  applyBridge(ctx, { stream: { readable: source.readable, writable: sink } }, { acp, BlockAssembler: Assembler }, guidance)
  const fromClient = source.writable.getWriter()
  const handle = await api.agents.create({})
  let seq = 0, revision = 0
  const event = (type, data, session = agent.session) => events.get('session/event')(session, {
    type, data: { turn: 1, step: 1, ...data }, seq: ++seq,
  })
  const start = () => { event('turn/start'); event('step/start') }
  const frame = (frame, from = agent) => events.get('agent/assistant-stream')({
    agent: from, frame: { revision: ++revision, attemptId: 'a', ...frame },
  })
  const emit = (text, from) => {
    frame({ type: 'start', turn: 1, step: 1 }, from)
    frame({ type: 'chunk', index: 0, chunk: { type: 'text-delta', index: 0, text } }, from)
  }
  async function activate() {
    const packet = { jsonrpc: '2.0', method: 'session/new', id: 1 }
    await fromClient.write(packet)
    assert.deepEqual((await input.read()).value, packet)
    await output.write({ jsonrpc: '2.0', id: 1, result: { sessionId: 's' } })
    sent.length = 0
  }
  async function prompt(id) {
    const request = { jsonrpc: '2.0', method: 'session/prompt', id, params: { sessionId: 's' } }
    await fromClient.write(request)
    assert.deepEqual((await input.read()).value, request)
  }
  return { handle, sent, event, start, emit, activate, input, output, agent, warnings, prompt,
    verify: () => api.agents.get(agent.id),
    claim: (message, turn) => events.get('agent/inbox/claimed')({ agent, message, turn }),
    disposed: () => disposeCount, fail: () => { rejectWrite = true } }
}

test('只有官方准入后同步排入的消息 ID 能激活汇报，提前排队和准入中的后台消息均跳过', async () => {
  const f = await bridge({ options: { mode: 'adaptive' }, upstream: {
    apply({ systemPrompt }) { systemPrompt.section({ order: 100, text: 'official' }) },
  } })
  let active = false
  f.agent.ctx = { systemPrompt: { section() { active = true; return () => { active = false } } } }
  const user = id => ({ id, source: { kind: 'user' } })
  const add = id => f.event('agent/inbox/spliced', { target: 'next-turn', inserted: [user(id)] })
  await f.activate()
  add('old')
  await f.prompt(2)
  f.verify()
  await Promise.resolve()
  add('scheduled')
  f.start()
  f.claim(user('old'), 1)
  f.claim(user('scheduled'), 1)
  assert.equal(active, false)
  f.event('turn/end')
  f.verify()
  add('interactive')
  f.event('turn/start', { turn: 2 })
  f.claim(user('old'), 2)
  assert.equal(active, false)
  f.claim(user('interactive'), 2)
  assert.equal(active, true)
  f.event('turn/end', { turn: 2 })
  f.event('turn/start', { turn: 3 })
  f.claim(user('interactive'), 3)
  assert.equal(active, false)
  await f.handle.dispose()
})

test('未激活、同 ID 冒名实例、释放后的迟到帧不可向会话注入', async () => {
  const f = await bridge()
  f.start()
  f.emit('too early')
  await f.activate()
  f.event('turn/start', {}, { ...f.agent.session })
  f.event('step/start', {}, { ...f.agent.session })
  f.emit('wrong session')
  await wait(0)
  assert.deepEqual(f.sent, [])
  f.start()
  f.emit('wrong agent', { ...f.agent })
  await wait(10)
  assert.deepEqual(f.sent, [])
  f.emit('owned')
  await wait(10)
  assert.equal(f.sent[0].params.update.content.text, 'owned')
  await f.handle.dispose()
  await wait(10)
  const before = f.sent.length
  f.start()
  f.emit('late')
  await wait(10)
  assert.equal(f.sent.length, before)
  assert.equal(f.disposed(), 1)
})

test('实际 WritableStream 进入永久拒写时关闭读取，不能伪造恢复', async () => {
  const f = await bridge()
  await f.activate()
  f.start()
  f.fail()
  const stopped = assert.rejects(f.input.read(), /broken pipe/)
  f.emit('draft')
  await stopped
  await wait(5)
  assert.equal(f.sent.length, 0)
  assert.ok(f.warnings.length)
  await f.handle.dispose()
})

test('前一工具尚未写出时下一步降级，权限请求保持不变', async () => {
  const f = await bridge()
  await f.activate()
  f.event('tool/result')
  f.start()
  f.emit('must wait')
  const permission = { jsonrpc: '2.0', id: 0, method: 'session/request_permission',
    params: { sessionId: 's', options: [{ kind: 'allow_once' }, { kind: 'reject_once' }] } }
  await f.output.write(permission)
  assert.deepEqual(f.sent, [permission])
  await f.handle.dispose()
})

test('并发 prompt 拒绝与反向同号 RPC 均不能清除正在等待转换的前缀', async () => {
  const f = await bridge()
  await f.activate()
  await f.prompt(2)
  f.start()
  f.emit('X')
  await wait(5)
  f.event('assistant/message', { message: { id: 'durable', content: [{ type: 'text', text: 'XY' }] } })
  f.event('turn/end')
  await f.prompt(3)
  await f.output.write({ jsonrpc: '2.0', id: 3, error: { code: -32602, message: 'already in flight' } })
  await f.output.write({ jsonrpc: '2.0', method: 'session/request_permission', id: 2, params: { sessionId: 's' } })
  const update = { messageId: 'durable', sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'XY' } }
  await f.output.write({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's', update } })
  await f.output.write({ jsonrpc: '2.0', id: 2, result: { stopReason: 'end_turn' } })
  assert.deepEqual(f.sent.filter(p => p.params?.update).map(p => p.params.update.content.text), ['X', 'Y'])
  await f.handle.dispose()
})

test('准入阶段取消不能误清后台轮次尚在转换的图文', async () => {
  const f = await bridge()
  await f.activate()
  f.start()
  f.emit('X')
  await wait(5)
  const content = [{ type: 'text', text: 'XY' }, { type: 'image' }]
  f.event('assistant/message', { message: { id: 'background', content } })
  f.event('turn/end')
  await f.prompt(2)
  await f.output.write({ jsonrpc: '2.0', id: 2, result: { stopReason: 'cancelled' } })
  for (const block of content) {
    const update = { messageId: 'background', sessionUpdate: 'agent_message_chunk', content: block }
    await f.output.write({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's', update } })
  }
  const parts = f.sent.map(p => p.params?.update).filter(Boolean)
  assert.deepEqual(parts.map(u => u.content.text ?? u.content.type), ['X', 'Y', 'image'])
  assert.equal(new Set(parts.map(u => u.messageId)).size, 1)
  await f.handle.dispose()
})

test('前台时间线只在相同工具的完成通知后发标准计划，拒绝错会话及私人字段', async () => {
  const f = await bridge({ options: { mode: 'adaptive' }, upstream: {
    apply({ systemPrompt }) { systemPrompt.section({ order: 100, text: 'official' }) },
  } })
  f.agent.ctx = { systemPrompt: { section: () => () => {} } }
  const user = { id: 'msg', source: { kind: 'user' } }
  await f.activate()
  await f.prompt(2)
  f.verify()
  f.verify()
  f.event('agent/inbox/spliced', { target: 'next-turn', inserted: [user] })
  f.start()
  f.claim(user, 1)
  const run = async (callId, sessionId, status, name = 'timeline_tasks') => {
    f.event('tool/call', { callId, name })
    const update = fields => f.output.write({ jsonrpc: '2.0', method: 'session/update',
      params: { sessionId: 's', update: { toolCallId: callId, ...fields } } })
    await update({ sessionUpdate: 'tool_call', title: 'task', status: 'in_progress' })
    f.event('plugin:timeline/tree', { version: 1, sessionId, callId, tree: { tasks: [
      { id: 't1', title: '公开任务', note: 'PRIVATE', details: 'PRIVATE', priority: 'P1', status: 'active' },
    ] } })
    f.event('tool/result', { message: { toolCallId: callId, isError: status !== 'completed' } })
    await update({ sessionUpdate: 'tool_call_update', status })
  }
  await run('one', 'wrong', 'completed')
  await run('two', 's', 'failed')
  await run('three', 's', 'completed', 'read')
  await run('four', 's', 'completed')
  await run('five', 's', 'completed')
  const updates = f.sent.map(p => p.params.update)
  const plans = updates.filter(u => u.sessionUpdate === 'plan')
  assert.deepEqual(plans, [{ sessionUpdate: 'plan', entries: [
    { content: '公开任务', priority: 'high', status: 'in_progress' },
  ] }])
  assert.equal(updates[updates.indexOf(plans[0]) - 1].toolCallId, 'four')
  await f.handle.dispose()
})
