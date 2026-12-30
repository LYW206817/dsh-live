import test from 'node:test'
import assert from 'node:assert/strict'
import { receiptState } from '../desktop-client.mjs'
import { TurnProgress, progressOptions } from '../progress.mjs'

const source = { kind: 'user', rpcId: 'PRIVATE' }
const item = id => ({ id, source, content: 'PRIVATE' })
const accepted = id => ({ kind: 'steering', data: { source, messageId: id, time: 200 } })
function screen(...events) {
  const nodes = new Map([{ kind: 'user', data: { source } }, ...events].entries())
  return { nodes, locations: { getTurn: () => [...nodes.keys()] },
    timeline: { turnOrder: [1], turns: new Map([[1, { status: 'open', start: { time: 0 } }]]) } }
}

test('连续两次插话以消息身份消重，同文和同毫秒仍各自标注', () => {
  const first = accepted('a'), second = accepted('b')
  const plan = receiptState(screen(first, second, first), { 'next-step': [item('a'), item('b')] }, 500)
  assert.deepEqual([...plan.keys], ['1', '2'])
  assert.equal(plan.nextRows, 0)
  assert.doesNotMatch(JSON.stringify(plan), /PRIVATE/)
  assert.equal(receiptState(screen(), { 'next-step': [item('a'), item('b')] }, 500).nextRows, 2)
})

test('队列混有访客、重复或跨阶段重叠时禁止猜测行归属', () => {
  const chat = screen(accepted('accepted'))
  const guest = { id: 'other', source: { ...source, principal: { kind: 'guest' } } }
  const one = item('one')
  for (const extra of [guest, one, item('accepted'), item(undefined)]) {
    const plan = receiptState(chat, { 'next-step': [one, extra], 'next-turn': [guest, item('b')] }, 250)
    assert.equal(plan.nextRows, 0)
    assert.equal(plan.queueRows, 0)
  }
  assert.equal(receiptState(chat, { 'next-step': [one] }, 250).nextRows, 1)
})

test('同 ID 从下一轮切换到下一步时只认新阶段，撤回后立即退出', () => {
  const one = item('one'), two = item('two')
  const plan = receiptState(screen(), { 'next-turn': [one, two], 'next-step': [one] }, 500)
  assert.equal(plan.queueRows, 0)
  assert.equal(plan.nextRows, 1)
  assert.equal(receiptState(screen(), {}, 500).nextRows, 0)
})

test('P0 通知不是插话，访客或非本机发起的轮次保持原样', () => {
  const notice = { kind: 'steering', data: { source: { kind: 'timeline-priority' }, time: 120 } }
  const inbox = { 'next-step': [item('first'), { id: 'notice', source: notice.data.source }, item('second')] }
  assert.equal(receiptState(screen(), inbox, 200).nextRows, 2)
  const chat = screen(notice, accepted('a'), { ...accepted('b'), visibility: 'hidden' })
  assert.deepEqual([...receiptState(chat, {}, 201).keys], ['2'])
  for (const invalid of [{ kind: 'job' }, { ...source, principal: { kind: 'guest' } }, { kind: 'user' }]) {
    chat.nodes.get(0).data.source = invalid
    assert.equal(receiptState(chat, {}, 301), undefined)
  }
})

test('自适应的常规检查点只提供可选交流机会，保留上游原文与语气', () => {
  let now = 0
  const p = new TurnProgress(progressOptions({ mode: 'adaptive' }), () => now)
  p.event({ type: 'tool/result', data: { message: {} } })
  now = 31000
  assert.match(p.text('ORIGINAL'), /^ORIGINAL\nAt this checkpoint.*optional.*own voice/i)
  assert.doesNotMatch(p.text('ORIGINAL'), /must|sentence|always|only speak|remain silent/i)
})
