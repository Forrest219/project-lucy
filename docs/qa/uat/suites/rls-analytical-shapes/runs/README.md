# 跑次目录

本目录保存 `UAT-SUITE-RLS-ANALYTICAL-SHAPES` 的跑次证据。

- 文件名：`YYYY-MM-DD-<agent>-<short>/report.md`（同目录附 `run-*.json` 原始跑次证据）
- 当前状态：**PASS WITH FINDINGS**（**S5｜v1.2** 功能合同收口；≠ 可上线；≠ 发布取证）
- 最近跑次：[2026-12-20-mavis-req0137-lean-docker](./2026-12-20-mavis-req0137-lean-docker/report.md)（隔离 lean Docker、五方言、纯 MCP；legacy 10/10、partial 9/9、enabled 90/90，0 FAIL／0 BLOCKED；镜像 `sha256:17ec918c…`、`gitDirty=true`）
- 跑次记录候选 `gitSha`、镜像摘要、`gitDirty`、夹具档位（`lean`）、是否复用命名卷，并按 Spec `SC-01`–`SC-16` 记录覆盖情况。
- 收尾统一 `docker compose down` 保留命名卷；不得用 `-v`。
