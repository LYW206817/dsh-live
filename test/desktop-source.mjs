import { readFileSync } from 'node:fs'
import { createTrace } from '../progress.mjs'
import { receiptState, isPaused, waitState, compatibility, client } from '../desktop-client.mjs'
import { recoveredTurns, isLocalInput } from '../recovery.mjs'

// 静态封装为官方模块工厂。运行时不需要额外加载器或动态执行代码。
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)))
export const browserSource = 'window.__ModuleLoader__.load({id:"dsh-desktop-progress",factory:require=>{\n' +
  isLocalInput.toString() + '\n' + createTrace.toString() + '\n' +
  receiptState.toString() + '\n' + isPaused.toString() + '\n' +
  waitState.toString() + '\n' + compatibility.toString() + '\n' + recoveredTurns.toString() + '\nreturn (' +
  client.toString() + ')(require,recoveredTurns,createTrace,' + JSON.stringify(version) + ')\n}});\n'
