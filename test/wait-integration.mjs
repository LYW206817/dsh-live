import assert from 'node:assert/strict'
import { sandbox } from './host.mjs'

const lab = sandbox()
const c = lab.connect('patched', 'adaptive')
const update = p => p.params?.update
try {
  await c.rpc('initialize', { protocolVersion: 1, clientCapabilities: {} })
  const id = await c.create()
  const start = c.wait(p => update(p)?.sessionUpdate === 'tool_call')
  const run = c.prompt(id, 'slow')
  const first = update(await start)
  assert.equal(first.title, 'offline_wait')
  // 第二个请求保持官方拒绝语义，不能假装用户插话已排队。
  await assert.rejects(c.prompt(id, 'follow'), /already in flight/)
  assert.equal((await run).stopReason, 'end_turn')
  const events = c.packets.map(update).filter(Boolean)
  const changes = events.filter(u => u.sessionUpdate === 'tool_call_update')
  assert.equal(changes.length, 2)
  assert.equal(changes[0].toolCallId, first.toolCallId)
  assert.match(changes[0].title, /12/)
  assert.ok(!changes[0].status && !changes[0].content && !changes[0].rawInput)
  assert.equal(changes[1].status, 'completed')
  assert.equal(changes[1].title, first.title)
  assert.equal(events.filter(u => u.sessionUpdate === 'agent_message_chunk').map(u => u.content.text).join(''), 'slow-done')
  console.log('ACP slow: same card, title restored, no synthetic text, concurrent prompt rejected OK')
} finally {
  await c.close()
  lab.cleanup()
}
