# 两次插话，一次工具等待 · Two follow-ups during one tool call

[中文指南](../README.zh-CN.md) · [English guide](../README.md)

这组三张截图取自 Windows 上隔离运行的 DeepSeek Harness 桌面渲染器，使用 DSH Live 0.9.0 自适应模式。模拟服务提供了库存核对任务和耗时工具，测试在同一轮中依次发送两次补充要求。截图只展示对话区域。

Captured in an isolated Windows Desktop renderer with DSH Live 0.9.0 in adaptive mode. A synthetic provider simulates a warehouse audit and a slow tool. The test steers the same turn twice. Only the conversation area is shown.

## 1 · 等待工具返回 / Waiting for the tool

持续执行达到阈值时，原来的运行状态行会补上等待原因。图里的秒数来自宿主。

Once execution crosses the wait threshold, a hint appears on the existing running line. The elapsed time comes from DSH.

![运行状态行显示等待工具返回 / Waiting for tool result](./images/waiting.png)

## 2 · 两条消息分别确认 / Separate receipts

第一条要求去掉重复单号，第二条要求列出差异最大的三个仓库。官方收件箱确认插话后，每个可明确识别的消息下方都有自己的回执。工具仍在运行。

The user asks to deduplicate records and then to list three warehouses. Each unambiguous message gets a receipt after the host confirms steering. The tool is still running.

![两条插话分别显示已收到 / Both follow-ups received](./images/steered.png)

## 3 · 纳入同一轮 / Included in this turn

工具返回后，两个回执分别更新为“已纳入本轮”。这只确认输入进入本轮。核对最终结果才能判断模型是否落实两条要求。需要终止当前操作时，请使用宿主的停止按钮。

After the tool returns, both labels change to “Included in this turn”. Inclusion confirms input delivery to the turn. Check the result to verify that the model followed each request. Use the host Stop button to cancel work.

![两条消息都已纳入本轮 / Both inputs included](./images/included.png)

## 验证边界 / What these captures establish

静态截图记录了这次测试中的三个可见状态。它们无法测量首次显示延迟。重新挂载界面会重置等待计时，后台窗口的辅助功能读数也可能滞后。ACP 客户端自行决定如何显示正文、工具和计划。

These frames show rendered states in one controlled run. They cannot establish first-paint latency. Remounting resets the wait clock and background accessibility readings may lag. ACP clients render text, tools and plans independently.
