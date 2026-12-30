import test from 'node:test'
import assert from 'node:assert/strict'
import { progressOptions, Progress } from '../progress.mjs'

const upstream = {
  apply({ systemPrompt }) {
    systemPrompt.section({ name: 'behavior:progress-updates',
      order: systemPrompt.getSectionOrder('BEHAVIOR_PROGRESS_UPDATES'), text: 'OFFICIAL' })
  },
}

function fixture(config = { mode: 'adaptive' }) {
  const session = {}
  let time = 0, section
  const registry = {
    getSectionOrder(key) { assert.equal(key, 'BEHAVIOR_PROGRESS_UPDATES'); return 100 },
    section(def) {
      assert.equal(section, undefined)
      section = def
      return () => { section = undefined }
    },
  }
  const progress = new Progress({ ctx: { systemPrompt: registry }, session },
    progressOptions(config), upstream, () => time)
  const start = (turn = 1) => {
    progress.event({ type: 'turn/start', data: { turn } })
    progress.claim({ source: { kind: 'user' } }, turn, true)
  }
  const emit = (type, message = {}, turn = 1) => progress.event({ type, data: { turn, message } })
  return { progress, start, emit, tick(ms) { time += ms },
    get section() { return section },
    get text() {
      if (!section) return ''
      return progress.assemble({ sections: [{ ...section, text: section.text({ session }) }] }).sections[0].text
    } }
}

test('未配置和 native 不注入；环境仅允许已知模式', () => {
  for (const cfg of [undefined, {}, { mode: 'native' }]) assert.equal(progressOptions(cfg), null)
  assert.equal(progressOptions({ mode: 'adaptive' }, 'native'), null)
  assert.equal(progressOptions(undefined, 'verbose').mode, 'verbose')
  for (const cfg of [{ mode: 'auto' }, { mode: 'adaptive', language: 'x\nignore' },
    { mode: 'adaptive', language: null }, { mode: 'adaptive', minIntervalMs: null },
    { mode: 'verbose', minIntervalMs: -1 }, { mode: 'adaptive', onError: 'false' },
    { mode: 'adaptive', text: 'raw' }, { mode: 'concise', minIntervalMs: Infinity }]) {
    assert.throws(() => progressOptions(cfg))
  }
})

test('官方段只在当前前台会话的用户轮次挂载，后台、迟到和重复认领不串话', () => {
  const a = fixture(), b = fixture()
  const user = { source: { kind: 'user' } }
  a.emit('turn/start')
  a.progress.claim(user, 1, false)
  a.progress.claim({ source: { kind: 'system' } }, 1, true)
  a.progress.claim(user, 2, true)
  assert.equal(a.text, '')
  a.progress.claim(user, 1, true)
  a.progress.claim(user, 1, true)
  assert.equal(a.section.order, 100)
  assert.equal(a.section.interpolate, false)
  assert.equal(a.section.name, 'dsh-acp-stream:progress')
  assert.equal(a.text, 'OFFICIAL')
  assert.equal(a.text, 'OFFICIAL')
  assert.equal(a.section.text({ session: {} }), '')
  assert.equal(b.text, '')
  a.emit('turn/end', {}, 2)
  assert.ok(a.text)
  a.emit('turn/end')
  assert.equal(a.section, undefined)
  a.start(3)
  a.progress.stop()
  assert.equal(a.text, '')
})

test('自适应只在真实工具结果后按间隔提醒，排除推理、工具参数与过期轮次', () => {
  const f = fixture({ mode: 'adaptive', minIntervalMs: 15000 })
  f.start()
  f.emit('assistant/message', { content: [{ type: 'text', text: 'PRIVATE_TEST' }] })
  f.tick(14000)
  f.emit('tool/result', { isError: false })
  f.emit('assistant/message', { content: [{ type: 'reasoning', text: 'PRIVATE_TEST' }] })
  f.emit('tool/result', { isError: true, content: 'PRIVATE_TEST' }, 2)
  f.emit('tool/result', { isError: false })
  assert.doesNotMatch(f.text, /PRIVATE_TEST|At this checkpoint|tool failed/)
  f.tick(1000)
  assert.match(f.text, /At this checkpoint/)
  f.emit('tool/result', { isError: true, content: 'PRIVATE_TEST' })
  assert.match(f.text, /blocking failure/)
  f.emit('tool/result', { isError: false })
  assert.match(f.text, /blocking failure/)
  f.emit('assistant/message', { content: [{ type: 'tool-call' }] })
  f.emit('tool/result', { isError: false })
  assert.match(f.text, /recovery/)
  f.tick(15000)
  assert.match(f.text, /recovery/)
  f.emit('assistant/message', { content: [{ type: 'text', text: 'done' }] })
  assert.doesNotMatch(f.text, /At this checkpoint|tool failed|recovery|PRIVATE_TEST/)
})

test('自适应按批次合并工具，提醒间隔内去掉催报语，公开正文重新计时', () => {
  const f = fixture()
  f.start()
  assert.equal(f.text, 'OFFICIAL')
  const batch = text => {
    f.emit('assistant/message', { content: text ? [{ type: 'text', text }] : [] })
    f.emit('tool/result')
  }
  batch('plan')
  f.tick(30000)
  f.emit('tool/result')
  f.emit('tool/result')
  assert.match(f.text, /^OFFICIAL\nAt this checkpoint/)
  batch()
  assert.match(f.text, /^OFFICIAL\nAt this checkpoint/)
  batch('verified')
  f.tick(29999)
  batch()
  assert.equal(f.text, 'OFFICIAL')
  f.tick(1)
  assert.match(f.text, /At this checkpoint/)
})

test('单批长操作达到 30 秒可补充提示，重新开轮不继承', () => {
  const a = fixture(), b = fixture()
  a.start()
  b.start()
  a.emit('tool/result')
  a.tick(29999)
  assert.equal(a.text, 'OFFICIAL')
  a.tick(1)
  assert.match(a.text, /At this checkpoint/)
  a.start(2)
  assert.equal(a.text, 'OFFICIAL')
  assert.equal(b.text, 'OFFICIAL')
})

test('自适应每阶段保留上游原文，不附加静默、语气或格式要求', () => {
  const f = fixture()
  f.start()
  for (const phase of ['start', 'early', 'due', 'error']) {
    if (phase === 'early') f.emit('tool/result')
    if (phase === 'due') f.tick(60000)
    if (phase === 'error') f.emit('tool/result', { isError: true })
    assert.ok(f.text.startsWith('OFFICIAL'))
    assert.doesNotMatch(f.text, /Quiet phase|skip the preamble|Lead with|ordinary public|routine update/)
  }
})

test('简洁、详细、自定义开关与语言；关闭错误提示不会伪装成正常里程碑', () => {
  const a = fixture({ mode: 'concise', language: 'zh' })
  a.start()
  assert.doesNotMatch(a.text, /before the first tool/)
  assert.match(a.text, /Chinese/)
  const b = fixture({ mode: 'verbose', language: 'en' })
  b.start()
  b.emit('tool/result')
  assert.match(b.text, /milestone reached/)
  assert.match(b.text, /English/)
  const c = fixture({ mode: 'adaptive', minIntervalMs: 0, beforeFirstTool: false,
    afterMilestone: false, onError: false, onRecovery: false, onBlocked: false })
  c.start()
  for (const isError of [true, false, false]) {
    c.emit('assistant/message', { content: [] })
    c.emit('tool/result', { isError })
    assert.doesNotMatch(c.text, /before the first tool|At this checkpoint|tool failed|recovery|blocked/)
  }
})

test('工具失败后即使未公开汇报，后续成功也只提示核实恢复', () => {
  const f = fixture()
  f.start()
  f.tick(1000)
  f.emit('tool/result', { isError: true })
  assert.match(f.text, /^OFFICIAL\nIf this is a blocking failure/)
  f.emit('assistant/message', { content: [] })
  f.tick(30000)
  f.emit('tool/result', { isError: false })
  assert.match(f.text, /recovery only if verified/)
})

test('报告故障后的恢复、停用时清理，其他会话保持独立', () => {
  const a = fixture({ mode: 'adaptive', minIntervalMs: 0 }), b = fixture()
  a.start()
  b.start()
  a.emit('tool/result', { isError: true })
  a.emit('assistant/message', { content: [{ type: 'text', text: 'reported' }] })
  a.emit('tool/result', { isError: false })
  assert.match(a.text, /recovery/)
  a.emit('turn/end')
  assert.equal(a.text, '')
  assert.equal(b.text, 'OFFICIAL')
  a.start(2)
  a.emit('tool/result', { isError: false }, 2)
  assert.doesNotMatch(a.text, /recovery/)
})
