import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { sandbox } from './host.mjs'

const lab = sandbox()
const init = { protocolVersion: 1, clientCapabilities: {} }
const isText = p => p?.params?.update?.sessionUpdate === 'agent_message_chunk'
const updates = (packets, id) => packets.filter(p => isText(p) && p.params.sessionId === id).map(p => p.params.update)
const body = list => list.map(u => u.content.text).join('')
const ids = list => new Set(list.map(u => u.messageId))
let resumeId, previousId, originalMixed

async function timing(c, id, mode) {
  const offset = c.packets.length
  const start = performance.now()
  const first = c.wait(isText).then(() => performance.now() - start)
  const [elapsed, result] = await Promise.all([first, c.prompt(id, 'early')])
  const total = performance.now() - start
  const chunks = updates(c.packets.slice(offset), id)
  console.log(mode, 'first ms', Math.round(elapsed), 'total ms', Math.round(total), 'chunks', chunks.length)
  assert.equal(result.stopReason, 'end_turn')
  assert.equal(body(chunks), 'early-ABC')
  assert.equal(ids(chunks).size, 1)
  if (mode === 'patched') {
    assert.equal(chunks[0].content.text, 'early-A')
    assert.ok(total - elapsed > 150)
    previousId = chunks[0].messageId
  } else assert.equal(chunks.length, 1)
}

async function tool(c, id, key) {
  const offset = c.packets.length
  c.decision = key + '-once'
  assert.equal((await c.prompt(id, key)).stopReason, 'end_turn')
  const packets = c.packets.slice(offset).filter(p => p.params?.sessionId === id)
  const order = packets.map(p => p.params.update?.sessionUpdate ?? p.method)
  assert.deepEqual(order, ['agent_message_chunk', 'tool_call', 'session/request_permission',
    'tool_call_update', 'agent_message_chunk'])
  const [, call, permission, result] = packets.map(p => p.params.update ?? p.params)
  assert.equal(call.toolCallId, permission.toolCall.toolCallId)
  assert.equal(call.toolCallId, result.toolCallId)
  assert.equal(call.status, 'in_progress')
  assert.equal(result.status, key === 'allow' ? 'completed' : 'failed')
  assert.deepEqual(permission.options.map(o => o.kind), ['allow_once', 'reject_once'])
  assert.equal(body(updates(packets, id)), 'before-toolafter-tool')
  return [order, call.title, call.rawInput, permission.options, result.status, result.content]
}

async function scenarios(c, id) {
  async function run(key) {
    const start = c.packets.length
    assert.equal((await c.prompt(id, key)).stopReason, 'end_turn')
    return updates(c.packets.slice(start), id)
  }
  const mixed = await run('mixed')
  assert.deepEqual(mixed.map(u => u.content.text ?? u.content.type), ['A', 'image', 'B'])
  assert.deepEqual(mixed.map(u => u.content), originalMixed)
  assert.equal(ids(mixed).size, 1)
  const retry = await run('retry')
  assert.equal(retry[0].content.text, 'discard-me')
  assert.match(retry[1].content.text, /interrupted/)
  assert.equal(body(retry.slice(2)), 'retry-ABC')
  assert.equal(ids(retry).size, 2)
  console.log('mixed image and automatic retry OK')

  const offset = c.packets.length
  const first = c.wait(isText)
  const cancelled = c.prompt(id, 'cancel')
  await first
  c.send({ method: 'session/cancel', params: { sessionId: id } })
  assert.equal((await cancelled).stopReason, 'cancelled')
  await sleep(100)
  assert.equal(body(updates(c.packets.slice(offset), id)), 'cancel-A')
  assert.equal(body(await run('recover')), 'recover-ABC')
  const other = await c.create()
  const at = c.packets.length
  await Promise.all([c.prompt(id, 'alpha'), c.prompt(other, 'beta')])
  const packets = c.packets.slice(at)
  assert.equal(body(updates(packets, id)), 'alpha-ABC')
  assert.equal(body(updates(packets, other)), 'beta-ABC')
  assert.notEqual(updates(packets, id)[0].messageId, updates(packets, other)[0].messageId)
  console.log('cancel, recovery and concurrent sessions OK')

  const long = await run('long')
  const expected = 'start' + '流🐟'.repeat(64 * 1024)
  assert.ok(body(long) === expected, 'long output mismatch')
  assert.equal(ids(long).size, 1)
  console.log('long UTF-8 bytes', Buffer.byteLength(expected), 'chunks', long.length)

  assert.equal(body(await run('schedule')), 'schedule-ABC')
  const begin = c.packets.length
  await c.wait(p => isText(p) && p.params.update.content.text.endsWith('C'))
  const background = updates(c.packets.slice(begin), id)
  assert.equal(body(background), 'background-ABC')
  assert.equal(background[0].content.text, 'background-A')
  console.log('background turn OK')
  await run('schedule-broken')
  const start = c.packets.length
  await c.wait(p => isText(p) && p.params.update.content.text === 'before-failure')
  await sleep(160)
  await c.prompt(id, 'after')
  const continued = updates(c.packets.slice(start), id)
  assert.equal(continued[0].content.text, 'before-failure')
  assert.match(continued[1].content.text, /interrupted/)
  assert.equal(body(continued.slice(2)), 'after-ABC')
  assert.equal((await run('again'))[0].content.text, 'again-A')
  console.log('background conversion failure, separation and recovery OK')
  const damaged = c.packets.length
  await assert.rejects(c.prompt(id, 'broken'), /assistant output delivery failed/)
  const partial = updates(c.packets.slice(damaged), id)
  assert.equal(partial[0].content.text, 'before-failure')
  assert.match(partial[1]?.content.text ?? '', /interrupted/)
  const healthy = await run('healthy')
  assert.equal(healthy[0].content.text, 'healthy-A')
  assert.equal(body(healthy), 'healthy-ABC')
  console.log('conversion failure and next prompt OK')
  await c.rpc('session/close', { sessionId: other })
  await c.rpc('session/close', { sessionId: id })
}

try {
  let official, contracts
  for (const mode of ['official', 'off', 'mismatch', 'patched', 'restart']) {
    const c = lab.connect(mode === 'restart' ? 'patched' : mode)
    try {
      const caps = await c.rpc('initialize', init)
      official ??= caps
      assert.deepEqual(caps, official)
      if (mode === 'restart') {
        await c.rpc('session/resume', { sessionId: resumeId, ...c.workspace })
        assert.equal(updates(c.packets, resumeId).length, 0)
        await c.prompt(resumeId, 'resumed')
        const list = updates(c.packets, resumeId)
        assert.equal(body(list), 'resumed-ABC')
        assert.equal(list[0].content.text, 'resumed-A')
        assert.notEqual(list[0].messageId, previousId)
        console.log('restart and resume without replay OK')
        continue
      }
      const session = await c.create()
      await timing(c, session, mode)
      if (mode === 'off' || mode === 'mismatch') continue
      const tools = [await tool(c, session, 'allow'), await tool(c, session, 'reject')]
      if (mode === 'official') {
        contracts = tools
        const offset = c.packets.length
        await c.prompt(session, 'mixed')
        originalMixed = updates(c.packets.slice(offset), session).map(u => u.content)
      } else {
        assert.deepEqual(tools, contracts)
        console.log('tool approval and denial match official ACP')
        resumeId = session
        await scenarios(c, session)
      }
    } finally { await c.close() }
  }
} finally { lab.cleanup() }
