import test from 'node:test'
import assert from 'node:assert/strict'
import { Progress, progressOptions } from '../progress.mjs'

function setup() {
  const session = {}
  let section, t = 0
  const registry = { getSectionOrder: () => 10, section: entry => {
    section = entry
    return () => { section = null }
  } }
  const p = new Progress({ session, ctx: { systemPrompt: registry } }, progressOptions({ mode: 'adaptive' }),
    { apply: ctx => ctx.systemPrompt.section({ text: 'DEFAULT' }) }, () => t)
  const emit = (type, message) => p.event({ type, data: { turn: 1, message } })
  emit('turn/start')
  p.claim({ source: { kind: 'user' } }, 1, true)
  return { p, emit, at(value) { t = value }, get text() {
    return p.assemble({ sections: [{ ...section, text: section.text({ session }) }] }).sections[0].text
  } }
}

test('连续失败维持同一份官方指引和异常提醒，不叠加', () => {
  const f = setup()
  f.emit('assistant/message', { content: [{ type: 'text', text: '先验证。' }] })
  f.at(6700)
  f.emit('tool/result', { isError: true })
  assert.match(f.text, /blocking failure/)
  f.emit('assistant/message', { content: [] })
  f.at(9000)
  f.emit('tool/result', { isError: true })
  assert.match(f.text, /^DEFAULT\nIf this is a blocking failure/)
})

test('空工具消息不会抵扣等待，真实正文使附加提醒退场', () => {
  const f = setup()
  assert.equal(f.text, 'DEFAULT')
  f.emit('tool/result', {})
  f.at(61000)
  const due = f.text
  assert.match(due, /^DEFAULT\nAt this checkpoint/)
  f.emit('assistant/message', { content: [] })
  f.emit('tool/result', {})
  assert.equal(f.text, due)
  f.emit('assistant/message', { content: [{ type: 'text', text: '完成。' }] })
  f.emit('tool/result', {})
  assert.equal(f.text, 'DEFAULT')
})

test('首个树事件之前和后续轮次均以最终组装的时间线规划段为准', () => {
  const { p } = setup()
  for (const turn of [1, 2]) {
    if (turn === 2) {
      p.event({ type: 'turn/start', data: { turn } })
      p.claim({ source: { kind: 'user' } }, turn, true)
    }
    p.event({ type: 'tool/result', data: { turn, message: { isError: true } } })
    const upstream = { name: 'dsh-acp-stream:progress', text: 'DEFAULT' }
    const timeline = { name: 'timeline:planning', text: 'planner' }
    const assembled = { sections: [upstream, timeline] }
    assert.equal(p.assemble(assembled), assembled)
    assert.match(p.assemble({ sections: [upstream, { ...timeline, retire: true }] }).sections[0].text, /blocking failure/)
  }
})
