import { randomUUID } from 'node:crypto'

// 按 UTF-16 单元计，超限的整个增量都留到提交，避免切断代理对。
export const LIMIT = 128 * 1024
const INTERRUPTED = '\n\n[Preview interrupted / 预览已中断]\n\n'

function notification(sessionId, messageId, text) {
  return {
    jsonrpc: '2.0', method: 'session/update',
    params: { sessionId, update: {
      sessionUpdate: 'agent_message_chunk', messageId, content: { type: 'text', text },
    } },
  }
}

// 所有 ACP 响应、通知、权限请求以及预览共用同一个串行出口。
// 写入成功只代表本地传输层接收，ACP 通知没有客户端确认。
export class OutputQueue {
  #tail = Promise.resolve()

  constructor(write, warn) {
    this.write = write
    this.warn = warn
  }

  enqueue(task) {
    const delivery = this.#tail.then(task)
    this.#tail = delivery.catch(() => this.warn('acp-stream: output write failed'))
    return delivery
  }

  official(packet, live) {
    return this.enqueue(async () => {
      const next = live ? await live.reconcile(packet) : packet
      if (next) await this.write(next)
    })
  }

  idle() { return this.#tail }
}

class Preview {
  #index
  #reasoning = new Set()
  #timer
  #busy = false
  #paused = false
  #closed = false
  #size = 0
  #draft = ''
  sent = ''
  next = 0
  id = randomUUID()

  constructor(sessionId, attemptId, queue, assembler) {
    this.sessionId = sessionId
    this.attemptId = attemptId
    this.queue = queue
    this.assembler = assembler
  }

  // 仅把第一个确定的公开文本块交给宿主组装器。跳过推理，
  // 到图像、工具或下一块时停止，保留后续官方更新的原始顺序。
  push(chunk) {
    if (this.#paused || this.#closed || chunk.type === 'usage') return
    if (chunk.type === 'finish') return this.pause()
    const index = chunk.index
    if (!Number.isSafeInteger(index) || index < 0) return this.pause()
    const type = chunk.type === 'block-start' ? chunk.blockType
      : chunk.type === 'block-end' ? chunk.block.type
      : chunk.type === 'text-delta' ? 'text'
      : chunk.type === 'reasoning-delta' ? 'reasoning' : undefined
    if (type === 'reasoning' && this.#index === undefined && this.#reasoning.size < 128) {
      this.#reasoning.add(index)
      return
    }
    if (type !== 'text' || this.#reasoning.has(index)) return this.pause()
    this.#index ??= index
    if (index !== this.#index) return this.pause()
    if (chunk.type === 'block-end') return this.pause()
    if (chunk.type === 'text-delta') {
      this.#size += chunk.text.length
      if (this.#size > LIMIT) return this.pause()
    }
    this.assembler.push(chunk)
    if (chunk.type !== 'text-delta' || !chunk.text) return
    this.#draft = this.assembler.blocks()[0].text
    this.#schedule()
  }

  // 首包立即排队。慢消费者最多占用一个在途写入和一份合并草稿。
  #schedule() {
    if (this.#busy || this.#closed || this.#draft.length <= this.sent.length) return
    this.#busy = true
    const flush = () => {
      this.queue.enqueue(async () => {
        if (this.#closed) return
        const draft = this.#draft
        try {
          await this.queue.write(notification(this.sessionId, this.id, draft.slice(this.sent.length)))
          this.sent = draft
        } catch (error) {
          this.close()
          throw error
        }
        this.#busy = false
        this.#schedule()
      })
    }
    if (!this.sent) flush()
    else this.#timer = setTimeout(flush, 12)
  }

  pause() { this.#paused = true }

  close() {
    clearTimeout(this.#timer)
    this.#closed = true
    this.assembler = undefined
    this.#draft = ''
  }

  interrupt() {
    this.close()
    this.queue.enqueue(async () => {
      if (this.sent) await this.queue.write(notification(this.sessionId, this.id, INTERRUPTED))
    })
  }
}

function isPublic(block) {
  return block.type === 'image' || (block.type === 'text' && block.text.length > 0)
}

export class LiveSession {
  #turn
  #step
  #revision = 0
  #seq = -1
  #active
  #pending
  #barriers = 0

  constructor(id, queue, BlockAssembler) {
    this.id = id
    this.queue = queue
    this.BlockAssembler = BlockAssembler
  }

  stop() {
    this.#active?.interrupt()
    this.#active = undefined
    this.#step = undefined
  }

  // 图片读取失败可能导致官方整批更新都未发出。仅在官方已排空本轮
  // 且没有正在运行的新轮次时，释放缺失通知留下的正文和计数。
  drained() {
    if (this.#turn !== undefined) return
    this.#pending?.active.interrupt()
    this.#pending = undefined
    this.#barriers = 0
  }

  frame(frame) {
    if (!Number.isSafeInteger(frame.revision) || frame.revision <= this.#revision) return
    const gap = frame.revision !== this.#revision + 1
    this.#revision = frame.revision
    if (frame.type === 'start') {
      if (this.#step === undefined || frame.turn !== this.#turn || frame.step !== this.#step) return
      this.#active?.interrupt()
      this.#active = undefined
      // 上一步的官方异步图像或工具结果尚未出队时不抢先发下一步。
      if (!this.#barriers && !this.#pending) {
        this.#active = new Preview(this.id, frame.attemptId, this.queue, new this.BlockAssembler())
      }
      return
    }
    const active = this.#active
    if (!active || frame.attemptId !== active.attemptId) return
    if (frame.type === 'end') {
      // 正常提交先到 session/event，留在此处的尝试没有可匹配的提交。
      active.interrupt()
      this.#active = undefined
      return
    }
    if (gap || frame.type !== 'chunk' || frame.index !== active.next++) return active.pause()
    active.push(frame.chunk)
  }

  event({ type, data, seq }) {
    if (!Number.isSafeInteger(seq) || seq <= this.#seq) return
    this.#seq = seq
    if (type === 'turn/start') {
      this.stop()
      this.#turn = data.turn
    } else if (type === 'tool/call' || type === 'tool/result') {
      this.#barriers++
    } else if (type === 'assistant/message') {
      this.#commit(data)
    } else if (this.#turn !== undefined && data?.turn === this.#turn) {
      if (type === 'step/start') {
        this.stop()
        this.#step = data.step
      } else if (type === 'turn/end') {
        this.stop()
        this.#turn = undefined
      } else if (data.step === this.#step) {
        if (type === 'step/end') this.stop()
        if (type === 'assistant/attempt') {
          this.#active?.interrupt()
          this.#active = undefined
        }
      }
    }
  }

  #commit({ turn, step, message }) {
    // 与锁定版本的 assistantUpdates 对齐。即使本次未预览，也要等
    // 这条消息的全部异步块到齐，才能允许后续步骤预览。
    const { id, content } = message
    const remaining = content.filter(b => isPublic(b) || (b.type === 'reasoning' && b.text)).length
    this.#barriers += remaining
    if (turn !== this.#turn || step !== this.#step) return
    const active = this.#active
    this.#active = undefined
    this.#step = undefined
    if (!active) return
    const first = content.find(isPublic)
    if (first?.type !== 'text') return active.interrupt()
    active.close()
    this.#pending = { active, id, first: first.text, remaining, consumed: false }
  }

  async #separate(active, packet) {
    this.#pending = undefined
    if (active.sent) await this.queue.write(notification(this.id, active.id, INTERRUPTED))
    return packet
  }

  // 在同一输出队列内读 sent，此时在途写入已成功或失败。只扣第一个
  // 正文块，绝不把后面的图像、正文或同会话另一条消息拼进来比较。
  async reconcile(packet) {
    const update = packet.params.update
    const ordered = ['agent_message_chunk', 'agent_thought_chunk', 'tool_call', 'tool_call_update']
    if (!ordered.includes(update.sessionUpdate)) return packet
    this.#barriers = Math.max(0, this.#barriers - 1)
    const pending = this.#pending
    if (!pending) return packet
    // 后台轮次没有 prompt 响应。官方在同一 outputTail 上整批转换并按序
    // 发送，越过本条消息意味着转换已失败，先分隔旧预览再显示下一条。
    if (pending.id !== update.messageId) {
      this.#barriers = Math.max(0, this.#barriers - pending.remaining)
      return this.#separate(pending.active, packet)
    }
    if (--pending.remaining === 0) this.#pending = undefined
    const { active, first } = pending
    if (!active.sent) return packet
    if (!first.startsWith(active.sent)) {
      return this.#separate(active, packet)
    }
    let content = update.content
    if (!pending.consumed && update.sessionUpdate === 'agent_message_chunk') {
      pending.consumed = true
      if (content.type !== 'text' || content.text !== first) {
        return this.#separate(active, packet)
      }
      if (first === active.sent) return undefined
      content = { ...content, text: first.slice(active.sent.length) }
    }
    return { ...packet, params: { ...packet.params,
      update: { ...update, content, messageId: active.id } } }
  }
}
