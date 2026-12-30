import { TimelinePlan } from './timeline.mjs'
import { Readable, Writable } from 'node:stream'
import { LiveSession, OutputQueue } from './live-text.mjs'
import { Progress } from './progress.mjs'

// 进度只更新 ACP 已经发出的工具卡。与正文共用串行出口，不能推进正文的对账计数。
// 同一调用只在 12 秒和 60 秒更新，审批、取消、结束立即使排队中的提醒失效。
export class ToolWait {
  #calls = new Map()
  #closed = false
  #permissions = new Map()

  constructor(sessionId, queue, language, schedule = setTimeout, now = () => performance.now()) {
    const zh = language === 'zh' || (language === 'auto' && Intl.DateTimeFormat().resolvedOptions().locale.startsWith('zh'))
    Object.assign(this, { sessionId, queue, zh, schedule, now })
  }

  start({ toolCallId: id, title, status }) {
    if (this.#closed || status !== 'in_progress' || typeof title !== 'string' || this.#calls.has(id)) return
    const item = { title, visible: false, pending: true, seconds: 12, remaining: 12000 }
    this.#calls.set(id, item)
    this.#resume(id)
  }

  #resume(id) {
    const item = this.#calls.get(id)
    if (this.#closed || !item?.pending || !item.seconds || item.due !== undefined ||
        [...this.#permissions.values()].includes(id)) return
    // 真实流可能背压，已进入输出队列的旧回调也必须能被审批、取消和同 ID 重用作废。
    const token = item.token = Symbol()
    item.due = this.now() + item.remaining
    item.timer = this.schedule(() => this.queue.enqueue(async () => {
      if (item.token !== token || !item.pending || this.#calls.get(id) !== item) return
      const seconds = item.seconds
      item.due = undefined
      item.seconds = seconds === 12 ? 60 : 0
      item.remaining = 48000
      const label = this.zh ? '等待返回 ≥ ' + seconds + ' 秒' : 'pending ≥ ' + seconds + 's'
      item.visible = true
      const update = { sessionUpdate: 'tool_call_update', toolCallId: id, title: item.title + ' · ' + label }
      await this.queue.write({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: this.sessionId, update } })
      if (this.#calls.get(id) === item) this.#resume(id)
    }).catch(() => {}), item.remaining)
    item.timer?.unref?.()
  }

  permission(rpc, id) {
    if (this.#closed) return
    this.#permissions.set(rpc, id)
    const item = this.#calls.get(id)
    if (item?.due === undefined) return
    clearTimeout(item.timer)
    item.token = undefined
    item.remaining = Math.max(0, item.due - this.now())
    item.due = undefined
  }

  answered(rpc) {
    const id = this.#permissions.get(rpc)
    if (this.#permissions.delete(rpc)) this.#resume(id)
  }

  pause(id) {
    const item = this.#calls.get(id)
    if (!item) return
    item.pending = false
    clearTimeout(item.timer)
  }

  finish(update) {
    const id = update.toolCallId
    const item = this.#calls.get(id)
    this.pause(id)
    this.#calls.delete(id)
    return item?.visible && update.title === undefined ? { ...update, title: item.title } : update
  }

  stop() {
    for (const id of this.#calls.keys()) this.pause(id)
    // 工具结果可能晚于 turn/end 排到官方出口。保留已显示的标题直到完成包到达。
    this.#closed = true
    this.#permissions.clear()
  }
}

// 仅观察官方创建的句柄，等 session/new 或 resume 成功后再打开预览。
export function applyBridge(ctx, config, { acp, BlockAssembler, ndJsonStream }, guidance) {
  const original = config.stream ?? ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin))
  const writer = original.writable.getWriter()
  const logger = ctx.logger
  const queue = new OutputQueue(packet => writer.write(packet), msg => logger.warn(msg))
  const owners = new Map()
  const requests = new Map()

  function observeProgress(owner, action) {
    if (!owner?.progress) return
    try {
      action(owner.progress)
    } catch {
      const progress = owner.progress
      owner.progress = undefined
      try { progress.stop() } catch { /* Agent 作用域仍会由宿主清理。 */ }
      logger.warn('acp-stream: progress guidance disabled for this session')
    }
  }

  async function track(promise, planKey) {
    const handle = await promise
    const agent = handle.agent
    const id = agent.session.id
    const owner = { agent, live: new LiveSession(id, queue, BlockAssembler), ready: false, planKey }
    if (guidance) owner.progress = new Progress(agent, guidance.options, guidance.upstream)
    owners.set(id, owner)
    return {
      agent,
      async dispose() {
        if (owners.get(id) === owner) owners.delete(id)
        observeProgress(owner, p => p.stop())
        owner.wait?.stop()
        owner.live.stop()
        return handle.dispose()
      },
    }
  }

  const readable = original.readable.pipeThrough(new TransformStream({
    start(controller) {
      // Web Streams 的底层拒写是终态。通知没有 ACK，此时让官方连接收尾，
      // 不在另一条连接上盲目重发，也不让模型继续无人接收的输出。
      writer.closed.catch(error => {
        for (const owner of owners.values()) owner.wait?.stop()
        controller.error(error)
      })
    },
    transform(packet, controller) {
      if ((typeof packet?.id === 'string' || typeof packet?.id === 'number') &&
          ['session/new', 'session/resume', 'session/prompt'].includes(packet.method)) {
        const sessionId = packet.method === 'session/new' ? undefined : packet.params?.sessionId
        requests.set(packet.id, { method: packet.method, sessionId, owner: owners.get(sessionId) })
      }
      if (packet?.method === 'session/cancel' || packet?.method === 'session/close') {
        const owner = owners.get(packet.params?.sessionId)
        owner?.wait?.stop()
        if (owner) owner.plan = undefined
      }
      if (!packet?.method && packet?.id !== undefined) {
        for (const owner of owners.values()) owner.wait?.answered(packet.id)
      }
      controller.enqueue(packet)
    },
  }))
  const writable = new WritableStream({
    async write(packet) {
      const owner = owners.get(packet.params?.sessionId)
      const live = packet.method === 'session/update' ? owner?.live : undefined
      const plan = owner?.plan
      const wait = owner?.wait
      const update = packet.params?.update
      if (wait && packet.method === 'session/request_permission') {
        wait.permission(packet.id, packet.params.toolCall?.toolCallId)
      }
      if (wait && live && update?.sessionUpdate === 'tool_call_update' &&
          ['completed', 'failed'].includes(update.status)) {
        packet = { ...packet, params: { ...packet.params, update: wait.finish(update) } }
      }
      // 双向 JSON-RPC 可以同时使用同一个 ID，权限请求不能消耗客户端请求。
      const request = !packet.method && requests.get(packet.id)
      if (request) requests.delete(packet.id)
      if (request?.method === 'session/prompt') {
        // 准入期间取消和并发拒绝均可能绕过 outputTail。只有确认
        // 排空的正常返回或明确的转换错误才能释放遗留的预览。
        const reason = packet.result?.stopReason
        const drained = (reason && reason !== 'cancelled') ||
          (packet.error?.code === -32603 && packet.error.message?.includes('assistant output delivery failed'))
        if (drained && request.owner && owners.get(request.sessionId) === request.owner) {
          if (request.claimed) request.owner.plan = undefined
          request.owner.live.drained()
        }
      }
      await queue.official(packet, live)
      if (plan && live && owner.plan === plan && owners.get(plan.sessionId) === owner &&
          update?.sessionUpdate === 'tool_call_update' && ['completed', 'failed'].includes(update.status)) {
        const notification = plan.finish(update)
        if (notification) await queue.enqueue(async () => {
          if (owner.plan !== plan || owners.get(plan.sessionId) !== owner) return
          // ACP 清单由客户端跨轮保留。轮内缓存只负责选树，去重要用该会话最后成功写出的清单。
          const key = JSON.stringify(notification.params.update.entries)
          if (key === owner.planKey) return
          await queue.write(notification)
          owner.planKey = key
        })
      }
      if (wait && owner.wait === wait && live && update?.sessionUpdate === 'tool_call') wait.start(update)
      if (request && request.method !== 'session/prompt' && packet.result) {
        const owner = owners.get(request.sessionId ?? packet.result.sessionId)
        if (owner) owner.ready = true
      }
    },
    async close() {
      for (const owner of owners.values()) owner.wait?.stop()
      await queue.idle()
      await writer.close()
    },
    abort(reason) {
      for (const owner of owners.values()) owner.wait?.stop()
      return writer.abort(reason)
    },
  })

  function observe(owner, action) {
    if (!owner.ready) return
    try {
      action(owner.live)
    } catch {
      owner.ready = false
      owner.wait?.stop()
      owner.live.stop()
      logger.warn('acp-stream: unexpected event, reverting to committed output')
    }
  }
  ctx.on('agent/assistant-stream', ({ agent, frame }) => {
    const owner = owners.get(agent.session.id)
    if (owner?.agent === agent) observe(owner, live => live.frame(frame))
  })
  ctx.on('session/event', (session, event) => {
    const owner = owners.get(session.header.id)
    if (owner?.agent.session !== session) return
    if (owner.admitting && event.type === 'agent/inbox/spliced') {
      const { target, inserted } = event.data
      if (target === 'next-turn' && inserted.length === 1 && inserted[0].source?.kind === 'user') {
        owner.admitting.messageId = inserted[0].id
      }
      owner.admitting = undefined
    }
    if (event.type === 'turn/end' || event.type === 'turn/start') {
      owner.wait?.stop()
      if (event.type === 'turn/start') owner.wait = undefined
      if (event.type === 'turn/start' || event.data?.reason?.kind !== 'completed') owner.plan = undefined
    }
    if (event.type === 'tool/result') owner.wait?.pause(event.data.message?.toolCallId)
    if (owner.plan) {
      try { owner.plan.event(event) } catch {
        owner.plan = undefined
        logger.warn('acp-stream: skipping unrecognized plan')
      }
    }
    observe(owner, live => live.event(event))
    observeProgress(owner, p => p.event(event))
  })
  function pending(owner) {
    for (const request of requests.values()) {
      if (request.owner === owner && request.method === 'session/prompt') return request
    }
  }

  function getAgent(id) {
    const agent = ctx.agents.get(id)
    if (!guidance || !agent) return agent
    const owner = owners.get(agent.session.id)
    if (owner?.ready && owner.agent === agent && owner.progress) {
      const request = pending(owner)
      // 已校验摘要的 rc.1 在异步准入前后各检查一次归属。第二次检查后会
      // 同步 followup。仅采纳这一小段内新增的 ID，不按消息内容或认领顺序猜测。
      if (request && !request.checked) request.checked = true
      else if (request && !request.messageId) {
        owner.admitting = request
        queueMicrotask(() => { if (owner.admitting === request) owner.admitting = undefined })
      }
    }
    return agent
  }

  if (guidance?.options.mode === 'adaptive') ctx.on('system-prompt/assemble', async (_assembly, context, next) => {
    const result = await next()
    const owner = owners.get(context.session?.id)
    if (!owner?.progress || owner.agent !== context.agent || owner.agent.session !== context.session) return result
    let assembled = result
    observeProgress(owner, p => { assembled = p.assemble(result) })
    return assembled
  })

  if (guidance) ctx.on('agent/inbox/claimed', ({ agent, message, turn }) => {
    const owner = owners.get(agent.session.id)
    if (!owner?.ready || owner.agent !== agent || !owner.progress) return
    const request = pending(owner)
    if (!request?.messageId || request.messageId !== message.id || request.claimed) return
    request.claimed = true
    observeProgress(owner, p => {
      if (p.claim(message, turn, true) && guidance.options.mode === 'adaptive') {
        owner.plan = new TimelinePlan(agent.session.id, turn)
        owner.wait = new ToolWait(agent.session.id, queue, guidance.options.language)
      }
    })
  })

  const facade = {
    get: key => ctx.get(key),
    on: (...args) => ctx.on(...args),
    effect: (...args) => ctx.effect(...args),
    logger, llm: ctx.llm, sessions: ctx.sessions, sessionPersistence: ctx.sessionPersistence,
    agents: {
      get: getAgent,
      // 新会话的客户端清单为空。恢复时客户端可能仍保留旧清单，首次空清单也要发送。
      create: options => track(ctx.agents.create(options), '[]'),
      resume: options => track(ctx.agents.resume(options)),
    },
  }
  return acp.apply(facade, { ...config, stream: { readable, writable } })
}
