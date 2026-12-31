import { createRequire } from 'node:module'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'

const host = createRequire(process.argv[1])
const { LlmAdapter, createUserMessage } = await import(pathToFileURL(host.resolve('@deepseek-ai/dsh-llm')))
const { defineTool } = await import(pathToFileURL(host.resolve('@deepseek-ai/dsh-tools')))
export const inject = ['llm', 'tools', 'approval', 'attachments']

const delta = text => ({ type: 'text-delta', index: 0, text })
const call = index => ({ type: 'block-end', index, block: {
  type: 'tool-call', id: randomUUID(), name: 'offline_fixture', arguments: '{}',
} })

// 恢复会话时排除上轮工具；DSH 也会插入用户角色的上下文，故只认测试指令。
async function* progress(messages, key, signal) {
  const first = messages.findLastIndex(m => m.role === 'user' && m.content.some(b => b.text === key))
  const step = messages.slice(first + 1).filter(m => m.role === 'tool').length
  const lines = key === 'quiet-tool' ? ['', '完成。']
    : key === 'batched' ? ['检查样例。', '', '复核完成。']
    : ['检查样例。', '样例通过，复核结果。', '复核完成。']
  const text = lines[step]
  if (text === undefined) throw Error('unexpected extra fixture step')
  if (text) {
    yield delta(text.slice(0, 2))
    await sleep(90, undefined, { signal })
    yield delta(text.slice(2))
  }
  const more = step + 1 < lines.length
  if (more) yield call(text ? 1 : 0)
  yield { type: 'finish', reason: { kind: more ? 'tool-calls' : 'stop' } }
}

class Offline extends LlmAdapter {
  retried = new Set()

  constructor(attachments) {
    super()
    this.attachments = attachments
  }

  async listModels() { return [{ provider: 'offline', id: 'mock', name: 'mock' }] }

  async *stream({ provider, model, messages, signal, sessionId }) {
    if (provider !== 'offline' || model !== 'mock') throw Error('unexpected model')
    const inputs = messages.filter(m => m.role === 'user').flatMap(m => m.content)
    const key = inputs.findLast(b => b.type === 'text' && /^[a-z-]+$/.test(b.text))?.text ?? 'unknown'
    if (['progress', 'quiet-tool', 'batched'].includes(key)) {
      yield* progress(messages, key, signal)
      return
    }
    const last = messages.at(-1)
    // 新的进度段可以排在工具结果之后，按当前请求范围判定，不能依赖最后一条的角色。
    const start = messages.findLastIndex(m => m.role === 'user' && m.content.some(b => b.text === key))
    // 读取官方上下文中的第一个维护提醒，避免只校验配置文件中的数字。
    if (key === 'timeline-clock') {
      const recent = messages.slice(start + 1)
      const step = recent.filter(m => m.role === 'tool').length + 1
      const due = recent.some(m => m.role === 'user' &&
        m.content.some(b => b.type === 'text' && b.text.includes('Task progress checkpoint:')))
      if (due || step > 9) {
        yield delta('checkpoint-' + (due ? step : 'absent'))
        yield { type: 'finish', reason: { kind: 'stop' } }
      } else {
        yield { type: 'block-end', index: 0, block: {
          type: 'tool-call', id: randomUUID(), name: 'offline_tick', arguments: '{}',
        } }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
      }
      return
    }
    if (key === 'timeline-revisit') {
      const selected = messages.slice(start + 1).filter(m => m.role === 'tool')
      if (selected.length) {
        if (selected[0].isError) throw Error('old tree was not selected')
        yield delta('selected-old-tree')
        yield { type: 'finish', reason: { kind: 'stop' } }
        return
      }
      const known = messages.slice(0, start).filter(m => m.role === 'tool').map(m => {
        try { return JSON.parse(m.content[0].text).activeTree } catch { return undefined }
      }).find(t => typeof t === 'string' && t)
      if (!known) throw Error('prior tree missing')
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: randomUUID(),
        name: 'timeline_tree', arguments: JSON.stringify({ action: 'select', id: known }) } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    if (key === 'timeline-test' || key === 'timeline-test-second') {
      const results = messages.slice(start + 1).filter(m => m.role === 'tool')
      const tree = results.length ? JSON.parse(results[0].content[0].text).activeTree : undefined
      if (results.some(r => r.isError) || (results.length && !tree)) throw Error('Timeline fixture failed')
      if (results.length === 3) {
        yield delta('样本正确')
        yield { type: 'finish', reason: { kind: 'stop' } }
        return
      }
      const args = results.length === 0 ? { action: 'start', title: key === 'timeline-test' ? '盘点' : key, description: '复核样本' } : {
        tree, tasks: [results.length === 1
          ? { id: 'audit', title: key === 'timeline-test' ? '复核样本' : key, description: 'PRIVATE', status: 'active', weight: 1 }
          : { id: 'audit', status: 'done', note: '样本正确', details: 'PRIVATE' }],
      }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: randomUUID(),
        name: results.length ? 'timeline_tasks' : 'timeline_tree', arguments: JSON.stringify(args) } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    if (key === 'prepare' && !messages.slice(start + 1).some(m => m.role === 'tool')) {
      const id = randomUUID()
      yield { type: 'tool-call-delta', index: 0, id, name: 'offline_prepared', argumentsDelta: '{' }
      await sleep(11300, undefined, { signal })
      yield { type: 'tool-call-delta', index: 0, id, argumentsDelta: '}' }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name: 'offline_prepared', arguments: '{}' } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    if (key === 'prepare') {
      await sleep(5100, undefined, { signal })
      yield delta('prepared-done')
      yield { type: 'finish', reason: { kind: 'stop' } }
      return
    }
    if (key === 'blocked' && last.role !== 'tool') {
      yield { type: 'block-end', index: 0, block: {
        type: 'tool-call', id: randomUUID(), name: 'offline_blocked', arguments: '{}',
      } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    if (key === 'silent-tools') {
      const completed = messages.slice(start + 1).filter(m => m.role === 'tool').length
      if (completed === 8) {
        yield delta('silent-tools-done')
        yield { type: 'finish', reason: { kind: 'stop' } }
      } else {
        yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: randomUUID(), name: 'offline_pulse', arguments: '{}' } }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
      }
      return
    }
    const sequence = messages.some(m => m.role === 'user' && m.content.some(b => b.text === 'receipt-sequence'))
    if (sequence && key === 'first-follow') {
      // 让第二次插话发生在生成间隙，第一条已经入轮，而第二条始终属于同一个轮次。
      await sleep(5000, undefined, { signal })
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: randomUUID(), name: 'offline_tick', arguments: '{}' } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    if (sequence && key === 'follow') {
      if (!inputs.some(b => b.text === 'first-follow')) throw Error('missing first follow-up')
      await sleep(2500, undefined, { signal })
      yield delta('sequential-done')
      yield { type: 'finish', reason: { kind: 'stop' } }
      return
    }
    if (['slow', 'receipt-sequence'].includes(key) && !messages.slice(start + 1).some(m => m.role === 'tool')) {
      yield { type: 'block-end', index: 0, block: {
        type: 'tool-call', id: randomUUID(), name: 'offline_wait', arguments: '{}',
      } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    if (key === 'blocked') {
      yield delta('blocked-done')
    } else if (key === 'follow') {
      if (!inputs.some(b => b.text === 'first-follow')) throw Error('missing first follow-up')
      // 同轮纳入后慢首段、正文中途暂停，分别覆盖两处显示断档。
      await sleep(8500, undefined, { signal })
      yield delta('follow-')
      await sleep(13600, undefined, { signal })
      yield delta('done')
    } else if (key === 'slow') {
      yield delta('slow-done')
    } else if (last.role === 'tool') {
      yield delta('after-tool')
    } else if (key === 'allow' || key === 'reject') {
      yield delta('before-tool')
      await sleep(80, undefined, { signal })
      yield call(1)
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    } else if (key === 'retry' && !this.retried.has(sessionId)) {
      this.retried.add(sessionId)
      yield delta('discard-me')
      await sleep(90, undefined, { signal })
      yield { type: 'finish', reason: { kind: 'error', failure: { code: 'SERVER', message: 'mock retry' } } }
      return
    } else if (key === 'broken') {
      yield delta('before-failure')
      await sleep(80, undefined, { signal })
      yield { type: 'block-end', index: 1, block: { type: 'image', attachment: {
        attachmentId: 'absent-fixture', mediaType: 'image/png', bytes: 50, width: 1, height: 1,
      } } }
    } else if (key === 'mixed') {
      const data = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
      const [attachment] = await this.attachments.saveImages([{ data, mediaType: 'image/png' }])
      yield delta('A')
      await sleep(75, undefined, { signal })
      yield { type: 'block-end', index: 1, block: { type: 'image', attachment } }
      yield { type: 'text-delta', index: 2, text: 'B' }
      await sleep(75, undefined, { signal })
    } else if (key === 'long') {
      yield delta('start')
      await sleep(65, undefined, { signal })
      for (let i = 0; i < 1024; i++) yield delta('流🐟'.repeat(64))
    } else {
      yield delta(key + '-A')
      await sleep(key === 'cancel' ? 8000 : 260, undefined, { signal })
      yield delta('B')
      await sleep(45, undefined, { signal })
      yield delta('C')
    }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

export function apply(ctx) {
  ctx.llm.registerAdapter(['offline'], new Offline(ctx.attachments))
  ctx.on('agent/inbox/claimed', ({ agent, message }) => {
    const trigger = message.content.find(b => ['schedule', 'schedule-broken'].includes(b.text))
    if (!trigger) return
    const followup = trigger.text === 'schedule' ? 'background' : 'broken'
    void agent.whenIdle().then(async () => {
      await sleep(90)
      agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: followup }] }))
    })
  })
  ctx.tools.register(defineTool({
    name: 'offline_blocked', description: 'Intentional offline failure', host: 'independent', parameters: {},
    output: { schema: { type: 'string' }, render: (_, value) => [{ type: 'text', text: value }] },
    async execute() { throw Error('fixture unavailable') },
  }))
  ctx.tools.register(defineTool({
    name: 'offline_prepared', description: 'Fixture only', host: 'independent', parameters: {},
    output: { schema: { type: 'string' }, render: (_, value) => [{ type: 'text', text: value }] },
    async execute(_, exec) {
      await sleep(13000, undefined, { signal: exec.signal })
      return 'ok'
    },
  }))
  ctx.tools.register(defineTool({
    name: 'offline_tick', description: 'Count a fixture step', host: 'independent', parameters: {},
    output: { schema: { type: 'string' }, render: (_, value) => [{ type: 'text', text: value }] },
    async execute() { return 'ok' },
  }))
  ctx.tools.register(defineTool({
    name: 'offline_pulse', description: 'Short synthetic tool', host: 'independent', parameters: {},
    output: { schema: { type: 'string' }, render: (_, value) => [{ type: 'text', text: value }] },
    async execute(_input, exec) {
      await sleep(2900, undefined, { signal: exec.signal })
      return 'tick'
    },
  }))
  ctx.tools.register(defineTool({
    name: 'offline_wait', description: 'Offline timer', host: 'independent', parameters: {},
    output: { schema: { type: 'string' }, render: (_, value) => [{ type: 'text', text: value }] },
    async execute(_, exec) {
      await sleep(16500, undefined, { signal: exec.signal })
      return 'ok'
    },
  }))
  ctx.tools.register(defineTool({
    name: 'offline_fixture', description: 'Offline test only', host: 'independent', parameters: {},
    output: { schema: { type: 'string' }, render: (_, value) => [{ type: 'text', text: value }] },
    presentCall: () => ({ card: 'generic', title: 'Test approval', kind: 'other' }),
    async execute(_, exec) {
      const decision = await ctx.approval.request({
        agent: exec.agent, toolName: exec.name, callId: exec.callId, signal: exec.signal,
      })
      if (decision !== 'allowed-once') throw Error('rejected')
      return 'fixture-ok'
    },
  }))
}
