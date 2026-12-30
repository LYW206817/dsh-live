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
