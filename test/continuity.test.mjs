import test from 'node:test'
import assert from 'node:assert/strict'
import { receiptState } from '../desktop-client.mjs'

const source = { kind: 'user', rpcId: 'local' }
function state(nodes, end) {
  const turns = new Map([[2, { start: { time: 0 }, end }]])
  const events = new Map([{ kind: 'turn-trigger', data: { source } }, ...nodes].entries())
  return { nodes: events, timeline: { turns, turnOrder: [1, 2] },
    locations: { getTurn: turn => turn === 2 ? [...events.keys()] : [] } }
}
const steer = { kind: 'steering', data: { source, messageId: 'a', time: 2000 } }

test('工具等待、准备、正文断流与恢复期间保留回执，不创建新的计时状态', () => {
  for (const node of [
    { kind: 'tool-call', data: { root: { phase: 'preparing', arguments: 'PRIVATE' } } },
    { kind: 'tool-call', data: { root: { phase: 'start' } } },
    { kind: 'tool-call', data: { root: { kind: 'tool-result' } } },
    ...['running', 'settled', 'interrupted'].map(status => ({ kind: 'assistant-step', data: {
      status, blocks: [{ kind: 'text', text: 'PRIVATE' }] } })),
  ]) {
    assert.deepEqual(receiptState(state([steer, node]), {}, 2300),
      { keys: new Set(['1']), expires: 10000, steeredIds: [], nextRows: 0, queueRows: 0 })
    assert.equal(receiptState(state([node]), {}, 30000).expires, undefined)
  }
})

test('未知时间、未来时间及结束的轮次不产生过期回执', () => {
  for (const time of [NaN, undefined, 6000]) {
    const chat = state([{ ...steer, data: { ...steer.data, time } }])
    assert.equal(receiptState(chat, {}, 5000).keys.size, 0)
  }
  for (const kind of ['completed', 'aborted', 'interrupted', 'error']) {
    assert.equal(receiptState(state([steer], { kind }), {}, 5000), undefined)
  }
})
