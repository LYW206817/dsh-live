import { createHash } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { applyBridge } from './bridge.mjs'
import { progressOptions, retireInactiveProgress } from './progress.mjs'

// 仅沿实际启动器解析宿主依赖。不能从会话工作目录动态导入同名包。
const host = createRequire(realpathSync(process.argv[1]))
const entry = host.resolve('@deepseek-ai/dsh-acp')
const acp = await import(pathToFileURL(entry))
export const { name, inject, Config } = acp

function version(file) {
  try {
    return JSON.parse(readFileSync(join(dirname(file), '..', 'package.json'), 'utf8')).version
  } catch { return undefined }
}

// 两版 ACP、引擎和正文组装器内容一致，版本仍必须逐一匹配当前 ACP 包。
const release = version(entry)
const supported = ['0.4.0-rc.1', '0.4.0-rc.2'].includes(release)
function matches(file, digest) {
  return supported && version(file) === release &&
    createHash('sha256').update(readFileSync(file, 'utf8').replaceAll('\r\n', '\n')).digest('hex') === digest
}

async function resolveRuntime() {
  const fromAcp = createRequire(entry)
  const llm = fromAcp.resolve('@deepseek-ai/dsh-llm')
  const loop = host.resolve('@deepseek-ai/dsh-agent-loop')
  const sdk = fromAcp.resolve('@agentclientprotocol/sdk')
  if (version(sdk) !== '1.4.0' ||
      !matches(loop, 'cdaa75fcde86dc1e6b7380862b8d38257114bef24338096434b9c570e4058b6c') ||
      !matches(entry, '724a2e3858eb7c89be61f83e2f93d746e8174e5a0304f8501f6ba9d815281289') ||
      !matches(llm, 'b23434626938745477f239bec0910eacf9fc935853a08340fd0f5ba4014a9614')) return
  const { BlockAssembler } = await import(pathToFileURL(llm))
  const { ndJsonStream } = await import(pathToFileURL(sdk))
  if (typeof BlockAssembler === 'function' && typeof ndJsonStream === 'function') {
    return { acp, BlockAssembler, ndJsonStream }
  }
}
const runtime = await resolveRuntime().catch(() => undefined)

function supportsPrompt() {
  try {
    return matches(host.resolve('@deepseek-ai/dsh-system-prompt'), '556fe17b5079a1b2a4f69a6fc9fece7fb3b3ad4c7f9d7d1e4946bd4365aac600')
  } catch { return false }
}

async function resolveProgress() {
  const guide = host.resolve('@deepseek-ai/dsh-progress-updates')
  if (!matches(guide, 'aaa135843011d44c5031742a2f92303188d3f772dbfe83ca5431f2cfb9071c9c')) return
  return import(pathToFileURL(guide))
}

export async function apply(ctx, config) {
  const { progress, ...official } = config
  const prompt = supportsPrompt()
  if (prompt) retireInactiveProgress(ctx)
  // 回退必须发生在接管 stdio 之前，防止重复建立 ACP 连接。
  if (!runtime || process.env.DSH_ACP_STREAM === '0') {
    if (!runtime) ctx.logger.warn('acp-stream: unverified runtime, using official ACP only')
    return acp.apply(ctx, official)
  }
  let guidance
  try {
    const options = progressOptions(progress, process.env.DSH_ACP_PROGRESS)
    if (options) {
      const upstream = prompt && await resolveProgress()
      if (!upstream?.apply) throw Error('progress unavailable')
      guidance = { options, upstream }
    }
  } catch {
    ctx.logger.warn('acp-stream: invalid progress options or unverified progress runtime, keeping native behavior')
  }
  return applyBridge(ctx, official, runtime, guidance)
}
