import test from 'node:test'
import assert from 'node:assert/strict'
import { planEntries, TimelinePlan } from '../timeline.mjs'

test('仅传标准计划字段，未知状态、标题缺失或过大的快照不部分发送', () => {
  const tasks = ['active', 'done', 'paused', 'blocked', 'pending', 'retired'].map((status, i) => ({
    title: '工作' + i, priority: ['P0', 'P1', 'P2', 'P3', null, null][i], status, history: 'PRIVATE',
  }))
  const entries = planEntries(tasks)
  assert.deepEqual(entries.map(t => t.status), ['in_progress', 'completed', 'pending', 'pending', 'pending'])
  assert.deepEqual(entries.map(t => t.priority), ['high', 'high', 'medium', 'low', 'medium'])
  assert.ok(!JSON.stringify(entries).includes('PRIVATE'))
  for (const invalid of [null, { title: 'x', status: 'closed' }, { ...tasks[0], title: '' }]) {
    assert.equal(planEntries([...tasks, invalid]), undefined)
  }
  assert.equal(planEntries(Array(513).fill(tasks[0])), undefined)
})

test('两个会话不串计划，异步反序完成时较早的快照不回退最新状态', () => {
  const a = new TimelinePlan('a', 1)
  const b = new TimelinePlan('b', 1)
  const change = (callId, status, turn = 1) => {
    for (const stream of [a, b]) {
      stream.event({ type: 'tool/call', data: { turn, name: 'timeline_tasks', callId } })
      stream.event({ type: 'plugin:timeline/tree', data: { version: 1, sessionId: 'a', callId,
        tree: { tasks: [{ title: '第一项', status }] } } })
      stream.event({ type: 'tool/result', data: { turn, message: { toolCallId: callId, isError: false } } })
    }
    return { toolCallId: callId, status: 'completed' }
  }
  const one = change('1', 'active')
  const two = change('2', 'done')
  change('1', 'active') // 同一调用重放不能倒退快照
  assert.equal(a.finish(two).params.update.entries[0].status, 'completed')
  assert.equal(a.finish(one), undefined)
  assert.equal(b.finish(two), undefined)
  assert.equal(a.finish(change('3', 'active', 2)), undefined)
  assert.deepEqual(a.finish(change('4', 'retired')).params.update.entries, [])
})

test('轮次结束后只排空已成功的快照，不接受迟到事件', () => {
  const p = new TimelinePlan('s', 1)
  const record = callId => {
    p.event({ type: 'tool/call', data: { turn: 1, name: 'timeline_tree', callId } })
    p.event({ type: 'plugin:timeline/tree', data: { version: 1, sessionId: 's', callId,
      tree: { tasks: [{ title: callId, status: 'active' }] } } })
    p.event({ type: 'tool/result', data: { turn: 1, message: { toolCallId: callId, isError: false } } })
    return { toolCallId: callId, status: 'completed' }
  }
  const first = record('first')
  p.event({ type: 'turn/end', data: { turn: 1 } })
  assert.equal(p.finish(record('late')), undefined)
  assert.equal(p.finish(first).params.update.entries[0].content, 'first')
})

test('子任务继承父级优先级，显式设置优先，循环引用不死锁', () => {
  const task = (id, parent, priority) => ({ title: id, id, parent, priority, status: 'active' })
  const items = [task('child', 'parent', null), task('parent', null, 'P0'), task('own', 'child', 'P3')]
  assert.deepEqual(planEntries(items).map(e => e.priority), ['high', 'high', 'low'])
  assert.equal(planEntries([task('a', 'b'), task('b', 'a')]), undefined)
})

test('选回已公开的任务树恢复本轮快照，未知树清空，不回读历史', () => {
  const p = new TimelinePlan('s', 1)
  const change = (callId, id, select = false) => {
    p.event({ type: 'tool/call', data: { turn: 1, name: 'timeline_tree', callId } })
    const data = { version: 1, sessionId: 's', callId, treeId: id, tree: { id, tasks: [{ title: id, status: 'active' }] } }
    p.event({ type: select ? 'plugin:timeline/select' : 'plugin:timeline/tree', data })
    p.event({ type: 'tool/result', data: { turn: 1, message: { toolCallId: callId, isError: false } } })
    return p.finish({ toolCallId: callId, status: 'completed' })?.params.update.entries.map(e => e.content)
  }
  assert.deepEqual(change('1', 'a'), ['a'])
  assert.deepEqual(change('2', 'b'), ['b'])
  assert.deepEqual(change('3', 'a', true), ['a'])
  assert.deepEqual(change('4', 'old', true), [])
  assert.deepEqual(change('5', 'old', true), []) // 是否重复发送，由连接按会话判定
})

test('跨树反序完成时分树记住最新成功状态，选择以完成时为准', () => {
  const p = new TimelinePlan('s', 1)
  const result = (callId, treeId, title) => {
    p.event({ type: 'tool/call', data: { turn: 1, name: 'timeline_tree', callId } })
    p.event({ type: title ? 'plugin:timeline/tree' : 'plugin:timeline/select', data: {
      version: 1, sessionId: 's', callId, treeId, tree: { id: treeId, tasks: [{ title, status: 'active' }] },
    } })
    p.event({ type: 'tool/result', data: { turn: 1, message: { toolCallId: callId, isError: false } } })
    return () => p.finish({ toolCallId: callId, status: 'completed' })?.params.update.entries[0]?.content
  }
  assert.equal(result('1', 'A', 'v1')(), 'v1')
  const late = result('2', 'A', 'v2')
  assert.equal(result('3', 'B', 'other')(), 'other')
  const select = result('4', 'A')
  assert.equal(late(), undefined)
  assert.equal(select(), 'v2')
})
