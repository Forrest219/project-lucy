# REQ-0149 Schema Manifest 条目内度量不进入问数编译

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。不是功能 Spec，不构成开发授权 |
| 稳定 ID | `REQ-0149` |
| 类型 | 事故修复 |
| 优先级 | P1（不入既有核心分母） |
| 阶段 | S0（仅在未开 Spec 前暂记；2026-12-06 按 v1.5 字典由 S1 同步；开立 Spec 后以 Spec 头部「阶段」格为唯一事实源） |
| 目标版本 | — |
| 授权边界 | 入池不等于立项，不等于终稿确权，不等于开发授权。本条尚未起草 Spec。未授权前禁止改运行代码 |

## 来源与背景

2026-12-01 在 ksc 上，所有者执行层重载已经是 `succeeded`／`verified`，`lucy_read_source` 的描述已更新，`semantic-layer/starrocks-prd/_schema/ads.yaml` 条目里的 `active_headcount` 与 `headcount_total` 仍然问不到。把同一批度量写入独立源文件 `semantic-layer/starrocks-prd/ads_hr_headcount_summary.yaml` 并再次发布、重载之后，问数才返回 8 人，SQL 带上度量过滤。

同连接的 `v_token_discount_daily` 能问到度量，是因为度量写在 `semantic-layer/starrocks-prd/v_token_discount_daily.yaml`，不在 Schema Manifest 条目里。

连接页上传已有 `OVERLAY_FIELD_IN_MANIFEST`：`grain`／`measures`／`segments` 不应写入 Schema Manifest。语义资产正式发布这条路径当时没有这道门，治理面还会把 Manifest 里的度量回显出来。

Lucy 侧路径约定见 `webui/server/semantic-layer.ts`：Manifest 是 `semantic-layer/<connection>/_schema/<schema>.yaml`，overlay 是 `semantic-layer/<connection>/<source>.yaml`。

## 期望方向

问数编译要认的度量，以独立源文件为准。纯 Schema Manifest 路径不得再静默变成「发布已接受、问数没有这个度量」。

产品选择还没定：可以在语义发布校验时拒绝条目内的 `measures`／`segments`，沿用已有那句「业务语义字段应写入 semantic overlay，不应写入 Schema Manifest」；也可以在发布前把条目展开成独立源文件。两条都不要改 KTX 源码。

选定之前不写 Spec，不改运行代码。

## 边界

- [REQ-0148](REQ-0148-semantic-publish-execution-reload.md) 只保证这种发布不得被确认成问数面已装载。它不实现拒绝，也不实现自动展开。
- 不处理发布底稿取错造成的描述回退。
- 不改导航。目标版本保持「—」，不写入 `docs/releases/v0.35.0-scope.md`。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 现场记录：`Inbox@Projects/20261201-1043-lucy-ksc-audit-trace.md` §5；`Inbox@Projects/20261201-1123-lucy-semantic-publish-ktx-reload-gap.md` §9
