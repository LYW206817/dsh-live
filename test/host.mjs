import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync, mkdirSync, realpathSync, readFileSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { once, EventEmitter } from 'node:events'
import { fileURLToPath } from 'node:url'

const bin = process.argv[2] ?? process.env.DSH_BIN
if (!bin) throw Error('Pass the DSH CLI path after -- or set DSH_BIN to @deepseek-ai/dsh/lib/bin.js')
export const cli = realpathSync(resolve(bin))
const profile = ['--profile', 'stream-test']
const patch = fileURLToPath(new URL('../cordis.patch.yml', import.meta.url))
const mock = new URL('./mock.mjs', import.meta.url).href

export function sandbox() {
  const cwd = mkdtempSync(join(tmpdir(), 'dsh-stream-'))
  const env = { HOME: cwd, USERPROFILE: cwd, DSH_HOME: join(cwd, 'home'),
    APPDATA: join(cwd, 'roaming'), LOCALAPPDATA: join(cwd, 'local'), TEMP: cwd, TMP: cwd,
    XDG_CONFIG_HOME: join(cwd, 'config'), XDG_CACHE_HOME: join(cwd, 'cache'),
    npm_config_offline: 'true', npm_config_ignore_scripts: 'true', CI: 'true' }
  for (const key of ['PATH', 'PATHEXT', 'SystemRoot', 'COMSPEC', 'WINDIR', 'ProgramFiles']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  for (const path of [env.APPDATA, env.LOCALAPPDATA]) mkdirSync(path)
  const overlay = join(cwd, 'offline.yml')
  // 仅篡改临时副本里的期望值，不更改安装包或官方库。
  const mismatch = join(cwd, 'cordis.patch.yml')
  copyFileSync(patch, mismatch)
  for (const name of ['live-text.mjs', 'bridge.mjs', 'timeline.mjs', 'progress.mjs']) {
    copyFileSync(new URL('../' + name, import.meta.url), join(cwd, name))
  }
  const src = readFileSync(new URL('../entry.mjs', import.meta.url), 'utf8')
  writeFileSync(join(cwd, 'entry.mjs'), src.replace(/[0-9a-f]{64}/g, '0'.repeat(64)))
  const guide = join(cwd, 'guide-drift')
  mkdirSync(guide)
  for (const name of ['cordis.patch.yml', 'live-text.mjs', 'bridge.mjs', 'timeline.mjs', 'progress.mjs']) {
    copyFileSync(join(cwd, name), join(guide, name))
  }
  writeFileSync(join(guide, 'entry.mjs'), src.replace(/aaa13584[0-9a-f]{56}/, '0'.repeat(64)))
  const disabled = ['llm-deepseek', 'llm-deepseek-account', 'llm-pi-ai', 'deepseek-account', 'cli-account']
  writeFileSync(overlay, disabled.map(id => '- id: ' + id + '\n  disabled: true\n').join('') +
    '- id: acp\n  config:\n    provider: offline\n    model: mock\n- insert:\n    - id: offline-fixture\n      name: ' + JSON.stringify(mock) + '\n')
  const run = (...args) => execFileSync(process.execPath, [cli, ...args], {
    cwd, env, windowsHide: true, encoding: 'utf8', timeout: 60000,
  })
  const cleanup = () => rmSync(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
  try {
    run(...profile, '--from-default-profile', 'acp', '--dump-config')
  } catch (error) {
    cleanup()
    throw error
  }
  return {
    cwd, run, cleanup,
    connect(mode, progress) { return new Client(this.launch(mode, progress), cwd) },
    launch(mode = 'patched', progress) {
      const args = [cli, ...profile]
      if (mode === 'patched' || mode === 'off') args.push('--patch', patch)
      if (mode === 'mismatch') args.push('--patch', mismatch)
      if (mode === 'guide-drift') args.push('--patch', join(guide, 'cordis.patch.yml'))
      if (mode === 'timeline' || mode === 'timeline-installed') {
        const timeline = join(cwd, 'timeline.yml')
        writeFileSync(timeline, '- insert:\n    - id: timeline-experimental\n      name: "@deepseek-ai/dsh-timeline"\n      config:\n        allowTodo: false\n        reminderIterations: 8\n        reportsEnabled: false\n')
        if (mode === 'timeline') args.push('--patch', patch)
        args.push('--patch', timeline)
      }
      args.push('--patch', overlay)
      return spawn(process.execPath, args, { cwd, windowsHide: true,
        env: { ...env, DSH_ACP_STREAM: mode === 'off' ? '0' : '1',
          ...progress === undefined ? {} : { DSH_ACP_PROGRESS: progress } } })
    },
  }
}

class Client extends EventEmitter {
  packets = []
  counter = 0
  decision = 'reject-once'
  constructor(child, cwd) {
    super()
    this.child = child
    this.workspace = { cwd, mcpServers: [] }
    this.done = once(child, 'close')
    child.stderr.on('data', bytes => process.stderr.write(bytes))
    createInterface({ input: child.stdout }).on('line', line => {
      const p = JSON.parse(line)
      this.packets.push(p)
      if (p.method === 'session/request_permission') {
        this.send({ id: p.id, result: { outcome: { outcome: 'selected', optionId: this.decision } } })
      }
      this.emit('packet', p)
    })
    child.on('close', () => this.emit('packet', null))
  }

  send(fields) {
    this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...fields }) + '\n')
  }

  wait(match, timeout = 20000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.off('packet', check); reject(Error('ACP timeout')) }, timeout)
      const check = p => {
        if (p && !match(p)) return
        clearTimeout(timer)
        this.off('packet', check)
        if (!p || p.error) reject(Error(JSON.stringify(p?.error ?? 'ACP exited')))
        else resolve(p)
      }
      this.on('packet', check)
    })
  }

  async rpc(method, params) {
    const id = ++this.counter
    // 冷启动包含 DSH 模块加载。仅为 initialize 单独留出预算，正文时延断言保持不变。
    const result = this.wait(p => !p.method && p.id === id, method === 'initialize' ? 60000 : 20000)
    this.send({ id, method, params })
    return (await result).result
  }

  async create() {
    return (await this.rpc('session/new', this.workspace)).sessionId
  }

  prompt(sessionId, text) {
    return this.rpc('session/prompt', { sessionId, prompt: [{ type: 'text', text }] })
  }

  async close() {
    this.child.stdin.end()
    const timer = setTimeout(() => this.child.kill(), 12000)
    const [code] = await this.done
    clearTimeout(timer)
    if (code !== 0) throw Error('ACP exit code ' + code)
  }
}
