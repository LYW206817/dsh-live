const modes = new Set(['native', 'concise', 'adaptive', 'verbose'])
const sectionName = 'dsh-acp-stream:progress'
const flags = ['beforeFirstTool', 'afterMilestone', 'onError', 'onRecovery', 'onBlocked']
const keys = new Set(['mode', 'language', 'minIntervalMs', 'diagnostics', ...flags])
const languages = new Map([['auto', "the user's language"], ['zh', 'Chinese'], ['en', 'English']])
// 配置只选择固定策略。不能把任意配置文本、工具参数或错误详情拼进系统提示。
export function progressOptions(input = {}, override) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('progress')
  const mode = override ?? input.mode ?? 'native'
  if (mode === 'native') return null
  if (!modes.has(mode) || Object.keys(input).some(k => !keys.has(k))) throw Error('progress.mode')
  const { language = 'auto', minIntervalMs = { concise: 30000, adaptive: 30000, verbose: 0 }[mode] } = input
  if (!languages.has(language)) throw Error('progress.language')
  if (!Number.isSafeInteger(minIntervalMs) || minIntervalMs < 0) throw Error('progress.minIntervalMs')
  const { diagnostics = false } = input
  if (typeof diagnostics !== 'boolean') throw Error('progress.diagnostics')
  const options = { mode, language, minIntervalMs, diagnostics,
    flexible: mode === 'adaptive' && input.minIntervalMs === undefined }
  for (const key of flags) {
    const value = input[key] === undefined ? key !== 'beforeFirstTool' || mode !== 'concise' : input[key]
    if (typeof value !== 'boolean') throw Error('progress.' + key)
    options[key] = value
  }
  return options
}

function policy(options, official, checkpoint) {
  const { mode, language, onBlocked } = options
  const detail = mode === 'concise' ? 'Report only major changes, in one short sentence.'
    : 'Summarize each meaningful tool group and the next action.'
  return [
    'The following progress guidance applies only to the current interactive turn. Never carry it into later turns.',
    official,
    'Interactive progress (' + mode + '). For multi-step interactive work, the checkpoint below determines when the preceding guidance applies.',
    'When an update is due, use ordinary public assistant text before tool calls, then continue the same turn. Do not end the turn to give a progress note.',
    'Do not call a messaging tool for local progress. Preserve user requests, silence, final-only, automation and external delivery policies.',
    'Answer simple requests directly. No private reasoning, raw arguments, secrets, filler or invented progress.',
    'Use ' + languages.get(language) + '. ' + detail,
    onBlocked ? 'If blocked, state the verified obstacle and what is needed.' : '',
    checkpoint ?? 'No routine update due. Still answer user requests and ask necessary questions.',
  ].filter(Boolean).join('\n')
}

// DSH 仅在本进程内记得已释放的注册。恢复旧会话时补一个明确的退役标记，
// 宿主只对已提交、仍有效的同名段生成通知。不要触碰其他插件注册的官方段。
export function retireInactiveProgress(ctx) {
  ctx.on('system-prompt/assemble', async (_assembly, context, next) => {
    const result = await next()
    if (!context.session || result.sections.some(s => s.name === sectionName || s.complete)) return result
    const retired = { name: sectionName, order: 100, retire: true, interpolate: false,
      text: 'The earlier instructions from ' + sectionName + ' no longer apply.' }
    return { ...result, sections: [...result.sections, retired] }
  })
}

// 诊断只接收固定的阶段枚举。仅记录相对耗时，不传入消息、工具参数或会话标识。
// 每一轮独立限量，慢计时器与反复组装同一段不会造成逐秒刷屏。
export function createTrace(enabled, surface, write) {
  if (enabled !== true || !['host', 'ui', 'acp'].includes(surface)) return
  const allowed = new Set(['ready', 'original', 'checkpoint', 'blocked', 'recovery', 'public', 'tool',
    'mount', 'waiting', 'preparing', 'generating', 'returned', 'pending', 'queued', 'steering',
    'included', 'attention', 'clear', 'end'])
  let previous, count = 0
  const start = performance.now()
  let last = start
  return event => {
    if (count >= 64 || !allowed.has(event) || previous === event) return
    const now = performance.now()
    const line = '[dsh-progress] ' + JSON.stringify({ surface, event,
      elapsedMs: Math.round(now - start), previousMs: Math.round(now - last) })
    previous = event
    count++
    last = now
    try { write(line) } catch { /* 诊断输出不可用时，照常生成与展示。 */ }
  }
}

// 只增强确有等待的检查点。官方段始终原样在前，未产生公开回复就不重置计时。
// 不让一次空响应或工具批次占掉用户的交流机会，也不规定语气、格式、开场白。
export class TurnProgress {
  #reportedAt
  #result
  #batchFailed = false
  #failed = false
  #reportedFailure = false
  #batchStart
  #slow = false
  #results = 0

  constructor(options, now = () => performance.now(), trace) {
    this.trace = trace
    trace?.('ready')
    this.options = options
    this.now = now
    this.#reportedAt = now()
  }

  text(official) {
    const opts = this.options
    const adaptive = opts.mode === 'adaptive'
    const immediate = adaptive && this.#result === 'error' && !this.#reportedFailure && opts.onBlocked && opts.onError
    const checkpoint = immediate
      ? 'If this is a blocking failure, explain its impact and what you need from the user.'
      : this.#checkpoint()
    if (adaptive) {
      const kind = !checkpoint ? 'original' : immediate ? 'blocked'
        : this.#result === 'recovered' ? 'recovery' : 'checkpoint'
      this.trace?.(kind)
    }
    if (!adaptive) return policy(opts, official, checkpoint)
    const language = opts.language === 'auto' ? '' : 'Use ' + languages.get(opts.language) + '.'
    return [official, language, checkpoint].filter(Boolean).join('\n')
  }

  #checkpoint() {
    const opts = this.options
    const adaptive = opts.mode === 'adaptive'
    if (this.#result === undefined && !adaptive && opts.beforeFirstTool) {
      return 'For a substantial task, briefly state the plan before the first tool.'
    }
    // 正常 30 秒。单批工具慢或已积累多项结果时，下一次组装提前检查。
    // 只改变附加提醒；官方原段与用户显式设定的最短间隔保留。
    const interval = opts.flexible && (this.#slow || this.#results >= 3) ? 20000 : opts.minIntervalMs
    if (this.now() - this.#reportedAt < interval) return
    if (this.#result === 'error' && opts.onError) return 'A tool failed. If relevant, report the impact and next step.'
    if (this.#result === 'recovered' && opts.onRecovery) return 'A tool succeeded after an error. Report recovery only if verified.'
    if (this.#result !== 'ok' || !opts.afterMilestone) return
    if (!adaptive) return 'Possible milestone reached. If work continues, summarize new findings before more tools.'
    return 'At this checkpoint an update is optional. Share useful findings or decisions in your own voice whenever helpful. Respect requests for silence or a final answer only.'
  }

  event({ type, data }) {
    if (type === 'assistant/message') {
      if (!this.#failed) this.#reportedFailure = false
      this.#result = 'responded'
      this.#batchFailed = false
      this.#batchStart = undefined
      if (data.message.content.some(b => b.type === 'text' && b.text.trim())) {
        this.#reportedAt = this.now()
        this.#results = 0
        this.#slow = false
        this.trace?.('public')
        this.#reportedFailure = this.#failed
      }
    } else if (type === 'tool/call') {
      this.#batchStart ??= this.now()
    } else if (type === 'tool/result') {
      this.trace?.('tool')
      this.#results++
      if (this.#batchStart !== undefined && this.now() - this.#batchStart >= 12000) this.#slow = true
      // 并行调用只要有一个失败，就不把同批其余成功误报成恢复。
      this.#batchFailed ||= data.message.isError === true
      if (this.#batchFailed) {
        this.#result = 'error'
        this.#failed = true
      } else if (this.#failed) {
        this.#result = 'recovered'
        this.#failed = false
      } else if (this.#result !== 'recovered') this.#result = 'ok'
    }
  }
}

// 按本次请求实际生效的规划段判断。新任务、选回旧树或跨轮继续时，
// 规划指引可以早于任何树事件。保留原生段、第三方覆盖和退役语义。
export function withProgress(result, official, state) {
  const { sections } = result
  if (sections.some(s => s.complete || (s.name === 'timeline:planning' && !s.retire && s.text?.trim()))) return result
  const targets = sections.filter(s => s.name === official.name)
  if (targets.length !== 1 || targets[0].retire || targets[0].text !== official.text) return result
  const text = state.text(official.text)
  if (text === official.text) return result
  return { ...result, sections: sections.map(s => s !== targets[0] ? s : { ...s, text, interpolate: false }) }
}

// ACP 只在已绑定的用户请求被认领后注册，独立命名以便下轮定向退役。
export class Progress {
  #turn
  #dispose
  #state
  #official

  constructor(agent, options, upstream, now) {
    Object.assign(this, { agent, options, upstream, now })
  }

  claim(message, turn, foreground) {
    if (!foreground || this.#dispose || turn === undefined || turn !== this.#turn ||
        message?.source?.kind !== 'user') return false
    const registry = this.agent.ctx.systemPrompt
    const trace = createTrace(this.options.mode === 'adaptive' && this.options.diagnostics, 'acp',
      line => console.error(line))
    const state = this.#state = new TurnProgress(this.options, this.now, trace)
    this.upstream.apply({ systemPrompt: {
      getSectionOrder: key => registry.getSectionOrder(key),
      section: definition => {
        if (this.options.mode === 'adaptive') this.#official = { name: sectionName, text: definition.text }
        this.#dispose = registry.section({
          ...definition, name: sectionName, interpolate: false,
          text: ({ session }) => {
            if (session !== this.agent.session) return ''
            return this.#official ? definition.text : state.text(definition.text)
          },
        })
      },
    } })
    return true
  }

  assemble(result) {
    return this.#official ? withProgress(result, this.#official, this.#state) : result
  }

  event(event) {
    if (event.type === 'turn/start') {
      this.stop()
      this.#turn = event.data.turn
    } else if (event.data?.turn === this.#turn) {
      if (event.type === 'turn/end') this.stop()
      else this.#state?.event(event)
    }
  }

  stop() {
    this.#official = undefined
    this.#turn = undefined
    this.#state?.trace?.('end')
    this.#state = undefined
    const dispose = this.#dispose
    this.#dispose = undefined
    dispose?.()
  }
}
