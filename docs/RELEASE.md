# DSH Live release checklist · 发版检查

A single reviewed commit should identify the source, both archives and the support matrix. The historical `v0.9.0` tag records the original baseline. Building the later `main` for that version can produce different documentation bytes. Build release archives from the intended version tag. Treat CI artifacts as previews tied to their commit.

正式安装包以同一份经过审查的源码快照为准。`v0.9.0` 保留历史基线。预览包对应具体提交，不能仅用文件名辨认。以下流程用于准备和核对产物，仓库公开、GitHub Release 与 npm 分发各自决定。

1. Record the commit and version, and review the CLI and Desktop support matrix. Confirm that the candidate's Git tag, when authorized, resolves to the same commit.
2. In a clean export of that commit, build and check both bundles. From the directory containing only the two candidate archives, generate a standard checksum file with `sha256sum *.tgz > SHA256SUMS` and verify it with `sha256sum -c SHA256SUMS`. Each line contains its digest, two spaces and the exact archive filename.
3. Install and remove the exact ACP candidate in a throwaway profile. Verify Desktop installation through its plugin manager, restart, adaptive mode and uninstall in a separate profile. Verify Desktop upgrade and rollback in an isolated profile. Check each candidate against the support matrix and document pending platforms.
4. Review the tracked tree, history and build outputs for sensitive material. Confirm a working private reporting channel before announcing a public release. If distributing via GitHub, attach both checked archives and the checksums to the authorized release for this version.

```sh
node test/check-repository.mjs
npm run pack:desktop
npm pack --ignore-scripts
node test/check-package.mjs ./dsh-desktop-progress-0.9.2.tgz
node test/check-package.mjs ./dsh-acp-stream-0.9.2.tgz
```

Run the repository scan in the Git checkout. The build and archive checks also work in a clean source export. Current verification records and pending hosts are described in the [English guide](../README.md) and [中文指南](../README.zh-CN.md).

## 后续版本发布 / Subsequent releases

1. 在根目录 `package.json`（ACP）和 `packages/dsh-desktop-progress/package.json`（桌面）同步版本号，补齐 `CHANGELOG.md`。要新增支持的宿主版本或平台，先实测，再更新对应安装包的兼容声明。
2. 用同一个验收提交构建两个候选包，完成 DSH rc.1、rc.2 的 CLI 作业，核对 CI 与本地验收包的 SHA-256。桌面按对应的 Windows 宿主版本完成[升级与回退验收](#桌面升级与回退验收)。
3. 获得发版授权后，将新标签指向该验收提交，上传桌面 `.tgz`、ACP `.tgz` 和 `SHA256SUMS`。匿名下载并核对哈希，再更新市场条目。保留上一版 Release 及其附件，供已安装用户回退。

## 桌面升级与回退验收

以从 `v0.9.2` 升到下一版为例，使用独立的 Windows 桌面 profile。发版前可用已校验的旧版 Release 包和新版候选包验证插件管理器路径。市场同步后，再验证已安装旧版的用户在市场里看到的更新入口和实际安装版本。

1. **建立旧版基线。** 在独立 profile 安装并启用已发布的旧版，重启确认版本。保留旧包及相应的 `SHA256SUMS`，备份该 profile 的配置，记录插件来源、`mode`、已设置的时间线和其他插件状态。保留一个测试会话，供升级和回退后检查。
2. **原位升级。** 在同一个 profile 里，市场或官方插件管理器提供更新时，先核对它选中的版本和下载来源，再使用该入口。只有固定归档安装入口时，走插件管理器的「卸载旧包 → 添加新版 `.tgz` → 立即启用 → 重启」流程，并检查原有模式配置。若旧版通过手工方式安装，退出桌面后只切换该插件条目的版本目录，保留两个版本目录及同一个插件 ID。[桌面安装说明](../README.zh-CN.md#在-windows-桌面-rc2-安装) · [dsh-market 更新说明](https://github.com/dsh-market/dsh-market#features)
3. **验证升级结果。** 重启后确认安装版本和实际加载版本一致，profile 中只有一份生效的桌面插件。自适应模式下核对版本提示和本轮变更所影响的等待提示、插话回执等行为，确认原有模式、时间线设置及其他插件仍生效，原测试会话可打开并继续。记录市场是否提供了更新入口，以及实际走通的路径。
4. **验证退回旧版。** 通过插件管理器卸载新版，再安装并启用已校验的旧版 `.tgz`，保持原 profile 和会话。若是手工安装，退出桌面后恢复原插件条目的旧版本路径。重启检查旧版确实加载，新版没有重复启用，原模式、时间线设置和测试会话均仍可用。如果隔离宿主无法启动，用升级前的 profile 配置备份恢复，再复验旧版。记录宿主版本、两版包哈希及升级和回退结果。

## 更新市场现有条目

Awesome DSH Plugins 中的桌面条目是 `data/plugins/LYW206817__dsh-live--packages-dsh-desktop-progress.yml`。条目 URL 指向桌面子目录 `packages/dsh-desktop-progress`。市场从固定 Release 标签下的子包清单读取版本和宿主要求，因此只发新的 GitHub Release 时，原 `tarball` 仍指向旧包。[社区贡献指南](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/blob/main/contributing.md#github-release-statistics--github-发行统计)

1. 新 Release 的桌面附件通过匿名下载和哈希校验后，更新上述同一份 YAML。普通版本只替换 `tarball`。功能说明或已验收的兼容范围发生变化时同步更新描述，保留桌面条目的 `url`、`name` 和适用分类。假设下一版是 `v0.9.3`，对应的字段写法如下。

   ```yaml
   tarball: https://github.com/LYW206817/dsh-live/releases/download/v0.9.3/dsh-desktop-progress-0.9.3.tgz
   ```

2. 核对该标签的桌面子包清单与归档内的清单一致。上次收录 PR 已合并时，提一个仅修改该 YAML 的更新 PR。若首条收录仍待审，并且希望首发上架就用新版，在原 PR 中更新同一份 YAML。目录的两份 README 由上游生成。[条目更新规则](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/blob/main/contributing.md#how-submissions-are-reviewed--收录如何评审)
3. 等 `PR check` 和 `Submission gate` 通过、维护者合并、市场目录同步后，在市场搜索 `LYW206817/dsh-live#dsh-desktop-progress` 或 `dsh-desktop-progress`。检查实际安装入口指向新版桌面 `.tgz`，再匿名下载并核对 SHA-256。按[桌面升级与回退验收](#桌面升级与回退验收)检查已装旧版用户的升级入口，记录新版是否可搜、可装、可从旧版升级。
4. 若需撤回市场中的新版入口，按同一流程把同一份 YAML 的 `tarball` 指回上一版已验证的桌面包，同步恢复对应的兼容描述。目录同步后核对安装入口。已经升级的用户在原 profile 按桌面回退步骤重新安装旧包。
