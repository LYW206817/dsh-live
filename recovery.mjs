// 仅信任桌面控制器发来的本人输入。原生的空内容“重试”和普通文字使用不同的来源。
export function isLocalInput(source) {
  return (source?.kind === 'user' || source?.kind === 'retry') &&
    typeof source.rpcId === 'string' && !!source.rpcId &&
    (source.principal === undefined || source.principal?.kind === 'owner')
}

// 本人需明确继续相邻的任务，不把访客留言或其他任务的成功当作恢复。
export function recoveredTurns({ timeline, locations, nodes }) {
  const matched = []
  function opening(turn) {
    const inputs = locations.getTurn(turn).map(k => nodes.get(k))
      .filter(n => n?.kind === 'user' || n?.kind === 'steering' || n?.kind === 'turn-trigger')
    if (inputs.length !== 1) return
    const [node] = inputs
    if (!isLocalInput(node.data?.source)) return
    if (node.kind === 'user' && node.data.source.kind === 'user' && node.data.content?.length) return node.data.content
    if (node.kind === 'turn-trigger' && node.data.source.kind === 'retry' && node.data.content?.length === 0) return []
  }
  for (const id of timeline.turnOrder) {
    if (!Number.isSafeInteger(id)) continue
    const prev = timeline.turns.get(id - 1)
    const next = timeline.turns.get(id)
    if (!prev?.start || prev.status !== 'closed' ||
        !['aborted', 'interrupted', 'error'].includes(prev.end?.data.reason.kind) ||
        !next?.start || next.status !== 'closed' || next.end?.data.reason.kind !== 'completed') continue
    // rc.2 的分叉标记不再代表正文是最后一项。核对宿主最后一步与关闭正文，
    // 排除工具前言、空白、重试后空步骤及缺少投影的记录，存疑时保留原卡片。
    const tail = next.data.get('turn-tail')
    const last = next.steps?.at(-1)?.data?.get('assistant-step')
    const seq = tail?.closing?.finalNode?.seq
    if (!Number.isSafeInteger(seq) || tail.branchUnavailable !== false || last?.finalNode?.seq !== seq ||
        !last.blocks?.some(b => b.kind === 'text' && b.text?.trim()) ||
        last.blocks.some(b => b.kind === 'tool-call') || !opening(id - 1)) continue
    const content = opening(id)
    if (!content) continue
    if (!content.length || (content.length === 1 && content[0].type === 'text' &&
        /^(?:继续|接着做|重试|continue|resume|retry)[。.!！]?$/iu.test(content[0].text.trim()))) matched.push(id - 1)
  }
  return matched
}
