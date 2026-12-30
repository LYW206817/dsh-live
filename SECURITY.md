# Security · 安全说明

## Report privately

If a bug could expose data, change permissions or run untrusted code, contact the maintainer privately. Use GitHub’s private vulnerability reporting option when available. If no private channel is available, request a contact method without sharing vulnerability details.

Include the DSH and bundle versions, operating system, affected surface, impact and a minimal reproduction with synthetic inputs. Omit profiles, configuration dumps, tokens, chat records, provider responses, tool arguments and raw logs. Revoke any exposed credentials through the original provider.

## Scope

The preview targets the verified builds listed in the [guide](./README.md). Unknown builds should retain native behavior. Use trusted local profiles, clients, bundles and workspaces. Diagnostics are opt-in. Host applications can keep their own logs. ACP previews may be visible before the final message is committed.

## 私下报告

如涉及数据泄露、权限变化或执行不可信代码，请私下联系维护者。若仓库已提供 GitHub 私密漏洞报告入口，可优先使用。没有私密渠道时，仅询问联系方式，勿公开漏洞细节。

请提供宿主及插件版本、系统、受影响端、影响和模拟复现步骤。不要上传真实配置、凭据、聊天记录、工具参数或原始日志。已泄露的凭据应在原服务中撤销。

预览版的验证范围见[中文指南](./README.zh-CN.md)。请仅在可信本地环境中使用。诊断默认关闭，宿主可能保留日志。ACP 预览内容可能在最终提交前已经可见。
