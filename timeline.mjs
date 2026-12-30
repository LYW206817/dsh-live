// ACP v1 的 plan 是整张清单。只映射公开任务标题、优先级和状态；没有等价的
// 暂停/阻塞状态，保守映射为待处理。绝不转发正文以外的历史、备注或报告。
export function planEntries(tasks) {
  if (!Array.isArray(tasks) || tasks.length > 512) return
  const entries = []
  const byId = new Map(tasks.filter(task => task?.id != null).map(task => [task.id, task]))
  for (const task of tasks) {
    if (task?.status === 'retired') continue
    if (typeof task?.title !== 'string' || !task.title.trim() || task.title.length > 512 ||
        !['done', 'active', 'pending', 'paused', 'blocked'].includes(task.status)) return
    const status = task.status === 'done' ? 'completed' : task.status === 'active' ? 'in_progress' : 'pending'
    // 优先级沿父任务继承，异常的循环引用不得阻塞通知队列。
    let parent = task
    for (let depth = 0; parent && parent.priority == null && parent.parent != null; depth++) {
      if (depth >= tasks.length) return
      parent = byId.get(parent.parent)
    }
    const value = parent?.priority
    const priority = ['P0', 'P1'].includes(value) ? 'high' : value === 'P3' ? 'low' : 'medium'
    entries.push({ content: task.title, priority, status })
  }
  return entries
}

// 每个已认领的前台轮次单独持有，按官方调用 ID 关联。只在完成卡片已写出后
// 发送计划。并行工具可能反序结束，旧树不得覆盖更新的快照。
export class TimelinePlan {
  #calls = new Map()
  #closed = false
  #trees = new Map()
  #sequence = -1
  #latest = 0
  #published = 0
  #last = '[]'

  constructor(sessionId, turn) {
    this.sessionId = sessionId
    this.turn = turn
  }

  event({ type, data, seq }) {
    if (type === 'turn/end' && data?.turn === this.turn) this.#closed = true
    if (this.#closed) return
    if (type === 'tool/call' && data.turn === this.turn &&
        ['timeline_tasks', 'timeline_tree'].includes(data.name) && typeof data.callId === 'string') {
      if (!this.#calls.has(data.callId)) this.#calls.set(data.callId, { tool: data.name })
    } else if (['plugin:timeline/tree', 'plugin:timeline/select'].includes(type) &&
        data?.version === 1 && data.sessionId === this.sessionId) {
      const call = this.#calls.get(data.callId)
      if (!call || call.order) return
      if (Number.isSafeInteger(seq)) {
        if (seq <= this.#sequence) return
        this.#sequence = seq
      }
      if (type === 'plugin:timeline/select') {
        if (call.tool !== 'timeline_tree' || typeof data.treeId !== 'string') return
        // 只重用本轮通过成功校验的公开快照。未见过的树清空旧计划，不回读历史。
        call.selection = data.treeId
      } else {
        call.entries = planEntries(data.tree?.tasks)
        call.treeId = data.tree?.id
      }
      call.order = ++this.#latest
    } else if (type === 'tool/result' && data.turn === this.turn) {
      const call = this.#calls.get(data.message?.toolCallId)
      if (call) call.success = !data.message.isError
    }
  }

  finish({ status, toolCallId }) {
    const call = this.#calls.get(toolCallId)
    this.#calls.delete(toolCallId)
    if (status !== 'completed' || !call?.success || !call.order) return
    // 分树版本与全局显示顺序分开。背压下，较晚写完的卡片仍可更新其树的缓存。
    if (call.selection !== undefined) call.entries = this.#trees.get(call.selection)?.entries ?? []
    if (!call.entries) return
    if (typeof call.treeId === 'string' && (this.#trees.get(call.treeId)?.order ?? 0) < call.order) {
      this.#trees.delete(call.treeId)
      this.#trees.set(call.treeId, { order: call.order, entries: call.entries })
      if (this.#trees.size > 8) this.#trees.delete(this.#trees.keys().next().value)
    }
    if (call.order <= this.#published) return
    this.#published = call.order
    const key = JSON.stringify(call.entries)
    if (key === this.#last) return
    this.#last = key
    return { jsonrpc: '2.0', method: 'session/update', params: {
      sessionId: this.sessionId, update: { sessionUpdate: 'plan', entries: call.entries },
    } }
  }
}
