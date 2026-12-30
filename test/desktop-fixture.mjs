// 只由隔离的桌面测试进程加载。真实界面发送输入，宿主用测试会话 ID 取消首轮。
export const inject = ['workspaceRegistry', 'sessionController']
export async function apply(ctx) {
  const space = await ctx.workspaceRegistry.create(process.cwd())
  const { sessionId } = await ctx.sessionController.commands.create({ workspaceId: space.id, agentPreset: 'standard' })
  let queued, count = 0
  const cancel = async m => {
    if (m?.type === 'queue-fixture') {
      const requestId = 'fixture-follow-' + ++count
      await ctx.sessionController.commands.prompt({ sessionId, requestId, mode: 'queue',
        content: [{ type: 'text', text: count === 1 ? 'first-follow' : 'follow' }] }, { kind: 'user', rpcId: requestId })
    }
    if (m?.type === 'steer-fixture') {
      await ctx.sessionController.commands.updateQueue({ sessionId, itemId: queued, action: { kind: 'steer' } })
    }
    if (m?.type === 'cancel-fixture') ctx.sessionController.commands.cancel({ sessionId })
  }
  process.on('message', cancel)
  ctx.effect(() => () => process.off('message', cancel))
  ctx.on('session/event', (_session, event) => {
    if (event.type === 'agent/inbox/spliced' && event.data.target === 'next-turn' && event.data.inserted.length) {
      queued = event.data.inserted[0].id
    }
    if (event.type !== 'system/message') return
    const text = event.data.message.content.map(b => b.text).join('')
    process.send?.({ type: 'test-guidance', suppressed: text.includes('Quiet phase.') || text.includes('skip the preamble'),
      blocked: text.includes('If this is a blocking failure'),
      stock: text.includes('Send the user a 1–2 sentence update') })
  })
}
