import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { LiveSession, OutputQueue, LIMIT } from './live-text.mjs'

// 单测只模拟 DSH 的公开文本块，真实组装器由集成测试覆盖。
class Assembler {
  text = ''
  push(chunk) {
    if (chunk.type === 'text-delta') this.text += chunk.text
    if (chunk.type === 'block-end') this.text = chunk.block.text
  }
  blocks() { return [text(this.text)] }
}

const text = text => ({ type: 'text', text })
const image = { type: 'image', data: 'fixture' }
const delta = (text, index = 0) => ({ type: 'text-delta', index, text })
const end = (block, index = 0) => ({ type: 'block-end', index, block })
const tick = () => wait(0)

function fixture(write = async () => {}) {
  const sent = [], warnings = []
  const queue = new OutputQueue(async packet => {
    await write(packet)
    sent.push(packet.params.update)
  }, msg => warnings.push(msg))
  const live = new LiveSession('s', queue, Assembler)
  let revision = 0, index, attemptId, seq = 0
  const event = (type, data = {}) => live.event({ type, seq: ++seq, data: { turn: 1, step: 1, ...data } })
  function start(id = 'a') {
    index = 0
    attemptId = id
    live.frame({ type: 'start', attemptId, revision: ++revision, turn: 1, step: 1 })
  }
  function chunk(chunk, overrides = {}) {
    const frame = { type: 'chunk', attemptId, index: index++, revision: ++revision, chunk, ...overrides }
    live.frame(frame)
    return frame
  }
  async function commit(...content) {
    const id = 'durable-' + seq
    event('assistant/message', { message: { id, content } })
    for (const block of content) {
      if (block.type === 'text' && !block.text) continue
      const update = { sessionUpdate: 'agent_message_chunk', messageId: id, content: block }
      await queue.official({ method: 'session/update', params: { sessionId: 's', update } }, live)
    }
    await queue.idle()
  }
  event('turn/start')
  event('step/start')
  start()
  return { start, chunk, commit, live, queue, event, sent, warnings,
    parts: () => sent.map(u => u.content.text ?? u.content.type) }
}

test('首增量写失败，提交时完整恢复 ABC', async () => {
  let attempts = 0
  const f = fixture(() => { if (++attempts === 1) throw Error('write failed') })
  f.chunk(delta('AB'))
  await tick()
  f.chunk(delta('C'))
  await f.commit(text('ABC'))
  assert.deepEqual(f.parts(), ['ABC'])
  assert.equal(f.warnings.length, 1)
})
test('首块扣减保留 A → 图片 → B，提交分块沿用同一 ID', async () => {
  const f = fixture()
  f.chunk(delta('A'))
  await tick()
  f.chunk(end(text('A')))
  f.chunk(end(image, 1))
  f.chunk(delta('B', 2))
  await wait(30)
  assert.deepEqual(f.parts(), ['A'])
  await f.commit(text('A'), image, text('B'))
  assert.deepEqual(f.parts(), ['A', 'image', 'B'])
  assert.equal(new Set(f.sent.map(u => u.messageId)).size, 1)
})
test('重试隔离旧帧且标示已写出的废弃前缀', async () => {
  const f = fixture()
  const stale = f.chunk(delta('X'))
  await tick()
  f.event('assistant/attempt')
  f.start('b')
  f.live.frame(stale)
  f.chunk(delta('Y'))
  await tick()
  await f.commit(text('YZ'))
  const [x, notice, y, z] = f.sent
  assert.match(notice.content.text, /interrupted/)
  assert.equal(x.messageId, notice.messageId)
  assert.notEqual(x.messageId, y.messageId)
  assert.equal(y.messageId, z.messageId)
  assert.equal(y.content.text + z.content.text, 'YZ')
})
test('提交等待在途写入，不重复首包', async () => {
  const gate = Promise.withResolvers()
  const f = fixture(() => gate.promise)
  f.chunk(delta('A'))
  await tick()
  const done = f.commit(text('AB'))
  gate.resolve()
  await done
  assert.deepEqual(f.parts(), ['A', 'B'])
})
test('重复、跳号和迟到帧不能跨越正文断点', async () => {
  const f = fixture()
  const first = f.chunk(delta('A'))
  f.live.frame(first)
  await tick()
  f.chunk(delta('C'), { index: 2 })
  await wait(25)
  await f.commit(text('ABC'))
  f.chunk(delta('late'))
  await tick()
  assert.deepEqual(f.parts(), ['A', 'BC'])
})
test('推理和工具参数不外发，图片或工具在前需等待提交', async () => {
  for (const c of [end(image), { type: 'tool-call-delta', index: 0, argumentsDelta: 'private' }]) {
    const f = fixture()
    f.chunk(c)
    f.chunk(delta('B', 1))
    await tick()
    assert.deepEqual(f.parts(), [])
  }
  const f = fixture()
  f.chunk({ type: 'reasoning-delta', index: 0, text: 'secret' })
  f.chunk(delta('secret', 0))
  await tick()
  assert.deepEqual(f.parts(), [])
})
test('正文改写显式断开，权威消息不做跨块截断', async () => {
  const f = fixture()
  f.chunk(delta('AB'))
  await tick()
  await f.commit(text('A'), text('BC'))
  assert.match(f.parts()[1], /interrupted/)
  assert.deepEqual(f.parts().slice(2), ['A', 'BC'])
  assert.notEqual(f.sent[0].messageId, f.sent[2].messageId)
})
test('慢写入时只保留有限预览，最终正文无截断', async () => {
  const gate = Promise.withResolvers()
  const f = fixture(() => gate.promise)
  f.chunk(delta('a'))
  await tick()
  for (let i = 0; i < 2048; i++) f.chunk(delta('b'.repeat(256)))
  gate.resolve()
  await wait(35)
  assert.ok(f.parts().join('').length <= LIMIT)
  const body = 'a' + 'b'.repeat(2048 * 256)
  await f.commit(text(body))
  assert.equal(f.parts().join(''), body)
  assert.ok(f.sent.length <= 3)
})

test('已写前缀之后的第二包拒写，只补未成功的后缀', async () => {
  let writes = 0
  const f = fixture(() => { if (++writes === 2) throw Error('transient') })
  f.chunk(delta('A'))
  await tick()
  f.chunk(delta('B'))
  await wait(35)
  await f.commit(text('ABC'))
  assert.deepEqual(f.parts(), ['A', 'BC'])
  assert.equal(f.warnings.length, 1)
})
test('推理增量不发送，官方提交的 thought 保留原内容', async () => {
  const f = fixture()
  f.chunk({ type: 'reasoning-delta', index: 0, text: 'private' })
  f.chunk(end({ type: 'reasoning', text: 'official' }))
  f.chunk(delta('ok', 1))
  await tick()
  assert.deepEqual(f.parts(), ['ok'])
  f.event('assistant/message', { message: { id: 'm', content: [
    { type: 'reasoning', text: 'official' }, text('ok!'),
  ] } })
  for (const [sessionUpdate, value] of [['agent_thought_chunk', 'official'], ['agent_message_chunk', 'ok!']]) {
    const update = { sessionUpdate, messageId: 'm', content: text(value) }
    await f.queue.official({ method: 'session/update', params: { sessionId: 's', update } }, f.live)
  }
  assert.deepEqual(f.parts(), ['ok', 'official', '!'])
  assert.equal(f.sent[1].sessionUpdate, 'agent_thought_chunk')
  assert.equal(new Set(f.sent.map(u => u.messageId)).size, 1)
})
test('没有持久提交的终止仅标记一次，迟到帧被忽略', async () => {
  const f = fixture()
  f.chunk(delta('draft'))
  await tick()
  const end = { type: 'end', revision: 3, attemptId: 'a', index: 1, outcome: { kind: 'abandoned' } }
  f.live.frame(end)
  f.live.frame(end)
  f.event('turn/end')
  f.chunk(delta('late'), { revision: 5 })
  await f.queue.idle()
  assert.equal(f.sent.length, 2)
  assert.match(f.parts()[1], /interrupted/)
})
test('首次到达就是修订号断点，等持久提交', async () => {
  const f = fixture()
  f.chunk(delta('B'), { revision: 3 })
  await tick()
  assert.equal(f.sent.length, 0)
  await f.commit(text('AB'))
  assert.deepEqual(f.parts(), ['AB'])
})

test('后台图像转换失败时在下一条官方消息之前分隔，随后恢复预览', async () => {
  const f = fixture()
  f.chunk(delta('X'))
  await tick()
  f.event('assistant/message', { message: { id: 'missing', content: [text('X'), image] } })
  f.event('turn/end')
  f.event('turn/start')
  f.event('step/start')
  f.start('next')
  f.chunk(delta('Y'))
  await f.commit(text('YZ'))
  f.event('turn/end')
  f.event('turn/start')
  f.event('step/start')
  f.start('healthy')
  f.chunk(delta('W'))
  await tick()
  assert.match(f.parts()[1], /interrupted/)
  assert.deepEqual(f.parts().slice(2), ['YZ', 'W'])
})
