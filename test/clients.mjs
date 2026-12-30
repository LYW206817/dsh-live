import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { Readable, Writable } from 'node:stream'
import { pathToFileURL } from 'node:url'
import { cli, sandbox } from './host.mjs'

// SDK 和服务来自同一套固定版本的 DSH。另一端直接读 JSON-RPC，避免只测试 SDK 内部互通。
const acp = createRequire(cli).resolve('@deepseek-ai/dsh-acp')
const sdk = await import(pathToFileURL(createRequire(acp).resolve('@agentclientprotocol/sdk')))
const anonymous = { protocolVersion: 1, clientCapabilities: {} }
const editor = {
  protocolVersion: 1, clientInfo: { name: 'fixture-editor', version: '1' },
  clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: true },
  _meta: { 'example.org/unknown': true },
}
const chat = {
  protocolVersion: 1, clientInfo: { name: 'fixture-chat', version: '2' },
  clientCapabilities: { elicitation: { form: {} } },
}

async function withSdk(lab, mode, guidance, run) {
  const child = lab.launch(mode, guidance)
  child.stderr.pipe(process.stderr, { end: false })
  const done = once(child, 'close')
  const events = []
  const app = sdk.client({ name: 'fixture' })
    .onNotification(sdk.methods.client.session.update, ({ params }) => { events.push(params) })
    .onRequest(sdk.methods.client.session.requestPermission, ({ params }) => {
      events.push(params)
      return { outcome: { outcome: 'selected', optionId: 'allow-once' } }
    })
  const conn = app.connect(sdk.ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout)))
  // SDK 若丢弃了无法解析的通知，后续的严格顺序断言也会失败。
  const timer = setTimeout(() => child.kill(), 30000)
  try {
    await run((method, params) => conn.agent.request(method, params), () => events.splice(0))
  } finally {
    child.stdin.end()
    try {
      const [code] = await done
      assert.equal(code, 0)
    } finally {
      clearTimeout(timer)
      conn.close()
    }
  }
}

async function withRaw(lab, mode, guidance, run) {
  const c = lab.connect(mode, guidance)
  c.decision = 'allow-once'
  try {
    await run((method, params) => c.rpc(method, params), () => c.packets.splice(0)
      .filter(p => p.method).map(p => p.params))
  } finally { await c.close() }
}

// 两种前端分别按收到顺序直接追加，或依据 messageId 分组。工具事件不可被正文越过。
function check(events, id, key, mode) {
  const sequence = [], groups = new Map()
  let flat = '', call, permissionSeen = false, chunks = 0
  for (const event of events) {
    assert.equal(event.sessionId, id)
    const u = event.update
    if (!u) {
      assert.ok(call && !permissionSeen)
      assert.equal(event.toolCall.toolCallId, call)
      assert.deepEqual(event.options.map(o => o.kind), ['allow_once', 'reject_once'])
      permissionSeen = true
      sequence.push('permission')
    } else if (u.sessionUpdate === 'agent_message_chunk') {
      assert.ok(!call)
      assert.equal(u.content.type, 'text')
      assert.ok(u.messageId && u.content.text)
      flat += u.content.text
      chunks++
      if (!groups.has(u.messageId)) {
        groups.set(u.messageId, '')
        sequence.push('text')
      }
      assert.equal([...groups.keys()].at(-1), u.messageId)
      assert.equal(sequence.at(-1), 'text')
      groups.set(u.messageId, groups.get(u.messageId) + u.content.text)
    } else if (u.sessionUpdate === 'tool_call') {
      assert.ok(!call && u.toolCallId)
      assert.equal(u.status, 'in_progress')
      call = u.toolCallId
      sequence.push('tool')
    } else {
      assert.equal(u.sessionUpdate, 'tool_call_update')
      assert.ok(permissionSeen)
      assert.equal(u.toolCallId, call)
      assert.equal(u.status, 'completed')
      call = undefined
      permissionSeen = false
      sequence.push('done')
    }
  }
  const tool = ['tool', 'permission', 'done']
  const progress = key === 'progress'
  const parts = progress ? ['检查样例。', '样例通过，复核结果。', '复核完成。'] : ['完成。']
  assert.deepEqual(sequence, progress ? ['text', ...tool, 'text', ...tool, 'text'] : [...tool, 'text'])
  assert.deepEqual([...groups.values()], parts)
  assert.equal(flat, parts.join(''))
  if (mode === 'patched' && progress) assert.ok(chunks > parts.length, 'expected live deltas')
}

const lab = sandbox()
try {
  for (const [transport, init] of [[withRaw, anonymous], [withSdk, editor], [withSdk, chat]]) {
    let baseline
    for (const [mode, guidance] of [['official'], ['patched'], ['patched', 'adaptive']]) {
      await transport(lab, mode, guidance, async (rpc, take) => {
        const caps = await rpc('initialize', init)
        baseline ??= caps
        assert.deepEqual(caps, baseline)
        for (const key of ['progress', 'quiet-tool']) {
          const { sessionId } = await rpc('session/new', { cwd: lab.cwd, mcpServers: [] })
          take()
          const result = await rpc('session/prompt', { sessionId, prompt: [{ type: 'text', text: key }] })
          assert.equal(result.stopReason, 'end_turn')
          check(take(), sessionId, key, mode)
          await rpc('session/close', { sessionId })
        }
      })
      console.log(init.clientInfo?.name ?? 'anonymous raw', mode, guidance ?? 'native', 'progress + tool-only OK')
    }
  }
} finally { lab.cleanup() }
