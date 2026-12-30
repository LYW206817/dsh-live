import { createHash } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { installDesktop } from './desktop.mjs'

export const name = 'dsh-desktop-progress'
export const inject = ['systemPrompt']

// 按完整发行组合选择渲染器。rc.1 的本地展开版单独保留，不能用于 rc.2。
const renderers = new Map([
  ['0.4.0-rc.1', [
    '06e144a1cec8444a52e6ecf34089c5d969e9e89e19f75074c6129c7ef31026ef',
    'fb508cb4d4df28ef8ebe916c73903e3f4035811b01fdfe44532fc31bebadfc92',
  ]],
  ['0.4.0-rc.2', [
    'd8d4e6783f61f727912cf0df6cd23642040188adce3935451853ee4c95371cd2',
    '4cab599d029b0fdad8b391085a0f9b3fef901b2a6de03d0d172729e4eb40ea6e',
  ]],
])

// 只沿实际启动器解析，不在聊天目录寻找依赖。先确认同一发行版本，再检查模块内容。
async function runtime(host, launcher) {
  let release, variant
  function sameRelease(name) {
    const file = host.resolve('@deepseek-ai/' + name)
    const pkg = JSON.parse(readFileSync(join(dirname(file), '..', 'package.json'), 'utf8'))
    release ??= pkg.version
    if (!renderers.has(release)) throw Error('unsupported')
    if (pkg.version !== release) throw Error('mismatch')
    return file
  }
  function verified(name, hashes) {
    const file = sameRelease(name)
    const client = name.startsWith('dsh-client-ui-')
    const source = readFileSync(client ? join(dirname(file), 'client.js') : file, 'utf8')
    const digest = createHash('sha256').update(source.replaceAll('\r\n', '\n')).digest('hex')
    const index = hashes.indexOf(digest)
    if (index < 0) throw Error('mismatch')
    if (name === 'dsh-client-ui-chat' && variant === 0 && index === 1) {
      const desktop = verified('dsh-desktop-host', ['313130ebcc612e113f991498b03df169b2bebc2cef782aeb74b1ce0e32c1de5a'])
      if (realpathSync(desktop) !== launcher) throw Error('mismatch')
    } else if (hashes.length > 1) {
      variant ??= index
      if (variant !== index || (variant !== 0 && release !== '0.4.0-rc.1')) throw Error('mismatch')
    }
    return client ? index : file
  }
  verified('dsh-agent-loop', [
    'cdaa75fcde86dc1e6b7380862b8d38257114bef24338096434b9c570e4058b6c',
    '46bcde189eaf5ab8ce28517b1fb85280163d9a3ad4938cfb5bf6218910b410fd',
  ])
  verified('dsh-system-prompt', [
    '556fe17b5079a1b2a4f69a6fc9fece7fb3b3ad4c7f9d7d1e4946bd4365aac600',
    'cf838cc65f0e2d08f1fb54a53d2182479fdfa80d392dbad5e8e7eb3cc9803799',
  ])
  verified('dsh-api-session-controller', ['9641023b758beb5c2953a5d097bd849facbd3b8fa0519a53a165053fcdfc5ada'])
  const renderer = verified('dsh-client-ui-chat', renderers.get(release))
  verified('dsh-client-ui-session', ['206a21db278a1b72d62db448a3269423c49ca2144011141e54485139caeb9062'])
  // rc.1 桌面发行包没有留存输入区摘要。该组合仍要求同版本、已核验的 Chat 及两个插槽。
  const conversation = 'dsh-client-ui-conversation'
  if (release === '0.4.0-rc.1' && renderer === 1) {
    const source = readFileSync(join(dirname(sameRelease(conversation)), 'client.js'), 'utf8')
    if (!source.includes('conversation.input.dock') || !source.includes('conversation.composer.dock')) throw Error('mismatch')
  } else {
    const digest = release === '0.4.0-rc.1' ? '35b1769faff40b2a12f1be42a3f94adea6cab73acab75c4d29d4826da0178b32'
      : [
        '47a2b1c12351252ed6944700f9a634c63b887147063f07fd30f59f654a5d8edf',
        '965805a514bf69db6c4bc0bae56fc46155af268d9afb72807e578aac6ec1cc29',
      ][renderer]
    verified(conversation, [digest])
  }
  const guide = verified('dsh-progress-updates', ['aaa135843011d44c5031742a2f92303188d3f772dbfe83ca5431f2cfb9071c9c'])
  const upstream = await import(pathToFileURL(guide))
  if (typeof upstream.apply !== 'function') throw Error('unavailable')
  return { status: release, upstream }
}

async function load() {
  const launcher = realpathSync(process.argv[1])
  const host = createRequire(launcher)
  const info = await runtime(host, launcher).catch(error => ({
    status: ['unsupported', 'mismatch'].includes(error.message) ? error.message : 'unavailable',
  }))
  // 复用官方配置投影传递本次启动的判定。常量受宿主约束，不能由用户配置开启兼容。
  const schema = host('@deepseek-ai/schemastery')
  const z = schema.default ?? schema
  return { ...info, schema: z.object({
    compatibility: z.const(info.status).default(info.status).volatile(),
    diagnostics: z.boolean().default(false).volatile(),
    mode: z.union(['native', 'adaptive']).default('native').volatile(),
  }) }
}

const runtimeInfo = await load().catch(() => undefined)
export const Config = runtimeInfo?.schema
export function apply(ctx, config) {
  if (!runtimeInfo?.upstream) {
    ctx.logger.warn('desktop-progress: unverified host, keeping native presentation and guidance')
    return
  }
  let definition
  runtimeInfo.upstream.apply({ systemPrompt: {
    getSectionOrder: key => ctx.systemPrompt.getSectionOrder(key),
    section: section => { definition = section },
  } })
  if (definition) installDesktop(ctx, () => config.mode.get(), definition, () => config.diagnostics.get())
}
