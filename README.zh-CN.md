# DSH Live

[English](./README.md) · [桌面效果实录](./docs/README.md) · [变更记录](./CHANGELOG.md) · [MIT](./LICENSE)

工具还在运行，刚发的两条补充要求都进了这一轮吗？DSH Live 让你在 DeepSeek Harness 桌面端直接看每条插话的状态，也能让 ACP 客户端提前显示公开正文。这是独立社区项目，ACP 支持 DSH **0.4.0-rc.1** 和 **0.4.0-rc.2**，桌面实测覆盖 Windows 官方 rc.2。

| 使用场景 | 安装包 | 能看到什么 |
| --- | --- | --- |
| [DeepSeek Harness 桌面端](#桌面端独立插件) | `dsh-desktop-progress` | 开启 `adaptive` 后，原有运行状态行显示等待原因，每条已确认的插话下方显示独立回执。 |
| [ACP v1 客户端](#独立安装) | `dsh-acp-stream` | 默认预览首个公开文本块，工具、审批、取消和历史记录仍由官方处理。 |

两个包的进度引导默认都为 **native**。ACP 正文预览独立启用。自适应模式保留模型原有语气和主动交流，不要求固定话术。官方时间线可选，需单独配置。

**桌面实录** · 同一个工具还在运行，两条插话已分别收到。下图来自隔离的官方桌面渲染器，数据由模拟服务提供。[查看从等待到纳入本轮的三张截图](./docs/README.md)。

![工具等待中，两条补充要求下方各有一条回执](./docs/images/steered.png)

## 从源码打包

在仓库根目录使用下方对应的命令即可，无需在项目内安装依赖。安装前请核对本地生成的包。

```sh
npm run pack:desktop
npm pack --ignore-scripts
```

第一条生成桌面包 `dsh-desktop-progress-0.9.2.tgz`，第二条生成 ACP 包 `dsh-acp-stream-0.9.2.tgz`。每个 profile 只装对应的包。压缩包内保留安装说明、模拟演示和运行文件。

## 适用范围

支持 npm 版 DSH `0.4.0-rc.1` 和 `0.4.0-rc.2`，Node.js `^24.22.3 || >=26.13.1`，宿主自带 ACP SDK `1.4.0`。安装需要 DSH 支持的 pnpm。Windows 和 Ubuntu 已用真实 DSH CLI 与模拟提供方验收两个版本。桌面另在 Windows 官方 rc.2 隔离宿主和无头渲染器验收。只在受信任的本机 ACP 客户端和工作区中使用。

## 桌面端独立插件

桌面应用使用独立的 `dsh-desktop-progress`。[桌面包清单](./packages/dsh-desktop-progress/package.json)声明 Windows 和 DSH `0.4.0-rc.2`。两个包默认 **native**，请给各自的 profile 安装对应包。桌面插件启动时核对宿主构建，能加载但校验失败时回退原生。

自适应模式下，官方输入区首次可见时显示插件版本和启用状态，最多持续 8 秒。悬停可查看已核验的 DSH 版本。宿主校验失败时，输入区持续提示已回退原生。原生模式不显示提示。若 DSH 在加载前就跳过插件或输入区不可用，提示也无法显示。ACP 回退时写入兼容性警告日志，不向对话中插入提示。

### 在 Windows 桌面 rc.2 安装

1. 在应用的「关于」中确认 DSH 为 `0.4.0-rc.2`。打开「插件 → 添加插件」，填写本地 `dsh-desktop-progress-0.9.2.tgz` 的绝对路径。安装完成后点「立即启用」，完全退出并重新打开桌面客户端。
2. 要开启自适应模式，先退出桌面，在实际 `desktop` profile 的 `cordis.patch.yml` 中追加下方配置。profile 位于 `DSH_HOME` 下的 `profiles/desktop`，未指定 `DSH_HOME` 时从 `%USERPROFILE%\.dsh` 找起。配置文件只有 `[]` 时，用下方内容替换。

```yaml
- id: dsh-desktop-progress
  config:
    mode: adaptive
```

3. 重新打开桌面并开一个新会话，输入区会短暂显示 `0.9.2` 和自适应状态。需要卸载时，在插件页点「卸载」。如果添加过上面的模式配置，将它移除，然后重新打开桌面确认。

#### 手工配置安装

1. 生成桌面包，在应用的「关于」中确认 DSH 为 `0.4.0-rc.2`。退出桌面客户端后再编辑 profile。
2. 找到桌面客户端实际运行的 profile。如果桌面启动环境指定了 `DSH_HOME`，就进入该目录，否则 Windows 默认在 `%USERPROFILE%` 下的 `.dsh` 目录。依次打开 `profiles` 和 `desktop`。确认是当前 profile，并在本机保存一份原 `cordis.patch.yml`。Electron 的应用设置另有存放位置。请勿共享 profile 或配置副本。
3. 在 profile 中创建 `local-plugins/dsh-desktop-progress-0.9.2/`，将压缩包中 `package` 下的内容解到这里，确保 `desktop-entry.mjs` 直接位于该版本目录内。将下面一项追加到现有 YAML 列表。现有内容为 `[]` 时，用下面这一项替换空列表。

```yaml
- insert:
    - id: dsh-desktop-progress
      name: ./local-plugins/dsh-desktop-progress-0.9.2/desktop-entry.mjs
      config:
        mode: adaptive
```

4. 重启桌面客户端并开一个新会话。自适应模式下，输入区会短暂显示插件版本和兼容状态。先在新会话确认消息和运行状态，再回到日常工作。

从 0.9.0 升级时保留两个版本的目录，退出桌面之后只改原有插件条目的路径，保留模式与其他设置，同一 ID 只留一条。重启核对版本。回退时恢复上一个可用路径，再重启。改为 `mode: native` 可以停用自适应模式。卸载时只移除本插件插入项并重启，保留 profile 和会话文件。若应用启动失败，可移除新条目，或在其他设置没有变化时恢复原补丁副本。

同一个 profile 只选一种安装方式。桌面 profile 由 Electron 管理。「简洁」「仅最终回答」等显示选项可在桌面单独配置。

自适应模式完整保留官方进度指引。检测到官方时间线的规划段时，桌面端把规划和提醒交给官方，不叠加交流提示。缺少时间线时，在沉默较久且已收到工具结果或遇到阻塞等情况下，下一步可追加可选提醒。没有强制正文、语气模板或发言上限。自定义段、访客和后台任务不追加引导。

普通排队只标注「已排队」。官方输入队列确认插话后，原消息旁显示「已收到插话」和当前等待原因。按消息身份区分连续插话，折叠或归属不明时跳过。只有确实进入当前轮才显示「已纳入本轮」，最多保留 8 秒。已纳入回执仅在本轮运行时保留，结束即清除。已由官方下一步队列确认的同一 ID，即使随后以普通输入行呈现，也可在本轮匹配回执。该状态不保证模型已理解或执行，也不会打断在途步骤。需要中断请用官方停止。

长等待时只在原生运行行补一句阶段说明。准备工具约 8 秒、执行工具约 10 秒、公开输出无变化约 12 秒后才显示。计时始于界面观察到当前阶段，重挂载后重新观察。多次短工具切换也累计无正文时间，约 18 秒后可在原有运行行显示中性的等待提示。插话与审批优先，恢复输出时重置无正文计时。没有独立底栏、秒表、额外模型请求或聊天消息。只用公开文字长度、工具阶段和固定类别，不读取参数和推理内容。找不到唯一匹配的运行行时不显示。

### 可选的官方时间线

两个包都可以独立使用。需要时间线时，先在对应 profile 单独启用与宿主匹配的官方实验插件 `@deepseek-ai/dsh-timeline`。已有 `timeline-experimental` 条目时可用以下覆盖，不要重复注册。

```yaml
- id: timeline-experimental
  config:
    allowTodo: false
    autoOpenSidebar: false
    segmentedProgress: true
    progressDecimals: 0
    reminderIterations: 8
    reportsEnabled: false
```

这组设置用时间线接替 Todo，展示分段整数百分比，不自动打开侧栏，不另行生成报告。8 步是按需选择的示例，安装本插件不会自动启用或配置时间线。提醒阈值按连续未成功更新的智能体迭代次数计算。进度由模型维护任务，简单问题可能没有时间线。切回原生模式不会改变单独启用的时间线设置。

ACP 自适应模式同样按每次请求实际生效的规划段让出提醒。选回已有的树时，仅复用本轮最近确认的最多八份树快照，未知树清空旧计划。前台时间线工具调用成功且官方完成卡已发出时，有变化才发完整的 [ACP 计划](https://agentclientprotocol.com/protocol/v1/agent-plan)。计划只含标题、优先级和状态，暂停与阻塞映射为待处理，退役任务省略，不另传备注、历史字段或报告。当前树快照可能含同一会话较早建立的任务标题。原生工具输出不变。客户端可以不展示计划。

未接管提醒的情况下，桌面和 ACP 共用以下提醒策略。默认间隔 30 秒。若自上次公开正文（或开轮）以来，任一批工具从首次调用到收到结果已达 12 秒，或累计已有至少 3 项工具结果，下一模型步骤可按 20 秒检查。只影响补充提醒，保留完整官方原文和所有自然发言。无新模型步骤时不会单独唤起模型。显式设置 ACP 的 `minIntervalMs` 会固定常规检查间隔。若 onError 与 onBlocked 均开启，尚未报告的潜在阻塞可以立即提醒。

**可选诊断**默认关闭。在自适应桌面条目与 `mode` 同级、或 ACP 的 `progress` 下设置 `diagnostics: true`，重启对应宿主。宿主写标准错误，桌面页面使用 console.debug，前缀为 `[dsh-progress]`。仅输出固定端别、阶段、相对毫秒数和上一状态时长，每轮宿主或每次界面挂载最多 64 条。插件不建日志文件，宿主或终端可能留存。checkpoint 表示组装了附加提示，界面记录表示组件状态，不证明模型照做、窗口在前台或用户看见。关闭后重启生效。

桌面展示读取官方 Chat 的轮次、续做输入及最终答复状态。仅对中断或失败后紧接着的“继续”“重试”等短指令且正常产生最终文字的情况，合并显示先前已收起的过程组，保留停止状态、原始正文和展开按钮。它只在会话空闲且原生卡片挂载时调整显示，不判断业务是否真正修好，不修改会话历史。插话、其他任务、展开中的步骤、标记缺失或未知界面可能仍显示原卡片。桌面 DOM 适配限已校验版本，其他 ACP 客户端保持各自的界面。

桌面集成测试由环境提供 Playwright 和 Chromium，可设置 `PLAYWRIGHT_PATH`、`CHROMIUM_PATH`。首个参数是包含 node_modules 的官方桌面运行时目录。只使用自己构建且已校验的包。测试在隔离的新配置和无头渲染器中运行。官方 Windows 安装包需将 `DSH_TEST_ELECTRON` 指向已安装的桌面应用可执行文件，运行时参数使用安装目录下的 `resources/app.asar/dsh`。测试以 Node 模式调用随附的 Electron 解析归档，并使用无头渲染器。

```sh
npm run pack:desktop
node test/check-package.mjs ./dsh-desktop-progress-0.9.2.tgz
node test/desktop-integration.mjs "<desktop-runtime>" ./dsh-desktop-progress-0.9.2.tgz native
node test/desktop-integration.mjs "<desktop-runtime>" ./dsh-desktop-progress-0.9.2.tgz adaptive
node test/desktop-integration.mjs "<desktop-runtime>" ./dsh-desktop-progress-0.9.2.tgz local
node test/desktop-integration.mjs "<desktop-runtime>" ./dsh-desktop-progress-0.9.2.tgz receipts
node test/desktop-integration.mjs "<desktop-runtime>" ./dsh-desktop-progress-0.9.2.tgz silence
node test/desktop-integration.mjs "<desktop-runtime>" ./dsh-desktop-progress-0.9.2.tgz mismatch
node test/desktop-integration.mjs "<desktop-runtime>" ./dsh-desktop-progress-0.9.2.tgz timeline
node test/desktop-integration.mjs "<桌面运行时>" ./dsh-desktop-progress-0.9.2.tgz lifecycle "<桌面0.9.0包>"
```

## 独立安装

先把 `dsh-acp-stream-0.9.2.tgz` 放在当前目录。选一个未使用的 profile 名，下面用 `fish-stream`。第一条命令从官方 ACP 模板初始化，不会复制其他 profile 的定制模型、插件或账号设置。需要自定义模型时在独立 profile 的 `id: acp` 上指定完整配置。检查生效配置时不要把输出公开。

```sh
dsh --profile fish-stream --from-default-profile acp --dump-config
dsh plugin --profile fish-stream add ./dsh-acp-stream-0.9.2.tgz
dsh --profile fish-stream --dump-config
```

生效配置应有一条已禁用的原 ACP 行和一条启用的 `entry.mjs` 行。将客户端启动命令设为 `dsh --profile fish-stream`，标准输出只用于 ACP。源码调试可在本仓库用 `dsh --profile fish-stream --patch ./cordis.patch.yml`，请勿与已安装的 bundle 叠加。仅用于官方 ACP 模板，不与其他替换 ACP 入口的插件混用。

安装层先禁用默认的 `acp` 行，再用同一 ID 插入入口，保留官方默认模型和启动依赖。后加载的 profile、home 和命令行层可继续配置该 ID。已有其他 bundle 先改过模型时，这些更早的覆盖可能被重置，请使用独立 profile 并核对最终 provider 和 model。插件不放宽工具权限。

## 停用与卸载

在客户端启动环境中设 `DSH_ACP_STREAM=0` 并重新建立连接，可直接使用官方输出。版本和入口摘要保护分别在 DSH 加载前和插件加载时生效。DSH 0.4.0-rc.1 检测到 bundle 版本不兼容时会警告并跳过插件。其他版本的加载行为有待验证。插件可加载且能解析原 ACP 时，ACP、Agent 循环或 LLM 入口摘要不符、SDK 版本不符会回退至官方模式。摘要是兼容性检查，不能用来验证宿主来源。升级 DSH 前请先切回原 profile 并卸载。

```sh
dsh plugin --profile fish-stream remove dsh-acp-stream
dsh --profile fish-stream --dump-config
```

卸载保留 profile 与会话。若宿主已无法加载该 profile，客户端可先改回未安装本插件的原 profile。

## 可选的主动汇报

默认 **native** 沿用宿主的汇报习惯，公开正文仍会流式转发。可在启动环境设置 `DSH_ACP_PROGRESS=adaptive`，也可在专用 profile 的 `cordis.patch.yml` 中配置正在使用的 ACP 条目。环境变量只覆盖模式。改动后重新连接。

**DSH 会整体替换 config。** 添加 `progress` 时保留原来的 provider、model 和其他选项。下面使用未修改的 ACP 模板默认值。已有配置请就地合并，保留一个有效入口。

```yaml
- id: acp
  config:
    provider: deepseek-official
    model: deepseek-v4-flash
    progress:
      mode: adaptive
      beforeFirstTool: true
      afterMilestone: true
      onError: true
      onRecovery: true
      onBlocked: true
      # minIntervalMs: 30000  # 如需固定间隔才启用
      language: auto
```

| 模式 | 首次工具前 | 默认间隔 | 策略 |
| --- | --- | ---: | --- |
| native | 宿主决定 | — | 不添加汇报指引 |
| concise | 关 | 30 秒 | 只报重要变化 |
| adaptive | 官方 | 30 或 20 秒 | 保留原生交流，按实际正文间隔补充提醒 |
| verbose | 开 | 0 秒 | 每组有意义的工具操作后可详细汇报 |

其余四项开关默认开启。`minIntervalMs` 接受非负整数，`language` 可选 `auto`、`zh`、`en`。配置无效或官方汇报模块不兼容时关闭增强。设置 `DSH_ACP_PROGRESS=native` 可单独停用汇报指引，`DSH_ACP_STREAM=0` 同时停用两项增强。

自适应完整保留官方原文，包括官方的开场建议。beforeFirstTool 只调节简洁与详细模式的额外开场提醒。minIntervalMs 只影响补充提醒。空消息、工具调用和未获回应的提示不重置计时。无需改写 Bot 设定，也不限制语气、格式或正文长度。

ACP 自适应在前台已公开的工具卡上，等待约 12 秒及 60 秒时各尝试一次标准 tool_call_update 标题更新，保留原工具 ID。审批等待暂停计时，终态更新恢复原标题。客户端可忽略标题变更，中断且无终态包时可能保留旧标题。官方 rc.1 和 rc.2 均拒绝同会话并发 prompt，客户端应保留排队、取消或重发的原生选择。插件不会替用户重发、伪造采纳或向正文添加计时消息。

ACP 按官方顺序在当前智能体作用域注册 dsh-acp-stream:progress，轮次结束退役。附加提示由宿主按正常流程保存在会话中，可能增加输入 token。等待反馈不产生新的模型调用，也不使用私有协议。

仅在当前智能体认领与 ACP 准入关联的消息 ID 时生效。若无法匹配则跳过。后台自主轮次不额外提醒。自动化若用普通用户请求发起任务，协议层可能无法识别其来源。无人值守、外部投递或严格格式任务建议单独使用 native。实际汇报取决于模型，展示与折叠由客户端决定。

恢复同一会话时，已加载的插件通过已验证的 DSH 系统提示模块定向停用旧指引，包括切回 native 或关闭流式的情况。历史记录会保留。卸载、跳过插件或系统提示模块版本不匹配时无法保证退役，建议新建会话。

## 客户端兼容范围

面向通过标准输入输出连接受支持 DSH 的 ACP v1 客户端。本地 Bot、项目聊天、编辑器和自研客户端共用一条消息通道，不依赖客户端名、Bot 目录、外部消息命令或厂商扩展。[能力协商](https://agentclientprotocol.com/protocol/v1/initialization)、工具调用和授权仍由宿主管理。宿主版本保护始终生效。

- 从 `session/update` 的 `agent_message_chunk` 接收公开正文。按会话隔离，保持事件顺序。有 `messageId` 时可按 ID 分组。仅追加文字的客户端可以得到正文，但会丢失消息边界。不要用预览 ID 关联历史记录。
- 模型在调用工具前生成了公开进度，客户端就可以在任务中途展示。只有工具调用时，插件照常转发官方工具事件，不虚构进度。默认模式不添加指令。可选汇报功能不依赖 Bot 配置，也不调用外部消息工具。
- 交互任务可选用“首次调用工具前简述计划，每完成关键阶段用普通正文报告已核实的结果，随后在同一轮继续工作”作为偏好。外部投递与无人值守任务各自保留原有规则。
- 客户端测试使用真实 DSH 与模拟模型，覆盖无客户端身份的原始 JSON-RPC、声明文件和终端能力的 SDK 客户端、声明表单能力的 SDK 客户端。这些协议测试不能替代具体应用的界面、时延和真实模型行为验收。

## 消息语义

- 只订阅官方 ACP 创建或恢复成功的 Agent 和会话实例。按轮次、步骤、尝试、帧修订号和索引跟踪。支持已绑定会话的后台轮次。重复旧帧忽略，断点后等待提交。
- 复用宿主 `BlockAssembler` 组装首个公开文本块。首段立即排队，后续约 12 毫秒合并一次。慢写入期间合并草稿，每次尝试最多预览 131072 个 UTF-16 单元。图片、工具、后续块和超限部分保留在官方提交路径。
- 所有写入共享一条串行队列。只扣减本地写入成功且匹配首块的前缀。临时写入拒绝时保留未写部分，真实 Web Stream 永久错误时结束连接。ACP 通知没有送达确认，断线时无法保证恰好一次或自动补发。
- 预览使用随机 UUID，同一消息的正式余量沿用它。DSH 持久消息 ID 在提交时才产生，不改磁盘记录。当前官方支持 `session/resume`，不回放历史。若客户端自行合并旧记录，请清理本地临时视图，不能用预览 ID 关联持久记录。
- ACP v1 没有通用撤回。已发送内容在重试、废弃或改写时会追加中断标记，新结果另起消息。只拼接所有文本的客户端会看到废弃片段。需要严格提交语义或严格保持思考与正文相对顺序时请停用预览。
- 不新增思考、参数或工具输出的流式转发。原生提交可能含 `agent_thought_chunk`，它可能晚于早到的正文。工具进度保持官方开始、完成或失败，授权继续由官方提供单次允许和拒绝。等待前一条官方更新时可跳过下一步预览。后台图像转换失败时，已发出的预览要等下一条有序更新才能分隔。没有预览的后台转换失败可能暂时只显示整段，直到下一次前台请求正常完成或重连。

## 开发验证

在源码目录执行 `npm test`。下列命令把实际 CLI 入口作为参数传入，测试在临时目录启动独立 DSH 和本地模拟模型，不需要真实凭据或模型请求。PowerShell 也支持这里的 `$(npm root -g)`。

```sh
node test/integration.mjs "$(npm root -g)/@deepseek-ai/dsh/lib/bin.js"
node test/clients.mjs "$(npm root -g)/@deepseek-ai/dsh/lib/bin.js"
npm pack --ignore-scripts
node test/check-package.mjs ./dsh-acp-stream-0.9.2.tgz
node test/package.mjs "$(npm root -g)/@deepseek-ai/dsh/lib/bin.js" ./dsh-acp-stream-0.9.2.tgz
node test/progress-integration.mjs "$(npm root -g)/@deepseek-ai/dsh/lib/bin.js" ./dsh-acp-stream-0.9.2.tgz
node test/timeline-integration.mjs "$(npm root -g)/@deepseek-ai/dsh/lib/bin.js" ./dsh-acp-stream-0.9.2.tgz
node test/wait-integration.mjs "$(npm root -g)/@deepseek-ai/dsh/lib/bin.js"
```

升级支持范围时先比对官方事件、消息转换和会话契约，再更新摘要并运行完整验证。参考 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 与 [ACP](https://agentclientprotocol.com/protocol/prompt-turn)。

本项目独立开发，遵循 MIT 许可证。上游 DeepSeek Harness 版权归 DeepSeek 所有，沿用其 MIT 归属声明。
