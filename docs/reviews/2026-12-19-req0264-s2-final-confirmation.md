# REQ-0264 S2 终稿确权记录

- **确权日期**：2026-12-19
- **需求 ID**：`REQ-0264`（Schema Manifest 新增表追加与单表语义只读 MCP：`gov_schema_manifest_apply`、`gov_source_semantic_get`）
- **目标版本**：`v0.44.0`
- **阶段跃迁**：`S1` → **`S2`（终稿已确权）**
- **定稿版本**：Spec `v1.0` · Plan `v1.0` · UAT 套件 `v1.0`（`NOT RUN`）
- **确权人**：委托人（明确拍板“正式确权推进至 S2，请完善整个套件的登记状态”）
- **评审轨迹**：
  - [2026-12-18 第 1 轮评审](2026-12-18-req0264-spec-suite-review.md)：`BLOCKED`（4 P0 / 13 P1 / 10 P2）
  - [2026-12-18 第 2 轮 S2 对抗性评审](2026-12-18-req0264-s2-adversarial-review.md)：`BLOCKED`（6 P0 / 6 P1 / 4 P2）
  - [2026-12-19 第 3 轮 S2 复审](2026-12-19-req0264-s2-reverification-r3.md)：`PASS WITH MINOR NOTES`（0 P0 / 0 P1 / 3 P2，已随 `v1.0` 一并收口）

## 确权范围

- 冻结 `REQ-0264` 的 `gov_schema_manifest_apply`（单表 create-only、`defaultDryRun: true`、无锁内层 `writeSchemaManifestAppendLocked`、C4.9 锁内权威复核、单一审计来源 `mcp:gov_schema_manifest_apply`、`WAVE_A_OPS_WRITE_TOOL_NAMES` 与 `ctx.dataPlane` 契约）与 `gov_source_semantic_get`（四视图只读、`skipAuthorizedCounts: true`、独立原始 `manifest_yaml`/`overlay_yaml`、`history` 无 `actor`、`unified_diff`）功能合同。
- 冻结 `UAT-SUITE-OPS-SCHEMA-MANIFEST-MCP`（`OSM-R0` + `OSM-01`–`OSM-12`）验收用例与 `mip local` 量化退化红线；同步收口 Round 3 的 3 项 P2 文档注记（Plan 源码行号、`runs/README.md` 版本标签、备注复用既有 `readSourceTableRawYaml`）。

## 授权边界

- **已获**：**S2 终稿确权**（Spec / Plan / UAT 套件及全部台账、索引同步至 `S2` / `v1.0`）。
- **未获**：**S3 运行代码开发授权**、Docker UAT 执行授权与发布/上线授权。在另获 `S3` 显式授权前，禁止修改运行时代码或执行 UAT；当前 UAT 判定维持 **`NOT RUN`**。
