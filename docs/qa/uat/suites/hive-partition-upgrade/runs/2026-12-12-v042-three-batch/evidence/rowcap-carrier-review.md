# Boundary rowCap 载体复核

2026-12-12，只读复核 `boundary-golden-40.json`（SHA256 `039369acdcf9403b876b9283d6771c7dcacd4f2a0a75b35212d65895cd5a8789`），未执行产品脚本、MCP、数据库查询或环境变更。本记录核对既有脱敏回执的一致性，不新增产品执行证据，不代替 site 原题或显式取全验收。

**结果：40个原查询臂均未发现 rowCap 不一致。**

逐臂核对了请求 limit、`requestedLimit`、`effectiveLimit`、`maxLimit`、`workloadClass`、`clamped`、`returnedRows`、`mayHaveMore`；同时核对 content text 中 `rowsSummary.count`、回执 `comparison.actualSummary.rowCount`、`_meta.lucy.result.rowCount` 与独立Oracle总数。

- interactive 的 maxLimit 为1000，integration 为10000；effectiveLimit 为请求和身份上限的较小值，clamped 与请求是否超过上限一致。
- content text 与 `_meta.lucy.answer_verifiability` 的 rowCap 40/40相同；实际返回数组计数与两个统计载体40/40相同。
- `mayHaveMore` 与本轮独立Oracle尚有未交付结果的情况40/40一致。该比较只覆盖本文件已有场景，不扩展为任意上游截断合同证明。
- `structuredContent` 在 API-17/18 的双身份共4臂存在；这4臂三载体 rowCap 和各自行数摘要完全一致。
- 其余36臂明确记录 `carriers.structuredContent=omitted_not_object`，未生成一个不存在的 structuredContent。按 REQ-0221 SC-06 的允许形态读取，不把它记成载体冲突，也不声称40臂均具有三个载体。

API-17/18 的三字段 MAX 加六维分组仅为聚合诊断：integration 分别返回1705、3409组，interactive 均返回1000组并正确披露限额。它们不是主表1706、3411行原始明细或取全证据。原请求中增加 MAX 的结果不能替代无度量、保NULL及重复的用户目标。

本记录使用只读 `jq` 从既有 JSON 提取并比较字段，差异集合为空；未修改原始40臂回执。
