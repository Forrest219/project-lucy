# 跑次目录

本目录保存 `UAT-SUITE-RLS-ANALYTICAL-SHAPES` 的跑次证据。

- 文件名：`YYYY-MM-DD-<agent>-<short>.md`
- 当前状态：**NOT RUN**（v0.5-draft 设计期起草；终稿未确权、未获安全 Owner 评审签字、未获运行代码开发授权）
- 跑次须写明候选 `gitSha`、镜像摘要、`gitDirty`、夹具档位（`lean`）与是否复用命名卷，并按 Spec `SC-01`–`SC-16` 记录覆盖情况。
- 收尾统一 `docker compose down` 保留命名卷；不得用 `-v`。
