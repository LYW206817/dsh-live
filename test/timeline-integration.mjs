import { basename, join, resolve } from 'node:path'
import { copyFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { sandbox } from './host.mjs'

const lab = sandbox()
try {
  const archive = process.argv[3] && resolve(process.argv[3])
  if (archive) {
    copyFileSync(archive, join(lab.cwd, basename(archive)))
    lab.run('plugin', '--profile', 'stream-test', 'add', './' + basename(archive))
    console.log('Testing installed bundle', basename(archive))
  }
  for (const mode of ['adaptive', 'native']) {
    const client = lab.connect(archive ? 'timeline-installed' : 'timeline', mode)
    try {
      await client.rpc('initialize', { protocolVersion: 1, clientCapabilities: {} })
      const id = await client.create()
      const result = await client.prompt(id, 'timeline-test')
      const updates = client.packets.filter(p => p.method === 'session/update' && p.params.sessionId === id)
        .map(p => p.params.update)
      const plans = updates.filter(u => u.sessionUpdate === 'plan')
      const completed = updates.filter(u => u.sessionUpdate === 'tool_call_update' && u.status === 'completed')
      console.log(mode, result.stopReason, 'completed', completed.length, 'plans', plans.length)
      assert.equal(result.stopReason, 'end_turn')
      assert.equal(completed.length, 3)
      assert.deepEqual(plans.map(p => p.entries), mode === 'adaptive' ? ['in_progress', 'completed'].map(status => [
        { content: '复核样本', status, priority: 'medium' },
      ]) : [])
      const body = updates.filter(u => u.sessionUpdate === 'agent_message_chunk').map(u => u.content.text).join('')
      assert.equal(body, '样本正确')
      assert.ok(!JSON.stringify(plans).includes('PRIVATE'))
      // 同一连接同一会话内保留客户端清单。第三轮选中已存在但本轮未缓存的树。
      const turn = async prompt => {
        const offset = client.packets.length
        assert.equal((await client.prompt(id, prompt)).stopReason, 'end_turn')
        return client.packets.slice(offset).filter(p => p.method === 'session/update' && p.params.sessionId === id)
          .map(p => p.params.update)
      }
      const nextTree = await turn('timeline-test-second')
      const nextPlan = nextTree.filter(u => u.sessionUpdate === 'plan').at(-1)
      assert.equal(nextPlan?.entries[0].content, mode === 'adaptive' ? 'timeline-test-second' : undefined)
      for (const expectedPlans of [mode === 'adaptive' ? [[]] : [], []]) {
        const revisit = await turn('timeline-revisit')
        assert.equal(revisit.filter(u => u.sessionUpdate === 'tool_call_update' && u.status === 'completed').length, 1)
        assert.equal(revisit.filter(u => u.sessionUpdate === 'agent_message_chunk').map(u => u.content.text).join(''), 'selected-old-tree')
        assert.deepEqual(revisit.filter(u => u.sessionUpdate === 'plan').map(u => u.entries), expectedPlans)
        if (expectedPlans.length) assert.equal(revisit[revisit.findIndex(u => u.sessionUpdate === 'plan') - 1].status, 'completed')
      }
      console.log(mode, 'cross-turn plan and repeated selection OK')
      // 恢复同一会话不会重播已显示的计划。客户端状态未知，第一次清空必须上报。
      const restoredPlan = await turn('timeline-test')
      assert.equal(restoredPlan.filter(u => u.sessionUpdate === 'plan').length, mode === 'adaptive' ? 2 : 0)
      await client.rpc('session/close', { sessionId: id })
      await client.rpc('session/resume', { sessionId: id, ...client.workspace })
      const afterResume = await turn('timeline-revisit')
      assert.deepEqual(afterResume.filter(u => u.sessionUpdate === 'plan').map(u => u.entries), mode === 'adaptive' ? [[]] : [])
      const repeatAfterResume = await turn('timeline-revisit')
      assert.ok(!repeatAfterResume.some(u => u.sessionUpdate === 'plan'))
      console.log(mode, 'resumed-session plan clear and deduplication OK')
      const clock = await client.create()
      assert.equal((await client.prompt(clock, 'timeline-clock')).stopReason, 'end_turn')
      const events = client.packets.filter(p => p.method === 'session/update' && p.params.sessionId === clock)
        .map(p => p.params.update)
      const resultText = events.filter(u => u.sessionUpdate === 'agent_message_chunk').map(u => u.content.text).join('')
      console.log(mode, resultText)
      assert.equal(resultText, 'checkpoint-8')
      assert.ok(!events.some(u => u.sessionUpdate === 'plan'))
    } finally { await client.close() }
  }
} finally { lab.cleanup() }
