import { isLocalInput } from './recovery.mjs'

// 只标注本轮本人输入。官方队列和已纳入记录可能短暂重叠，以消息 ID 去重。
// 只使用受信任的入轮时刻，保留 8 秒回执；重挂载不重放旧回执。
export function receiptState(chat, inbox, now, prior) {
  const turn = chat?.timeline?.turnOrder.at(-1)
  const active = chat?.timeline?.turns.get(turn)
  if (!active?.start || active.end || active.status === 'closed') return
  const keys = new Set()
  const observed = prior?.turn === turn ? prior.ids : undefined
  const seen = new Set()
  let local = false, expires
  for (const key of chat.locations.getTurn(turn)) {
    const node = chat.nodes.get(key)
    if (!node?.data || !['user', 'turn-trigger', 'steering'].includes(node.kind)) continue
    const { messageId, source, time } = node.data
    // 官方 P0 变更是计划通知，不是用户插话。
    if (source?.kind === 'timeline-priority') continue
    if (!isLocalInput(source)) return
    if (node.visibility === 'hidden') continue
    if (node.kind !== 'steering') local = true
    // 同轮在官方下一步队列中确认过的同一 ID，可认作插话。部分投影先用普通输入行刊登。
    if (node.kind !== 'steering' && !observed?.has(messageId)) continue
    if (messageId == null || seen.has(messageId)) continue
    seen.add(messageId)
    if (!Number.isFinite(time) || time > now || time + 8000 <= now) continue
    keys.add(String(key))
    expires = Math.min(expires ?? Infinity, time + 8000)
  }
  if (!local) return
  // 未暴露 ID 的行只能整组标注。含访客、重叠或不完整记录时放弃该组。
  function group(target) {
    const pending = inbox?.[target] ?? []
    // 官方只渲染用户插话。队列中的优先级通知没有对应的消息行。
    const items = target === 'next-step' ? pending.filter(item => item.source?.kind === 'user') : pending
    const ids = []
    for (const item of items) {
      if (!isLocalInput(item.source) || item.id == null || seen.has(item.id)) continue
      seen.add(item.id)
      ids.push(item.id)
    }
    return ids.length === items.length ? ids : []
  }
  const steeredIds = group('next-step')
  return { keys, expires, steeredIds, nextRows: steeredIds.length, queueRows: group('next-turn').length }
}

export function isPaused(state) {
  return state === 'disconnected' || state === 'connecting'
}

// 只保留公开段长度、阶段和本地观察时钟。工具名只能选择固定文案，
// 不读取命令、文件名、参数、思考内容或任务标题。短调用不单独提示。
export function waitState(chat, plan, previous, now, zh, pending = false) {
  if (!plan) return
  const turn = chat.timeline.turnOrder.at(-1)
  let current, generating = false, count = 0, results = 0, textSize = 0, publicSize = 0, step = 0
  for (const key of chat.locations.getTurn(turn)) {
    const node = chat.nodes.get(key)
    if (!node?.data || node.visibility === 'hidden') continue
    const data = node.data
    if (node.kind === 'tool-call') {
      const root = data.root
      if (root?.kind === 'tool-result') results++
      else if (root?.phase === 'start' || root?.phase === 'preparing') {
        // 并行调用里只要有一个已经执行，就不再把整组标成准备中。
        if (!current || root.phase === 'start') current = root
        count++
      }
    } else if (node.kind === 'assistant-step' || node.kind === 'assistant') {
      if (data.interrupted || data.status === 'interrupted') continue
      step++
      if (data.status === 'running') generating = true
      if (Array.isArray(data.blocks)) for (const b of data.blocks) {
        if (b?.kind !== 'text' || typeof b.text !== 'string') continue
        publicSize += b.text.length
        if (data.status === 'running') textSize += b.text.length
      }
    }
  }
  const both = (cn, en) => zh ? cn : en
  const preparing = current?.phase === 'preparing'
  let category = 'general'
  let phase = textSize ? 'continuation' : generating ? 'response' : 'quiet'
  let label = textSize ? both('等待后续输出', 'Awaiting more output') : both('等待模型响应', 'Awaiting response')
  if (phase === 'quiet') label = both('等待后续进展', 'Awaiting progress')
  let reason = both('等待本步结束', 'waiting for this step')
  if (pending) {
    phase = 'attention'
    reason = both('等待你处理', 'waiting for your input')
  } else if (current) {
    phase = preparing ? 'preparing' : 'running'
    // 并行时不能把其中一个工具说成全部工作的状态。
    const name = count === 1 ? current.name : null
    if (['pwsh', 'win_bash', 'bash'].includes(name)) {
      category = 'command'
      label = preparing ? both('准备执行命令', 'Preparing command') : both('命令执行中', 'Running command')
      if (!preparing) reason = both('等待命令结束', 'waiting for command')
    } else if (['edit', 'apply_patch', 'write'].includes(name)) {
      category = 'file'
      label = preparing ? both('准备写入文件', 'Preparing file changes') : both('文件编辑中', 'Editing files')
      if (!preparing) reason = both('等待文件编辑完成', 'waiting for file changes')
    } else {
      label = preparing ? both('准备调用工具', 'Preparing tool') : both('等待工具返回', 'Waiting for tools')
      if (!preparing) reason = label
    }
  }
  const signal = [phase, category, count, results, step, textSize].join('|')
  const since = previous?.turn === turn && previous.signal === signal && previous.since <= now
    ? previous.since : now
  // 逐个短工具、步骤重置具体阶段，但不重置公开正文的等待时钟。
  const samePublic = !pending && !previous?.attention && previous?.turn === turn &&
    previous.publicSize === publicSize && previous.publicSince <= now
  const publicSince = samePublic ? previous.publicSince : now
  const out = { turn, signal, since, publicSize, publicSince, attention: pending }
  if (plan.nextRows) out.receipt = both('已收到插话 · ', 'Follow-up received · ') + reason
  // 等待策略只影响现有状态行。审批优先，回执有效期内由对应消息行展示。
  if (!pending && !plan.nextRows && !plan.keys.size) {
    const phaseDue = since + (current ? preparing ? 8000 : 10000 : 12000)
    const publicDue = publicSince + 18000
    if (now >= phaseDue) out.hint = label
    else {
      if (now >= publicDue) {
        out.hint = publicSize ? both('仍在处理，等待后续输出', 'Still working · awaiting more output')
          : both('仍在处理，尚无正文', 'Still working · no reply yet')
      }
      out.due = now < publicDue ? Math.min(phaseDue, publicDue) : phaseDue
    }
  }
  return out
}

export function compatibility(mode, status, zh, version) {
  if (mode !== 'adaptive') return
  const ready = status === '0.4.0-rc.1' || status === '0.4.0-rc.2'
  const reason = status === 'unsupported' ? (zh ? '宿主版本未适配' : 'Unsupported host version')
    : status === 'mismatch' ? (zh ? '组件校验不符' : 'Component mismatch')
    : (zh ? '无法核验宿主' : 'Host verification unavailable')
  const label = ready ? (zh ? '自适应已启用' : 'Adaptive enabled')
    : reason + (zh ? '，已回退原生' : ' · using native mode')
  const title = (zh ? '桌面进度插件 ' : 'Desktop progress ') + version + ' · ' +
    (ready ? 'DSH ' + status + ' · ' + label : label + (zh ? '。请检查插件更新。' : '. Check for plugin updates.'))
  return { ready, label, title }
}

// 官方 Chat 不允许对中断轮调用 setTurnProcessOpen。通过会话插槽读取官方投影，
// 只在对应会话的原生卡片外做可逆展示，不改变 React 状态、历史或消息内容。
export function client(require, recoveredTurns, createTrace, version) {
  const { createElement, useEffect, useLayoutEffect, useRef, useState } = require('react')

  function fold(root, turn, expanded) {
    const key = String(turn)
    const control = root.querySelector('button[data-turn-process="' + key + '"]:disabled')
    if (!control || control.closest('[data-conversation-content]') !== root) return
    // 每次收起前重新检查原生卡片。保留用户手动打开的组和详细显示偏好。
    const eligible = el => el.closest('[data-conversation-content]') === root &&
      !el.hasAttribute('data-group-expanded-mode') &&
      !!el.querySelector('button[data-process-activity][aria-expanded="false"]') &&
      !el.querySelector('[data-message-bubble],[role="alert"],[data-chat-flow-kind="approval"]')
    const targets = [...root.querySelectorAll('[data-step-process][data-chat-turn="' + key + '"]')]
      .filter(el => eligible(el) && !el.style.display)
    if (!targets.length) return
    const zh = (document.documentElement.lang || navigator.language).startsWith('zh')
    const toggle = document.createElement('button')
    toggle.type = 'button'
    toggle.dataset.dshRecovery = key
    toggle.style.cssText = 'color:inherit;background:transparent;border:0;cursor:pointer;font:inherit;font-size:0.9em;padding:4px 8px'
    const hidden = new Set()
    const sync = () => {
      for (const el of targets) {
        if (!expanded.has(key) && eligible(el) && !el.style.display) {
          el.style.display = 'none'
          hidden.add(el)
        } else if (hidden.has(el) && (expanded.has(key) || !eligible(el))) {
          if (el.style.display === 'none') el.style.removeProperty('display')
          hidden.delete(el)
        }
      }
    }
    const observer = new MutationObserver(sync)
    for (const el of targets) observer.observe(el, {
      subtree: true, attributes: true, attributeFilter: ['aria-expanded', 'data-group-expanded-mode'],
    })
    const show = (open) => {
      if (open) expanded.add(key)
      else expanded.delete(key)
      toggle.setAttribute('aria-expanded', String(open))
      toggle.textContent = zh ? (open ? '收起上次过程' : '查看上次过程')
        : (open ? 'Hide earlier steps' : 'Show earlier steps')
      sync()
    }
    toggle.onclick = () => show(!expanded.has(key))
    control.after(toggle)
    show(expanded.has(key))
    return () => {
      observer.disconnect()
      toggle.remove()
      for (const el of hidden) if (el.style.display === 'none') el.style.removeProperty('display')
    }
  }

  // 宿主对 steering 关闭了普通用户消息的装饰插槽。仅给本会话原生行挂临时
  // 展示属性，CSS 生成回执，不改消息文本、复制、点击和宿主的 React 子节点。
  const presenters = new WeakMap()
  function markReceipts(root, sessionId, turn, { keys, nextRows, queueRows }, zh, feedback) {
    const owned = new Set()
    presenters.set(root, owned)
    const attribute = 'data-dsh-receipt'
    let stage
    const localRows = query => [...root.querySelectorAll(query)].filter(row =>
      row.closest('[data-conversation-content]') === root)
    const runningLine = '[data-chat-running]:not([data-holding]):not([aria-hidden="true"])'
    function refresh() {
      if (presenters.get(root) !== owned) return
      // 只有本会话的原生运行行还在时才续用回执。原生视图先结束或重用 DOM 时也清掉旧状态。
      const lines = root.dataset.conversationSession === sessionId ? localRows(runningLine) : []
      const closed = localRows('[data-chat-flow-kind="turn-tail"][data-chat-turn]')
        .some(row => row.dataset.chatTurn === String(turn))
      const live = lines.length === 1 && !closed
      const target = live && feedback.hint ? lines[0].querySelector(':scope > span:last-child') : null
      if (stage && stage !== target) stage.removeAttribute('data-dsh-stage')
      stage = target
      for (const row of localRows('[data-dsh-stage]')) if (row !== stage) row.removeAttribute('data-dsh-stage')
      if (stage?.getAttribute('data-dsh-stage') !== feedback.hint) stage?.setAttribute('data-dsh-stage', feedback.hint)
      const desired = new Map()
      // 队列和待纳入行没有暴露消息 ID。仅在整组均为本人且数量吻合时
      // 标注共同状态，排除尚未被官方确认的本地回显，不按下标猜测身份。
      function group(count, query, label) {
        if (!count) return
        const rows = localRows(query)
        if (rows.length === count) for (const row of rows) desired.set(row, label)
      }
      if (live) {
        group(queueRows, '[data-queue-dock] ul > li:not([data-submission-echo])', zh ? '已排队' : 'Queued')
        group(nextRows, '[data-pending-steering]:not([data-submission-echo])', feedback.receipt)
      }
      if (live && keys.size) for (const row of localRows('[data-chat-node-key]:is([data-chat-flow-kind="steering"],[data-chat-flow-kind="user"],[data-chat-flow-kind="turn-trigger"])')) {
        if (row.dataset.chatTurn === String(turn) && keys.has(row.dataset.chatNodeKey)) {
          desired.set(row, zh ? '已纳入本轮' : 'Included in this turn')
        }
      }
      // 原生列表更新时可能替换带有旧属性的行，清理以会话范围为准，也覆盖新节点。
      for (const row of new Set([...owned, ...localRows('[' + attribute + ']')])) if (!desired.has(row)) {
        row.removeAttribute(attribute)
        owned.delete(row)
      }
      for (const [row, value] of desired) {
        if (row.getAttribute(attribute) !== value) row.setAttribute(attribute, value)
        owned.add(row)
      }
    }
    refresh()
    // 原生列表可折叠、分页或在插槽提交后挂载。避免跟随每个文本增量扫描界面。
    let frame
    const relevant = '[data-chat-running],[data-queue-dock],[data-pending-steering],[data-chat-flow-kind]:is([data-chat-node-key],[data-chat-turn])'
    const touchesRows = node => node.nodeType === 1 && (node.matches(relevant) ||
      node.hasAttribute(attribute) || node.querySelector(relevant))
    const observer = new MutationObserver(records => {
      if (frame !== undefined || !records.some(r => r.type === 'attributes' ||
          r.target.closest?.('[data-queue-dock],[data-chat-running]') ||
          [...r.addedNodes, ...r.removedNodes].some(touchesRows))) return
      frame = requestAnimationFrame(() => { frame = undefined; refresh() })
    })
    observer.observe(root, { childList: true, subtree: true, attributes: true,
      attributeFilter: ['data-chat-node-key', 'data-chat-turn', 'data-chat-flow-kind', 'data-queue-dock',
        'data-pending-steering', 'data-submission-echo', 'data-chat-running', 'data-holding', 'data-conversation-session', 'aria-hidden'] })
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame)
      observer.disconnect()
      // 被复用的会话容器可能已换了装饰器，旧实例不能擦除新实例的状态。
      if (presenters.get(root) !== owned) return
      presenters.delete(root)
      if (stage) stage.removeAttribute('data-dsh-stage')
      for (const row of localRows('[data-dsh-stage]')) row.removeAttribute('data-dsh-stage')
      for (const row of new Set([...owned, ...localRows('[' + attribute + ']')])) row.removeAttribute(attribute)
    }
  }

  const receiptStyle = `
    [data-chat-running]:not([data-holding]) [data-dsh-stage]::after {
      content:attr(data-dsh-stage);font-size:0.9em;font-weight:400;
      color:var(--dsw-alias-label-secondary,currentColor);margin-inline-start:0.45em;
      white-space:nowrap;min-width:0;overflow:hidden;text-overflow:ellipsis;
      pointer-events:none;user-select:none
    }
    [data-pending-steering][data-dsh-receipt]::after {
      color:var(--dsw-alias-label-secondary,currentColor);margin-top:2px;max-width:100%;overflow-wrap:anywhere
    }
    [data-conversation-content]:has([data-chat-running]:not([data-holding]):not([aria-hidden="true"])) [data-dsh-receipt]::after {
      content:attr(data-dsh-receipt);display:block;flex:none;text-align:right;
      align-self:flex-end;color:var(--dsw-alias-label-secondary,currentColor);
      font-size:12px;line-height:18px;user-select:none;pointer-events:none
    }
    [data-chat-flow-kind="steering"][data-dsh-receipt]::after {margin-top:2px}
    [data-queue-dock] [data-dsh-receipt]::after {align-self:center;order:-1}
  `

  // 只使用官方会话投影定位回执，不渲染第二个工具栏。阶段和回执共用一个到期定时器。
  function Receipts({ sessionId, useProjection, useChat, usePending, diagnostics }) {
    const anchor = useRef(null)
    const inbox = useProjection('inbox')
    const chat = useChat(s => s)
    const [, refresh] = useState(0)
    const zh = (document.documentElement.lang || navigator.language).startsWith('zh')
    const pending = usePending(state => state.has(sessionId))
    const previous = useRef()
    const tracked = useRef()
    const currentTurn = useChat(s => s.timeline.turnOrder.at(-1))
    const closed = useChat(s => {
      const latest = s.timeline.turns.get(s.timeline.turnOrder.at(-1))
      return !latest?.start || Boolean(latest.end) || latest.status === 'closed'
    })
    // Chat 的节点索引是稳定的活对象。订阅官方本轮按类型的发布，空文本或同 key 更新也会重算。
    useLayoutEffect(() => {
      if (closed || typeof chat.nodes.turnDataSource !== 'function') return
      let frame
      const changed = () => {
        if (frame === undefined) frame = requestAnimationFrame(() => { frame = undefined; refresh(n => n + 1) })
      }
      const stop = ['user', 'turn-trigger', 'steering', 'tool-call', 'assistant-step', 'assistant']
        .map(kind => chat.nodes.turnDataSource(currentTurn, kind).subscribe(changed))
      changed()
      return () => {
        for (const unsubscribe of stop) unsubscribe()
        if (frame !== undefined) cancelAnimationFrame(frame)
      }
    }, [sessionId, currentTurn, closed, chat.nodes])
    const now = Date.now()
    const prior = tracked.current?.sessionId === sessionId ? tracked.current : undefined
    const plan = closed ? undefined : receiptState(chat, inbox, now, prior)
    const feedback = waitState(chat, plan, previous.current, now, zh, pending)
    useLayoutEffect(() => {
      previous.current = feedback
      if (!plan) {
        tracked.current = undefined
        return
      }
      const ids = new Set(prior?.turn === currentTurn ? prior.ids : [])
      for (const id of plan.steeredIds) ids.add(id)
      while (ids.size > 64) ids.delete(ids.values().next().value)
      tracked.current = { sessionId, turn: currentTurn, ids }
    })
    const turn = feedback?.turn
    const active = plan && (plan.nextRows || plan.queueRows || plan.keys.size || feedback.hint)
    const signature = active && JSON.stringify([plan.nextRows, plan.queueRows, feedback.receipt, feedback.hint, ...plan.keys])
    useLayoutEffect(() => {
      const root = anchor.current?.closest('[data-conversation-content]')
      if (active && root?.dataset.conversationSession === sessionId) return markReceipts(root, sessionId, turn, plan, zh, feedback)
    }, [sessionId, turn, signature, zh])
    const expires = Math.min(plan?.expires ?? Infinity, feedback?.due ?? Infinity)
    useEffect(() => {
      if (!Number.isFinite(expires)) return
      const timer = setTimeout(() => refresh(n => n + 1), Math.max(0, expires - Date.now()))
      return () => clearTimeout(timer)
    }, [expires])
    const trace = useRef()
    useEffect(() => {
      trace.current = createTrace(diagnostics, 'ui', line => console.debug(line))
      trace.current?.('mount')
      return () => trace.current?.('end')
    }, [diagnostics])
    const phase = plan?.nextRows ? 'steering' : plan?.queueRows ? 'queued' : plan?.keys.size ? 'included' : 'clear'
    useEffect(() => { trace.current?.(phase) }, [phase, diagnostics])
    if (!active) return null
    return createElement('span', { ref: anchor, style: { display: 'contents' } },
      createElement('style', null, receiptStyle))
  }

  // 输入区首次可见时短暂显示一次成功提示。回退提示常驻，不读取会话投影或安装增强逻辑。
  let announced = false
  function Notice({ notice }) {
    const anchor = useRef(null)
    const [visible, show] = useState(!notice.ready || !announced)
    useEffect(() => {
      if (!visible || !notice.ready) return
      // 官方引导页会临时禁用应用根节点。等其关闭且窗口可见后再计时。
      const root = anchor.current.closest('#root')
      let timer
      const ready = () => {
        if (timer || document.hidden || root?.inert) return
        observer.disconnect()
        document.removeEventListener('visibilitychange', ready)
        if (announced) return show(false)
        announced = true
        timer = setTimeout(() => show(false), 8000)
      }
      const observer = new MutationObserver(ready)
      if (root) observer.observe(root, { attributes: true, attributeFilter: ['inert'] })
      document.addEventListener('visibilitychange', ready)
      const initial = setTimeout(ready, 250)
      return () => {
        clearTimeout(initial)
        clearTimeout(timer)
        observer.disconnect()
        document.removeEventListener('visibilitychange', ready)
      }
    }, [visible, notice.ready])
    if (!visible) return null
    return createElement('span', {
      ref: anchor, 'data-dsh-compatibility': notice.ready ? 'ready' : 'native', role: 'status', title: notice.title,
      // 空白会话和普通会话都用纵向弹性布局，禁止压缩到小于一行文字。
      style: { display: 'block', flex: '0 0 auto', minHeight: '1.6em', width: 'fit-content',
        margin: '0 auto 6px', fontSize: '0.9em', lineHeight: 1.6, color: 'inherit', borderRadius: '0.45em', padding: '0 6px',
        background: notice.ready ? 'color-mix(in srgb, #16a34a 14%, transparent)' : 'color-mix(in srgb, #e59c26 24%, transparent)',
        maxWidth: 'min(56vw, 33em)', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
    }, version + ' · ' + notice.label)
  }

  function Recovery({ sessionId, useSession, useChat, useMode, useDiagnostics, useProjection, usePending, useConnectionState }) {
    const anchor = useRef(null)
    const saved = useRef()
    const active = useMode(v => v === 'adaptive')
    const diagnostics = useDiagnostics(v => v === true)
    const running = useSession(s => s.running)
    const paused = useConnectionState(isPaused)
    const chat = useChat(s => active && !running ? s : null)
    useEffect(() => {
      const root = anchor.current?.closest('[data-conversation-content]')
      if (!chat || !root || root.dataset.conversationSession !== sessionId) return
      if (saved.current?.id !== sessionId) saved.current = { id: sessionId, expanded: new Set() }
      const cleanups = []
      const refresh = () => {
        for (const dispose of cleanups.splice(0)) dispose()
        for (const turn of recoveredTurns(chat)) {
          const dispose = fold(root, turn, saved.current.expanded)
          if (dispose) cleanups.push(dispose)
        }
      }
      // 会话投影可能先于卡片提交。仅在本会话挂载或完成时同步一次。
      const frame = requestAnimationFrame(refresh)
      return () => {
        cancelAnimationFrame(frame)
        for (const dispose of cleanups) dispose()
      }
    }, [chat, sessionId, paused])
    if (!active || paused) return null
    if (running && useProjection && usePending) return createElement(Receipts, { key: sessionId, sessionId, useProjection, useChat, usePending, diagnostics })
    return createElement('span', { hidden: true, ref: anchor })
  }

  return { inject: ['slots', 'uiSession', 'connection'], apply(ctx, config) {
    const zh = (document.documentElement.lang || navigator.language).startsWith('zh')
    const notice = compatibility(config?.mode?.get?.(), config?.compatibility?.get?.(), zh, version)
    if (!notice) return
    // 新会话还未发送消息时，底栏尚未挂载。使用官方输入区列表独立呈现状态。
    const noticeSlot = 'conversation.input.dock'
    ctx.slots.inject(noticeSlot, () => ctx.slots.register({
      name: noticeSlot, id: 'dsh-desktop-compatibility', order: -10,
    }, () => createElement(Notice, { notice })))
    if (!notice.ready) return
    const slot = 'conversation.composer.dock'
    ctx.slots.inject(slot, () => ctx.slots.register({
      name: slot, id: 'dsh-desktop-progress', order: -10,
      inject: () => ({ hooks: { mode: config.mode, diagnostics: config.diagnostics,
        connectionState: ctx.get('connection').state, pending: ctx.uiSession.pendingInteractions } }),
    }, Recovery))
  } }
}
