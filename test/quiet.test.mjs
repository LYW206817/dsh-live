import assert from 'node:assert/strict'
import test from 'node:test'
import { browserSource } from './desktop-source.mjs'
import { receiptState } from '../desktop-client.mjs'

test('打包后无秒表、工具计数、底部活动条或秒级轮询', () => {
  assert.doesNotMatch(browserSource, /data-dsh-activity|setInterval|距上次|工具等待|正在等命令|个工具结果/)
  assert.ok(browserSource.includes('data-dsh-receipt'))
})

test('纳入回执随消息独立过期，不靠正文，也不因切换再出现', () => {
  const source = { kind: 'user', rpcId: 'owner' }
  const steering = (messageId, time) => ({ kind: 'steering', data: { messageId, time, source } })
  const nodes = new Map([['u', { kind: 'user', data: { source } }], ['first', steering('a', 1000)], ['second', steering('b', 3100)]])
  const chat = { nodes, locations: { getTurn: () => [...nodes.keys()] }, timeline: {
    turnOrder: [1], turns: new Map([[1, { start: { time: 5 }, status: 'open' }]]) } }
  assert.deepEqual([...receiptState(chat, {}, 5000).keys], ['first', 'second'])
  assert.deepEqual([...receiptState(chat, {}, 9000).keys], ['second'])
  assert.equal(receiptState(chat, {}, 9200).expires, 11100)
  assert.equal(receiptState(chat, {}, 11100).keys.size, 0)
})
