# 大批量选表导入／启用写韧性 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | 大批量选表导入／启用写韧性 Plan |
| 文档类型 | Plan |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor |
| 委托人 | xingchen |
| 基于材料 | [Spec](../specs/lucy-20261202-bulk-table-onboard-write-resilience-spec.md) v1.0 |
| 适用范围 | 实施基线。开发授权已获得（2026-12-02「Implement the plan」） |
| 输出位置 | docs/plans/lucy-20261202-bulk-table-onboard-write-resilience-plan.md |
| 稳定 ID | REQ-0162 |
| 状态 | S5｜功能合同收口（2026-12-07）。实现随 `160e5945` 合入 `lucy-v0.40`；UAT **PASS**（[bto-r2](../qa/uat/suites/bulk-table-onboard/runs/2026-12-07-cursor-bto-r2/report.md) 全 9 项）；[收口记录](../reviews/2026-12-07-req0162-s5-closure-record.md)。仅覆盖 2k–5k 现行合同；≠ B 档 ≥8k 升档合同闭环；≠ 可上线 |
| 授权边界 | 委托人 2026-12-02「Implement the plan」，范围限配对 Spec v1.0，见[授权记录](../reviews/2026-12-02-req0162-authorization.md)。 |
| 验收 | [UAT-SUITE-BULK-TABLE-ONBOARD](../qa/uat/suites/bulk-table-onboard/suite.md) 对应 SC-01–SC-08。 |

## 目标

落地 Spec SC-01–SC-08：5000 表前台分批读／写 Manifest（末次 reload）、启用表一次落盘＋settle 软 pending、启用表单飞 429、写窗展示读零 `DISPLAY_SNAPSHOT_BUSY`。

## 开工前置

以配对 Spec v1.0 和现有授权记录为实施边界。场景验收前准备 Docker 规模档及 2000／5000 张可选表夹具。

## 实施顺序

1. **上传 defer reload**：[`catalog-assets.ts`](../../webui/server/catalog-assets.ts) 与类型／API 体增加 `deferCatalogReload`；为 true 时跳过 `reloadCatalog`，响应标记 `deferred`。
2. **前端分批写 Manifest**：[`prepareSchemaStructure.ts`](../../webui/src/lib/prepareSchemaStructure.ts) 增加 `writeManifestInChunks`（批 150、阈值 ≥200）；[`SchemaStructurePrep.tsx`](../../webui/src/components/SchemaStructurePrep.tsx) 进度＋取消。
3. **启用表软 settle＋单飞**：[`index.ts`](../../webui/server/index.ts) `PUT .../enabled-tables`：settle 失败不抛 503；进程内非 dryRun 单飞 429；[`TableWhitelist.tsx`](../../webui/src/pages/connections/TableWhitelist.tsx) 消费 `executionRuntimePending`。
4. **单测**：defer reload；chunk writer 中间批 defer；启用表 settle 软 pending；单飞 429。
5. **UAT 套件登记**：`UAT-SUITE-BULK-TABLE-ONBOARD`（本轮可 NOT RUN；规模档实跑另排）。

## 验收

按 BTO-01–08 核对分批读写、单次落盘、并发反馈、可续跑和同窗 MCP。记录前台浏览器与接口耗时，水位不达标按套件记 BLOCKED。

## 完成定义

- Spec 合同路径代码与单测绿。
- 产品路径无「循环完整 PUT 启用表」。
- 测试台套件已挂 INDEX／e2e-ledger；规模实跑与判定按套件写入跑次和 INDEX。

## 风险

- 累积 YAML 分批上传仍有 O(批次数) 写盘；靠跳过中间 reload 降屏障成本。
- 启用表单飞不等于 REQ-0144 全路径；叠写其它配置仍可能并存。
- 5000 表 UAT 依赖规模夹具；缺水位记 BLOCKED，不得 lean PASS。
