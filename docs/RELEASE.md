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

For the Awesome DSH Plugins Desktop listing, use the `packages/dsh-desktop-progress` subdirectory and the Desktop `.tgz` attached to the fixed version tag. The catalog reads the hosted subpackage manifest at that tag. Verify that it matches the manifest inside the archive before submitting the entry. [Community contribution guide](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/blob/main/contributing.md)
