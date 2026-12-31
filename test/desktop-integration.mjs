import { collectDiagnostics, checkedEvents } from './diagnostics.mjs'
import assert from 'node:assert/strict'
import { fork, execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'

// 测试依赖由调用方提供。不使用正在运行的 Electron、真实配置、历史或权限。
const [runtime, archive, mode = 'adaptive', previous] = process.argv.slice(2)
assert.ok(runtime && archive && ['native', 'adaptive', 'local', 'mismatch', 'timeline', 'lifecycle', 'receipts', 'silence'].includes(mode))
assert.ok(mode !== 'lifecycle' || previous, 'Lifecycle requires the previous Desktop tarball')
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const root = mkdtempSync(join(tmpdir(), 'dsh-desktop-test-'))
const home = join(root, 'home')
const profile = join(home, 'profiles/desktop')
const cwd = join(root, 'work')
const plugin = join(profile, mode === 'local' ? 'local-plugins/progress' : 'node_modules/dsh-desktop-progress')
const env = { USERPROFILE: root, HOME: root, DSH_HOME: home, TEMP: join(root, 'temp'), TMP: join(root, 'temp'),
  APPDATA: join(root, 'roam'), LOCALAPPDATA: join(root, 'local'), CI: 'true', npm_config_offline: 'true' }
for (const key of ['PATH', 'PATHEXT', 'SystemRoot', 'COMSPEC', 'WINDIR', 'ProgramFiles', 'ProgramFiles(x86)']) {
  if (process.env[key]) env[key] = process.env[key]
}

const patchFile = join(profile, 'cordis.patch.yml')
const manifestFile = join(profile, 'package.json')

function extractBundle(input, directory) {
  mkdirSync(directory, { recursive: true })
  execFileSync('tar', ['-xzf', resolve(input), '--strip-components', '1', '-C', directory], { windowsHide: true })
}

function prepare() {
  for (const dir of [profile, cwd, env.TEMP, env.APPDATA, env.LOCALAPPDATA]) mkdirSync(dir, { recursive: true })
  if (mode !== 'lifecycle') extractBundle(archive, plugin)
  if (mode === 'mismatch') {
    // 只破坏隔离副本中的预期摘要，保留官方库以及模式选择。
    const entry = join(plugin, 'desktop-entry.mjs')
    writeFileSync(entry, readFileSync(entry, 'utf8').replace(/[a-f0-9]{64}/g, '0'.repeat(64)))
  }
  const bundles = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@deepseek-ai/dsh-desktop-host']
  if (mode === 'timeline') bundles.push('@deepseek-ai/dsh-timeline')
  if (!['local', 'lifecycle'].includes(mode)) bundles.push('dsh-desktop-progress')
  writeFileSync(manifestFile, JSON.stringify({ private: true, dsh: { profile: { bundles } } }))
  writeFileSync(join(profile, 'cordis.yml'), '[]\n')
  const rows = ['product-analytics', 'desktop-product-telemetry', 'hmr', 'session-title-llm',
    'session-telemetry-otel', 'remote-config'].map(id => ({ id, disabled: true }))
  rows.push({ id: 'ui-chat', config: { transcriptView: 'compact', foldedReplies: 'final' } },
    { id: 'ui-settings-account', config: { version: 1, step: 'done', purpose: 'development' } },
    { id: 'agent-default-model', config: { provider: 'offline', model: 'mock' } },
    { insert: [{ id: 'mock', name: new URL('./mock.mjs', import.meta.url).href },
      { id: 'session-test', name: new URL('./desktop-fixture.mjs', import.meta.url).href }] })
  if (mode === 'local') rows.push({ insert: [{ id: 'dsh-desktop-progress',
    name: './local-plugins/progress/desktop-entry.mjs', config: { mode: 'adaptive' } }] })
  if (mode === 'mismatch') rows.push({ id: 'dsh-desktop-progress', config: { mode: 'adaptive' } })
  if (mode === 'timeline') rows.push({ id: 'dsh-desktop-progress', config: { mode: 'adaptive' } },
    { id: 'timeline-experimental', config: { allowTodo: false, segmentedProgress: true, progressDecimals: 0, reminderIterations: 8, reportsEnabled: false, autoOpenSidebar: false } })
  if (['adaptive', 'receipts', 'silence'].includes(mode)) rows.push({ id: 'dsh-desktop-progress', config: { mode: 'adaptive', diagnostics: true } })
  writeFileSync(patchFile, JSON.stringify(rows, null, 2))
}

async function verify(expectedVersion, phase) {
  const secret = randomBytes(32).toString('base64url')
  const guidance = []
  let child, browser
  try {
    // 归档版必须用应用随附的 Electron 子进程解析 asar，使用新建的临时 profile。
    const executable = process.env.DSH_TEST_ELECTRON
    if (executable) env.ELECTRON_RUN_AS_NODE = '1'
    child = fork(resolve(runtime, 'node_modules/@deepseek-ai/dsh-desktop-host/lib/index.js'),
      [resolve(runtime), profile, ''], { cwd, execPath: executable || process.execPath, execArgv: ['--expose-internals'], env, windowsHide: true, silent: true })
    child.stdout.resume()
    const hostTrace = collectDiagnostics(child.stderr)
    const uiTrace = []
    const boot = await new Promise((ok, fail) => {
      const timer = setTimeout(() => fail(Error('Desktop startup timed out')), 90000)
      child.on('message', m => {
        if (m.type === 'starting') child.send({ type: 'desktop-auth', secret })
        if (m.type === 'test-guidance') guidance.push(m)
        if (m.type === 'ready') { clearTimeout(timer); ok(m) }
        if (m.type === 'fatal') { clearTimeout(timer); fail(Error('Desktop startup failed')) }
      })
      child.once('exit', () => { clearTimeout(timer); fail(Error('Desktop exited before startup')) })
    })
    const loaded = JSON.stringify(boot.injections).includes('dsh-desktop-progress')
    assert.equal(loaded, mode !== 'lifecycle' || Boolean(expectedVersion))
    browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH })
    const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1360, height: 920 } })
    await context.addCookies([{ name: 'dsh-desktop-session', value: secret, url: boot.url, httpOnly: true, sameSite: 'Strict' }])
    await context.route('**/*', route => route.request().url().startsWith(boot.url) ? route.continue() : route.abort())
    const page = await context.newPage()
    let slotFailed = false
    page.on('console', m => {
      if (/slot entry crashed/i.test(m.text())) slotFailed = true
      if (m.text().startsWith('[dsh-progress] ')) uiTrace.push(m.text())
    })
    const button = name => page.getByRole('button', { name, exact: true })
    const field = page.locator('[contenteditable=true]:visible').last()
    page.on('pageerror', e => console.error('pageerror', e.message.slice(0, 200)))
    await page.addInitScript(() => {
      window.unexpectedActivity = false
      window.stageSeen = false
      new MutationObserver(() => { window.stageSeen = true }).observe(document, {
        attributes: true, subtree: true, attributeFilter: ['data-dsh-stage'],
      })
      new MutationObserver(records => {
        for (const record of records) for (const el of record.addedNodes) {
          if (el.nodeType === 1 && (el.matches('[data-dsh-activity]') || el.querySelector('[data-dsh-activity]'))) {
            window.unexpectedActivity = true
          }
        }
      }).observe(document, { subtree: true, childList: true })
    })
    await page.goto(boot.url)
    await field.waitFor()
    if (mode === 'adaptive') {
      // 首次使用者可能阅读说明很久。遮罩消失前不能耗尽整段启用提示时间。
      await button('继续').waitFor()
      await page.waitForTimeout(8500)
    }
    const onboarding = button('继续')
    // 同一 profile 重启后官方首次使用确认可能已完成。独立专项用例仍要求初始引导可用。
    if (mode !== 'lifecycle' || await onboarding.isVisible()) {
      await onboarding.click()
      await onboarding.waitFor({ state: 'hidden' })
    }
    await page.waitForTimeout(350)
    const send = async text => {
      await field.click()
      await field.pressSequentially(text, { delay: 30 })
      await button('发送消息').click()
    }
    const compatibility = page.locator('[data-dsh-compatibility]')
    if (mode === 'lifecycle') {
      if (expectedVersion) {
        const ready = page.locator('[data-dsh-compatibility=ready]')
        await ready.waitFor({ timeout: 7000 })
        assert.ok((await ready.innerText()).startsWith(expectedVersion + ' · '))
        assert.match(await ready.getAttribute('title'), /DSH 0\.4\.0-rc\.2\b/)
      } else {
        assert.equal(await compatibility.count(), 0)
      }
      const prompt = 'lifecycle-' + phase
      await send(prompt)
      await page.getByText(prompt + '-ABC', { exact: true }).first().waitFor({ timeout: 12000 })
      await page.locator('[data-chat-running]').waitFor({ state: 'detached', timeout: 6000 })
      assert.equal(slotFailed, false)
      console.log('Desktop rc.2', phase, expectedVersion ?? 'stock', 'OK')
      return
    }
    if (mode === 'native') assert.equal(await compatibility.count(), 0)
    else {
      await compatibility.waitFor({ timeout: 7000 })
      // 官方输入区是纵向弹性容器。元素即使可见，文字仍可能被挤成一条线。
      const readable = el => el.getBoundingClientRect().height + 1 >= parseFloat(getComputedStyle(el).lineHeight)
        && el.scrollWidth <= el.clientWidth + 1
      assert.ok(await compatibility.evaluate(readable), 'compatibility text clipped')
      console.log('compatibility', await compatibility.innerText(), await compatibility.getAttribute('title'))
      assert.equal(await compatibility.getAttribute('data-dsh-compatibility'), mode === 'mismatch' ? 'native' : 'ready')
      if (process.env.DSH_TEST_CAPTURE) await page.screenshot({ path: join(process.env.DSH_TEST_CAPTURE, mode + '-compat.png') })
      if (mode === 'mismatch') {
        await send('slow')
        await page.getByText('slow-done', { exact: true }).first().waitFor()
        assert.equal(await page.locator('[data-dsh-activity],[data-dsh-receipt],[data-dsh-stage]').count(), 0)
        assert.ok(await compatibility.isVisible())
        assert.ok(await compatibility.evaluate(readable), 'fallback text clipped')
        console.log('Unverified host, native completion with persistent warning OK')
      } else {
        await compatibility.waitFor({ state: 'detached', timeout: 10500 })
      }
    }
    if (mode === 'receipts') {
      await send('receipt-sequence')
      await page.locator('[data-dsh-stage="等待工具返回"]').waitFor({ timeout: 15000 })
      const receipt = label => page.locator('[data-dsh-receipt="' + label + '"]')
      const rowFor = title => page.getByText(title, { exact: true }).locator('xpath=ancestor::*[@data-dsh-receipt][1]')
      child.send({ type: 'queue-fixture' })
      await receipt('已排队').waitFor({ timeout: 2300 })
      child.send({ type: 'steer-fixture' })
      await rowFor('first-follow').and(receipt('已收到插话 · 等待工具返回')).waitFor({ timeout: 2300 })
      await rowFor('first-follow').and(receipt('已纳入本轮')).waitFor({ timeout: 9500 })
      child.send({ type: 'queue-fixture' })
      await receipt('已排队').waitFor({ timeout: 2300 })
      child.send({ type: 'steer-fixture' })
      await rowFor('follow').and(receipt('已收到插话 · 等待本步结束')).waitFor({ timeout: 2500 })
      // 原生列表替换时可能出现另一个携带旧注解的节点。它不在原实例的 owned 集合。
      await page.evaluate(() => {
        const rows = document.querySelectorAll('[data-pending-steering][data-dsh-receipt]')
        const old = rows[rows.length - 1]
        const root = old.closest('[data-conversation-content]')
        const recycled = document.createElement('span')
        recycled.hidden = true
        recycled.dataset.fixtureRecycled = 'yes'
        recycled.dataset.dshReceipt = old.dataset.dshReceipt
        root.append(recycled)
      })
      await page.locator('[data-fixture-recycled][data-dsh-receipt]').waitFor({ state: 'detached', timeout: 1700 })
      await rowFor('follow').and(receipt('已纳入本轮')).waitFor({ timeout: 10500 })
      console.log('Sequential same-turn steering: waiting and inclusion matched each message row')
      // 模拟官方结束卡片先于正在运行的投影到达。
      await rowFor('follow').evaluate(row => {
        const tail = document.createElement('span')
        tail.hidden = true
        tail.dataset.fixtureTurnTail = 'yes'
        tail.dataset.chatFlowKind = 'turn-tail'
        tail.dataset.chatTurn = row.dataset.chatTurn
        row.closest('[data-conversation-content]').append(tail)
      })
      await page.locator('[data-dsh-receipt],[data-dsh-stage]').first().waitFor({ state: 'detached', timeout: 1800 })
      await page.locator('[data-fixture-turn-tail]').evaluate(el => el.remove())
      console.log('Native turn-tail also cleared markers before a delayed running flag')
      await page.getByText('sequential-done', { exact: true }).waitFor({ timeout: 9000 })
      await page.locator('[data-chat-running]').waitFor({ state: 'hidden', timeout: 6000 })
      await page.locator('[data-dsh-receipt],[data-dsh-stage]').first().waitFor({ state: 'detached', timeout: 2000 })
      assert.equal(await page.locator('[data-turn-process="2"]').count(), 0)
      assert.equal(slotFailed, false)
      console.log('Desktop cleared pending and included markers on turn end')
      return
    }
    if (mode === 'silence') {
      await send('silent-tools')
      const hint = page.locator('[data-chat-running]:not([data-holding]) [data-dsh-stage="仍在处理，尚无正文"]')
      await hint.waitFor({ timeout: 27500 })
      assert.ok(await hint.evaluate(el => getComputedStyle(el, '::after').content === JSON.stringify('仍在处理，尚无正文')))
      await page.getByText('silent-tools-done', { exact: true }).waitFor({ timeout: 22000 })
      await page.locator('[data-dsh-stage]').first().waitFor({ state: 'detached', timeout: 3000 })
      assert.equal(slotFailed, false)
      console.log('Desktop short-tool chain: quiet hint, spontaneous public reply, cleanup OK')
      return
    }
    if (mode === 'timeline') {
      await send('timeline-clock')
      await page.getByText('checkpoint-8', { exact: true }).first().waitFor({ timeout: 40000 })
      await page.locator('button[data-turn-process="1"]').waitFor()
      await send('timeline-test')
      await page.getByText('样本正确', { exact: true }).first().waitFor()
      await page.waitForTimeout(500)
      console.log('official clock step 8, progress', await page.locator('.timeline-dock-percent').allTextContents())
      if (process.env.DSH_TEST_CAPTURE) await page.screenshot({ path: join(process.env.DSH_TEST_CAPTURE, 'timeline-clock.png') })
      await page.locator('.timeline-dock-percent').filter({ hasText: '100%' }).first().waitFor()
      assert.equal(await page.locator('.timeline-panel,[data-dsh-stage],[data-dsh-receipt]').count(), 0)
      console.log('Desktop Timeline step 8 and 100% verified')
    } else if (mode !== 'mismatch') {
      await send('allow')
      await button('允许一次').waitFor()
      if (mode === 'adaptive') {
        await page.waitForTimeout(12500)
        assert.equal(await page.evaluate(() => window.stageSeen), false)
      }
      // 审批卡会接管输入区并隐藏底栏。验证原生按钮可见、插件已退出工具等待。
      assert.ok(await button('允许一次').isVisible())
      assert.equal(await page.locator('[data-dsh-stage]').count(), 0)
      assert.ok(guidance.some(e => e.stock && !e.suppressed))
      child.send({ type: 'cancel-fixture' })
      await button('已停止').waitFor()
      await send('continue')
      await page.locator('button[data-turn-process="2"]').waitFor()
      await page.getByText('continue-ABC', { exact: true }).first().waitFor()
      const groups = page.locator('[data-step-process][data-chat-turn="1"]')
      const toggle = page.locator('[data-dsh-recovery="1"]')
      assert.ok(await groups.count() > 0)
      if (mode !== 'native') {
        await toggle.waitFor()
        assert.ok(await groups.first().isHidden())
        await toggle.click()
        assert.ok(await groups.first().isVisible())
        const card = groups.first().locator('button[data-process-activity]').first()
        await card.click()
        await toggle.click()
        assert.equal(await card.getAttribute('aria-expanded'), 'true')
        assert.ok(await groups.first().isVisible())
        await card.click()
        await groups.first().waitFor({ state: 'hidden' })
      } else {
        assert.equal(await toggle.count(), 0)
        assert.ok(await groups.first().isVisible())
      }
      assert.ok(await button('已停止').isVisible())
      assert.ok(await page.getByText('before-tool', { exact: true }).first().isVisible())
      await send('slow')
      const status = page.locator('[data-dsh-activity]')
      const stage = page.locator('[data-dsh-stage]')
      await page.waitForTimeout(11600)
      if (mode === 'native') {
        assert.equal(await status.count(), 0)
        assert.equal(await stage.count(), 0)
        await page.getByText('slow-done', { exact: true }).first().waitFor()
      } else {
        assert.equal(await status.count(), 0)
        await stage.waitFor({ timeout: 2300 })
        assert.equal(await stage.getAttribute('data-dsh-stage'), '等待工具返回')
        assert.ok(await stage.evaluate(el => el.closest('[data-chat-running]') &&
          getComputedStyle(el, '::after').content === JSON.stringify('等待工具返回') && el.scrollWidth <= el.clientWidth + 1))
        const receipts = label => page.locator('[data-dsh-receipt="' + label + '"]')
        if (process.env.DSH_TEST_CAPTURE) await page.screenshot({ path: join(process.env.DSH_TEST_CAPTURE, mode + '-wait.png') })
        child.send({ type: 'queue-fixture' })
        await receipts('已排队').first().waitFor({ timeout: 4000 })
        child.send({ type: 'steer-fixture' })
        await receipts('已收到插话 · 等待工具返回').first().waitFor({ timeout: 2500 })
        await page.setViewportSize({ width: 940, height: 820 })
        child.send({ type: 'queue-fixture' })
        await receipts('已排队').first().waitFor({ timeout: 2000 })
        const queuedRow = receipts('已排队').first()
        assert.ok(await queuedRow.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
        if (process.env.DSH_TEST_CAPTURE) await page.screenshot({ path: join(process.env.DSH_TEST_CAPTURE, mode + '-mixed.png') })
        child.send({ type: 'steer-fixture' })
        await receipts('已收到插话 · 等待工具返回').nth(1).waitFor({ timeout: 3000 })
        assert.equal(await stage.count(), 0)
        console.log('two separate pending receipts, no footer')
        if (process.env.DSH_TEST_CAPTURE) await page.screenshot({ path: join(process.env.DSH_TEST_CAPTURE, mode + '-steer.png') })
        await page.setViewportSize({ width: 1360, height: 920 })
        await receipts('已纳入本轮').nth(1).waitFor({ timeout: 16500 })
        assert.equal(await receipts('已收到插话 · 等待工具返回').count(), 0)
        // 验证伪元素确实渲染，不把标记属性的存在误当成屏幕可见。
        assert.deepEqual(await receipts('已纳入本轮').evaluateAll(rows => rows.map(row =>
          getComputedStyle(row, '::after').content)), ['"已纳入本轮"', '"已纳入本轮"'])
        if (process.env.DSH_TEST_CAPTURE) await page.screenshot({ path: join(process.env.DSH_TEST_CAPTURE, mode + '-included.png') })
        await page.waitForTimeout(5200)
        assert.equal(await receipts('已纳入本轮').count(), 2)
        await receipts('已纳入本轮').first().waitFor({ state: 'detached', timeout: 5200 })
        assert.equal(await status.count(), 0)
        console.log('included receipts expired before turn end')
        if (process.env.DSH_TEST_CAPTURE) await page.screenshot({ path: join(process.env.DSH_TEST_CAPTURE, mode + '-paused.png') })
        await page.getByText('follow-', { exact: true }).first().waitFor()
        await stage.and(page.locator('[data-dsh-stage="等待后续输出"]')).waitFor({ timeout: 16500 })
        if (process.env.DSH_TEST_CAPTURE) await page.screenshot({ path: join(process.env.DSH_TEST_CAPTURE, mode + '-pause-phase.png') })
        await page.getByText('follow-done', { exact: true }).first().waitFor()
        await stage.waitFor({ state: 'detached' })
        assert.equal(await page.locator('[data-turn-process="4"]').count(), 0)
      }
      assert.equal(await page.locator('[data-dsh-receipt]').count(), 0)
      const beforeFailure = guidance.length
      await send('blocked')
      await page.getByText('blocked-done', { exact: true }).first().waitFor()
      const failure = guidance.slice(beforeFailure)
      if (mode === 'native') assert.ok(!failure.some(e => e.blocked))
      else assert.ok(failure.some(e => e.stock && e.blocked))
      assert.ok(!guidance.some(e => e.suppressed))
      await send('prepare')
      assert.equal(await status.count(), 0)
      if (mode !== 'native') {
        await stage.waitFor({ timeout: 10800 })
        assert.equal(await stage.getAttribute('data-dsh-stage'), '准备调用工具')
      }
      await page.getByText('prepared-done', { exact: true }).first().waitFor({ timeout: 41000 })
      await stage.waitFor({ state: 'detached' })
      if (mode === 'adaptive') {
        assert.ok(checkedEvents(hostTrace, 'host').includes('checkpoint'), 'missing actual checkpoint')
        const visible = checkedEvents(uiTrace, 'ui')
        for (const event of ['queued', 'steering', 'included', 'end']) {
          assert.ok(visible.includes(event), 'missing UI event ' + event)
        }
      } else {
        assert.equal(uiTrace.length, 0)
        assert.equal(hostTrace.length, 0)
      }
      console.log('Desktop', mode, 'no activity footer and diagnostic policy OK')
      console.log('Desktop', mode, 'long call and inbox OK')
      console.log('Desktop', mode, 'approval, cancellation, continued reply and disclosure OK')
      assert.equal(await compatibility.count(), 0)
    }
    assert.equal(await page.evaluate(() => window.unexpectedActivity), false)
    if (mode === 'native' || mode === 'mismatch') assert.equal(await page.evaluate(() => window.stageSeen), false)
    assert.equal(slotFailed, false)
  } finally {
    await browser?.close()
    if (child && child.exitCode === null) {
      const done = once(child, 'exit')
      if (child.connected) child.send({ type: 'shutdown' })
      await Promise.race([done, sleep(6500, null, { ref: false })])
      if (child.exitCode === null) { child.kill(); await done }
    }
  }
}

try {
  prepare()
  if (mode !== 'lifecycle') await verify()
  else {
    const baselineManifest = readFileSync(manifestFile)
    // 首次启动会将空白夹具的 JSON 列表规范化为 YAML。保留宿主实际落盘的版本。
    await verify(undefined, 'baseline')
    const baselinePatch = readFileSync(patchFile, 'utf8')
    assert.ok(baselinePatch.startsWith('- ') && baselinePatch.endsWith('\n'))
    const v090 = 'local-plugins/dsh-desktop-progress-0.9.0'
    const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version
    const candidate = 'local-plugins/dsh-desktop-progress-' + version
    assert.notEqual(candidate, v090)
    const entry = dir => './' + dir + '/desktop-entry.mjs'
    const changePath = (from, to) => {
      const patch = readFileSync(patchFile, 'utf8')
      assert.equal(patch.split(entry(from)).length, 2, 'upgrade or rollback requires a single plugin entry')
      writeFileSync(patchFile, patch.replace(entry(from), entry(to)))
    }
    extractBundle(previous, join(profile, v090))
    writeFileSync(patchFile, baselinePatch + [
      '- insert:',
      '    - id: dsh-desktop-progress',
      '      name: ' + entry(v090),
      '      config:',
      '        mode: adaptive',
      '',
    ].join('\n'))
    await verify('0.9.0', 'installed')
    extractBundle(archive, join(profile, candidate))
    changePath(v090, candidate)
    await verify(version, 'upgraded')
    changePath(candidate, v090)
    await verify('0.9.0', 'rolled-back')
    writeFileSync(patchFile, baselinePatch)
    await verify(undefined, 'uninstalled')
    assert.ok(readFileSync(patchFile, 'utf8') === baselinePatch, 'stock patch changed after uninstall')
    assert.deepEqual(readFileSync(manifestFile), baselineManifest)
    console.log('Baseline profile files restored with byte equality')
  }
} finally {
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}
