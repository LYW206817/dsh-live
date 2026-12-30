import { createTrace, TurnProgress, progressOptions, withProgress } from './progress.mjs'
import { isLocalInput } from './recovery.mjs'

const options = progressOptions({ mode: 'adaptive' })

// 使用桌面控制器为交互请求设置的 rpcId。后台调度、其他参与者、工具代理和
// 同轮晚到的输入不能把正在运行的非交互任务切换为主动汇报。
export function installDesktop(ctx, mode, official, diagnostics = () => false) {
  const sessions = new WeakMap()
  ctx.on('session/event', (session, event) => {
    const { type, data } = event
    if (type === 'turn/start') {
      sessions.set(session, { turn: data.turn })
      return
    }
    const entry = sessions.get(session)
    if (!entry || data?.turn !== entry.turn) return
    if (type === 'turn/end') {
      entry.progress?.trace?.('end')
      sessions.delete(session)
    } else if (type === 'assistant/message' || type === 'tool/call' || type === 'tool/result') {
      entry.claimed = true
      entry.progress?.event(event)
    }
  })
  ctx.on('agent/disposed', ({ agent }) => sessions.delete(agent.session))
  ctx.on('agent/inbox/claimed', ({ agent, message, turn }) => {
    const entry = sessions.get(agent.session)
    if (!entry || entry.turn !== turn) return
    const source = message?.source
    // 同一批输入可能包含访客插话。即使本人的请求先到，此轮也回归原生。
    if (source?.principal !== undefined && source.principal?.kind !== 'owner') {
      entry.progress = undefined
      entry.claimed = true
      return
    }
    if (entry.claimed) return
    entry.claimed = true
    if (mode() !== 'adaptive' || !isLocalInput(source)) return
    entry.agent = agent
    const trace = createTrace(diagnostics(), 'host', line => console.error(line))
    entry.progress = new TurnProgress(options, undefined, trace)
  })

  // 只在最终组装时为同名同文的官方段追加必要提示，保留其顺序、生命周期和上游退役机制。
  // 不注册第二份进度指令。用户禁用该段或由第三方覆写时，保持组装结果原样。
  ctx.on('system-prompt/assemble', async (_assembly, context, next) => {
    const entry = sessions.get(context.session)
    const result = await next()
    if (!entry?.progress || entry.agent !== context.agent || mode() !== 'adaptive' ||
        sessions.get(context.session) !== entry) return result
    return withProgress(result, official, entry.progress)
  })
}
