import assert from 'node:assert/strict'
import { createInterface } from 'node:readline'

const prefix = '[dsh-progress] '
const phases = new Set(['ready', 'original', 'checkpoint', 'blocked', 'recovery', 'public', 'tool',
  'mount', 'waiting', 'preparing', 'generating', 'returned', 'pending', 'queued', 'steering',
  'included', 'attention', 'clear', 'end'])

// 宿主的 stderr 可能在任意字节处分片。只在测试断言阶段解析，便于失败时正常清理子进程。
export function collectDiagnostics(stream) {
  const records = []
  createInterface({ input: stream }).on('line', line => {
    if (line.startsWith(prefix)) records.push(line)
  })
  return records
}

export function checkedEvents(records, surface) {
  return records.map(line => {
    assert.ok(line.startsWith(prefix))
    const entry = JSON.parse(line.slice(prefix.length))
    assert.deepEqual(Object.keys(entry).sort(), ['elapsedMs', 'event', 'previousMs', 'surface'])
    assert.equal(entry.surface, surface)
    assert.ok(phases.has(entry.event))
    for (const ms of [entry.elapsedMs, entry.previousMs]) assert.ok(Number.isSafeInteger(ms) && ms >= 0)
    return entry.event
  })
}
