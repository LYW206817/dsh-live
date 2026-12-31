import test from 'node:test'
import assert from 'node:assert/strict'
import * as ui from '../desktop-client.mjs'

const source = { kind: 'user', rpcId: 'local' }
const step = root => ({ kind: 'tool-call', data: { root } })
const busy = name => step({ name, phase: 'start', time: 300, arguments: 'SECRET' })
const pending = { 'next-step': [{ source, id: 'a' }, { source, id: 'b' }] }
function sample(extra, inbox = {}, options = {}) {
  const nodes = new Map([{ kind: 'user', data: { source } }, ...extra].entries())
  const chat = { nodes, locations: { getTurn: () => [...nodes.keys()] },
    timeline: { turnOrder: [1], turns: new Map([[1, { start: { time: 1 }, status: 'open' }]]) } }
  const now = options.now ?? 1000
  const plan = ui.receiptState(chat, inbox, now)
  return ui.waitState(chat, plan, options.previous, now, options.zh ?? true, options.pending)
}

test('插话立即按真实阶段反馈，普通排队不冒充插话，不复制命令参数或私有工具名', () => {
  const r = sample([busy('pwsh')], pending)
  assert.equal(r.receipt, '已收到插话 · 等待命令结束')
  assert.equal(r.hint, undefined)
  assert.equal(sample([], pending).receipt, '已收到插话 · 等待本步结束')
  assert.equal(sample([busy('apply_patch')], pending).receipt, '已收到插话 · 等待文件编辑完成')
  assert.equal(sample([busy('pwsh'), busy('read')], pending).receipt, '已收到插话 · 等待工具返回')
  assert.equal(sample([], { 'next-turn': pending['next-step'] }).receipt, undefined)
  assert.doesNotMatch(JSON.stringify(sample([busy('PRIVATE')], pending)), /PRIVATE|SECRET/)
})

test('按阶段只设一个截止点，长等待在原生运行行展示，插话与交互优先', () => {
  const slow = [busy('pwsh')]
  const first = sample(slow)
  assert.equal(first.hint, undefined)
  assert.equal(first.due, 11000)
  const next = { previous: first, now: 11000 }
  assert.equal(sample(slow, {}, next).hint, '命令执行中')
  assert.equal(sample(slow, pending, next).hint, undefined)
  const approval = sample(slow, pending, { ...next, pending: true })
  assert.equal(approval.hint, undefined)
  assert.equal(approval.receipt, '已收到插话 · 等待你处理')
  assert.equal(sample(slow, {}, { ...next, zh: false }).hint, 'Running command')
  assert.equal(sample([step({ kind: 'tool-result' })], {}, next).hint, undefined)
  assert.equal(sample([{ kind: 'steering', data: { source: { kind: 'guest' } } }]), undefined)
})

test('无正文、准备调用和中途停顿按投影变化重置，恢复输出立即清除', () => {
  const quiet = sample([])
  assert.equal(sample([], {}, { previous: quiet, now: 13000 }).hint, '等待后续进展')
  const prep = [step({ name: 'write', phase: 'preparing' })]
  assert.equal(sample(prep, {}, { previous: sample(prep), now: 9000 }).hint, '准备写入文件')
  const body = text => [{ kind: 'assistant-step', data: { step: 1, status: 'running',
    blocks: [{ kind: 'reasoning', text: 'SECRET' }, { kind: 'text', text }] } }]
  const start = sample(body('PRIVATE'))
  assert.doesNotMatch(JSON.stringify(start), /PRIVATE|SECRET/)
  const pause = sample(body('PRIVATE'), {}, { previous: start, now: 13900 })
  assert.equal(pause.hint, '等待后续输出')
  assert.equal(sample(body('PRIVATE!'), {}, { previous: pause, now: 14000 }).hint, undefined)
  assert.equal(sample([], {}, { previous: { ...quiet, turn: 2 }, now: 20000 }).hint, undefined)
})

test('混合阶段的工具与顺序无关，隐藏、中断记录不宣称模型运行', () => {
  const a = busy('pwsh'), b = step({ phase: 'preparing', name: 'read' })
  const later = nodes => sample(nodes, {}, { previous: sample(nodes), now: 14000 })
  assert.equal(later([a, b]).hint, '等待工具返回')
  assert.deepEqual(sample([a, b], pending), sample([b, a], pending))
  for (const node of [{ ...a, visibility: 'hidden' }, { kind: 'assistant-step', data: { status: 'interrupted' } }]) {
    assert.equal(later([node]).hint, '等待后续进展')
  }
  assert.equal(later([{ kind: 'assistant-step', data: { status: 'running' } }]).hint, '等待模型响应')
})

test('断连及重连中退出消息行提示，状态恢复后再允许挂载', () => {
  for (const state of ['connecting', 'disconnected']) assert.equal(ui.isPaused(state), true)
  assert.equal(ui.isPaused('connected'), false)
})

test('多次短工具和步骤切换仍有长时间无正文反馈，公开正文出现即退出', () => {
  let previous = sample([], {}, { now: 1000 })
  for (let i = 1; i <= 5; i++) {
    const nodes = Array.from({ length: i }, () => step({ kind: 'tool-result' }))
    previous = sample([...nodes, busy('pwsh')], {}, { now: 1000 + i * 4000, previous })
  }
  assert.equal(previous.hint, '仍在处理，尚无正文')
  const resumed = sample([{ kind: 'assistant-step', data: { status: 'running',
    blocks: [{ kind: 'text', text: 'public' }] } }], {}, { now: 22000, previous })
  assert.equal(resumed.hint, undefined)
})
