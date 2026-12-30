# Contributing to DSH Live

[中文使用说明](./README.zh-CN.md) · [English guide](./README.md) · [Security](./SECURITY.md)

Work from the source tree with Node.js `^24.22.3 || >=26.13.1` and npm. The plugin has no runtime dependencies to install. For CLI integration, use a supported DSH build and pnpm. Desktop integration also requires an isolated Desktop runtime, Playwright and Chromium.

## Reproduce first

1. Describe what changed in Desktop, ACP or both. Prefer a minimal failing test and synthetic data.
2. Keep native defaults, permissions, tool semantics and compatibility checks intact. Test the fallback when the host differs. For a new host, review its event order, message conversion and module fingerprints first.
3. Keep desktop rendering local to Desktop. Use public text only for ACP previews. Preserve the upstream MIT notice.
4. Include the observed result, test commands, host versions and any gaps. Update both guides for user-facing changes.

## Verify a checkout

```sh
npm test
node test/check-repository.mjs
npm run pack:desktop
npm pack --ignore-scripts
node test/check-package.mjs ./dsh-desktop-progress-0.9.1.tgz
node test/check-package.mjs ./dsh-acp-stream-0.9.1.tgz
```

Set `DSH_TEST_HOST` to the absolute path of the installed `@deepseek-ai/dsh/lib/bin.js` to include the host compatibility test. Without it, one test is skipped. Use the [integration commands](./README.md#test-from-a-source-checkout) for ACP and the [Desktop instructions](./README.md#separate-desktop-plugin) for renderer changes.

The [workflow](./.github/workflows/ci.yml) runs against both supported CLI versions on Ubuntu. It builds the two local archives, checks the file lists, compares contents, scans for sensitive patterns and exercises stdio with a mock provider. For pushes to main and manual runs, the rc.2 job retains the archives and checksums for seven days. Check both jobs before using an artifact. Desktop rendering requires a separate test.

## 中文协作约定

先用合成输入复现问题，补回归测试。保留默认原生模式、版本校验、权限与工具语义。新增宿主版本前应检查真实事件顺序、消息转换和模块指纹。桌面显示与 ACP 独立验证。用户可见的变更请同步中英文说明。

上方命令用于本地检查。设置 `DSH_TEST_HOST` 指向官方 CLI 入口可包含真实宿主兼容性测试。请列出实际覆盖的版本、运行命令、结果与未验证场景。只提交必要文件，保持示例可公开分享。安全问题请先阅读[安全说明](./SECURITY.md)。

Versioned distribution steps are listed in the [release checklist](./docs/RELEASE.md). 发版产物与校验流程见[发版检查](./docs/RELEASE.md)。
