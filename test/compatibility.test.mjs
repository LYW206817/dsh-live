import assert from 'node:assert/strict'
import test from 'node:test'
import * as display from '../desktop-client.mjs'
import { execFileSync } from 'node:child_process'

// 实际桌面宿主和 npm 发行版分别提供入口。测试不读取任何 profile。
test('原生无提示，自适应区分校验通过、回退，未知信号不误报成功', () => {
  assert.equal(display.compatibility('native', '0.4.0-rc.2', true), undefined)
  assert.equal(display.compatibility('native', 'unsupported', true), undefined)
  for (const release of ['0.4.0-rc.1', '0.4.0-rc.2']) {
    const status = display.compatibility('adaptive', release, true)
    assert.equal(status.ready, true)
    assert.match(status.label, /自适应/)
    assert.ok(status.title.includes(release))
  }
  for (const value of [undefined, 'unsupported', 'mismatch', 'unavailable', 'PRIVATE']) {
    const status = display.compatibility('adaptive', value, true)
    assert.equal(status.ready, false)
    assert.match(status.label, /原生/)
    assert.doesNotMatch(JSON.stringify(status), /PRIVATE/)
    assert.match(display.compatibility('adaptive', value, false).label, /native/i)
  }
})

test('桌面发行版的实际注册和进度段可用，状态只能反映经过认证的宿主', {
  skip: !process.env.DSH_TEST_HOST,
}, () => {
  const code = `(async () => {
    const fs = require('node:fs')
    const read = fs.readFileSync
    // 子进程仅在内存替换单个模块版本。保留同版官方模块的真实路径和文件。
    if (process.argv[2]) {
      fs.readFileSync = function (file, ...args) {
        const value = read.call(this, file, ...args)
        const normalized = String(file).split(require('node:path').sep).join('/')
        if (!normalized.endsWith('/dsh-client-ui-' + process.argv[2] + '/package.json')) return value
        const pkg = JSON.parse(value)
        pkg.version = pkg.version.endsWith('rc.1') ? '0.4.0-rc.2' : '0.4.0-rc.1'
        return JSON.stringify(pkg)
      }
      require('node:module').syncBuiltinESMExports()
    }
    const mod=await import('${new URL('../desktop-entry.mjs', import.meta.url).href}')
    if(!mod.Config)throw Error('no schema')
    const events=[]
    mod.apply({systemPrompt:{getSectionOrder:()=>0},on:key=>events.push(key),logger:{warn:()=>events.push('warning')}},
      {mode:{get:()=> 'adaptive'},diagnostics:{get:()=>false}})
    console.log(JSON.stringify(events))
  })()`
  const bin = process.env.DSH_TEST_ELECTRON || process.execPath
  function events(module = '') {
    const answer = execFileSync(bin, ['-e', code, process.env.DSH_TEST_HOST, module],
      { windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8' })
    return JSON.parse(answer)
  }
  assert.ok(events().includes('system-prompt/assemble'))
  for (const module of ['chat', 'conversation', 'session']) {
    assert.deepEqual(events(module), ['warning'], module)
  }
})
