# 大批量选表导入／启用写韧性（2000～5000）

| 元数据 | 内容 |
|---|---|
| 文档名称 | 大批量选表导入／启用写韧性（2000～5000） |
| 文档类型 / 版本 | 功能 Spec／**v1.0** |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor |
| 委托人 | xingchen |
| 基于材料 | 会话「一次性选 2000／5000 表 503」讨论；方案计划「大批量选表零阻塞」；[REQ-0132](../backlog/entries/REQ-0132-write-window-zero-503-and-io-relief.md)；[大 Schema 接入 Spec](lucy-20261115-large-schema-ingestion-spec.md) |
| 适用范围 | 功能合同。开发授权已获得（2026-12-02 委托人「Implement the plan」）。≠ 可上线 |
| 输出位置 | docs/specs/lucy-20261202-bulk-table-onboard-write-resilience-spec.md |
| 稳定 ID | REQ-0162 |
| 台账号 | 无 |
| 阶段 | S5 |
| 状态 | S5｜功能合同收口（2026-12-07）。委托人 2026-12-02「Implement the plan」确权并授权。实现随 `160e5945` 合入 `lucy-v0.40`。UAT **PASS**（[bto-r2](../qa/uat/suites/bulk-table-onboard/runs/2026-12-07-cursor-bto-r2/report.md)：隔离 `target-10k` 2C/4Gi，干净提交 `babd96ee`／`gitDirty=false`，前台 Chromium 1920×1080 分列计时，`BTO-R0`＋`BTO-01`–`BTO-08` 全 9 项 PASS）；[收口记录](../reviews/2026-12-07-req0162-s5-closure-record.md)。**边界：仅覆盖现行 2,000–5,000 表合同；B 档 ≥8,000 表升档合同（GAP-SCALE-CEILING）另开 Spec，未闭环。≠ 可上线** |
| 授权边界 | 允许改本条合同范围内运行代码与测程。不授权改 Schema 多选、REQ-0118 元数据入库、REQ-0134 域锁拆分 |

### Changelog

| 版本 | 变更 |
|---|---|
| v1.0 | 2026-12-02 初稿即定稿实施基线：分批读／Manifest 末次 reload／启用表单次落盘＋settle 软 pending／启用表单飞 429／取消续跑；配对 Plan／UAT |
| v1.0（收口） | 2026-12-07 bto-r2 全 9 项 PASS（2k–5k 合同）→ S5 收口；[收口记录](../reviews/2026-12-07-req0162-s5-closure-record.md)。仅覆盖 2,000–5,000 表现行合同；≠ B 档 ≥8k 升档合同闭环；≠ 可上线 |

## 闭口层级

- 层级：功能合同
- 本条承诺：在 Docker 规模档（或 target-3m）下，治理方一次勾选最多 **5000** 张表，经读结构 → Manifest → **一次**启用表落盘可成交；过程可取消；写窗展示读不因本流水线出现 `DISPLAY_SNAPSHOT_BUSY`；启用表 settle 失败不得把已写入伪装成整单硬失败 503。
- 本条出口：SC-01–SC-08 在 `UAT-SUITE-BULK-TABLE-ONBOARD` 有跑次。
- 不在本条出口：Schema 多选；后台异步任务；全量配置写入会话／全局限额（REQ-0144）；元数据入库（REQ-0118）。
- 上线关系：本条收口不表示可上线。

## Terminology Compliance

This feature follows the [Lucy 产品术语标准](../../webui/docs/00-product-terminology-standard.md)。

New terms: None.

沿用：Schema Manifest、启用表范围、刷新本地目录、本地目录。不新增一级／二级菜单或页内 Tab。内部用语 `deferCatalogReload`／`executionRuntimePending` 不进用户主文案；用户可见进度用「正在读取字段」「正在写入 Manifest」「正在保存启用表／同步目录／策略／执行层」语族。

## 受影响画像

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向补偿 |
|---|---|---|---|---|---|
| P1 问数方 | 大批量导入占满事件循环，问数／探针易 503 | 写窗有界；同窗 MCP 仍可成交 | ↑ | SC-07 | — |
| P2 治理方 | 一次勾选 2000～5000 表易 503／假死；取消无续跑 | 前台分批进度可取消可续；启用表一次落盘 | ↑ | SC-01–SC-06、SC-08 | 中间批失败可重试同批；取消后已写入子集诚实可见 |
| P3 运维方 | 叠写放大写窗 | 启用表保存单飞 429 | ↑ | SC-05 | Retry-After 提示稍后重试 |
| P4 管理层 | 写窗连带概览 503 | 展示读沿用 0132 SWR | ↑ | SC-06 | 写期间可陈旧，写完收敛 |

## 第一性原理

| 新约束 | 合法用户逃生 |
|---|---|
| Manifest 中间批不 reload | 末次／显式完成导入必 reload；可手动刷新本地目录 |
| 启用表禁止 N 次完整 PUT 作为产品路径 | 一次最终保存；草稿可预览 |
| settle 失败不硬 503 整单 | 返回已写＋pending；可稍后同步执行层 |
| 启用表保存单飞 | 429 无副作用；1s 后同输入重试 |

## 范围与非目标

**在范围**

1. 读结构：沿用每批 ≤50＋缩批；UI 总进度／取消；5000 臂验收。
2. Manifest：`deferCatalogReload`；分批写入（批大小冻结 **150**；阈值 ≥200 启用分批，否则单次上传）；中间跳过 reload；末次 reload。
3. 启用表：一次 `PUT` 最终全集；ops-step 分段对前端可消费；`settleExecutionRuntime` 失败 → 200＋`executionRuntimePending: true`（配置已落盘）；进程内启用表写单飞 → 429 `CONFIG_WRITE_BUSY`。
4. 写窗连带：以启用表大保存为写源，展示读 0×`DISPLAY_SNAPSHOT_BUSY`（复用 0132）。

**非目标**：Schema 多选；后台 job；REQ-0144 全路径准入（本条仅启用表单飞子集）；拆全域发布锁。

## 技术方案

### A. 读结构

沿用 [`lucy-20261115-large-schema-ingestion-spec.md`](lucy-20261115-large-schema-ingestion-spec.md) `MAX_TABLES_PER_CALL=50` 与客户端缩批。`SchemaStructurePrep`／`prepareSchemaStructure` 暴露 `已读/总数` 与取消；取消停后续批，已读结果保留。

### B. Manifest 分批与 defer reload

- `POST /api/catalog/assets/upload` 增加可选 `deferCatalogReload`（默认 `false`）。为 `true` 时写盘与镜像仍执行，**跳过** `reloadCatalog`；响应 `reload.status` 为 `deferred`（或等价），`reloadRunId` 可空。
- 客户端：表数 ≥200 时按 **150** 张分批累积写入（每批上传当前已累积 YAML，`confirmOverwrite` 按需）；中间批 `deferCatalogReload: true`；末批 `false` 或末批后显式 `POST /api/catalog/reload`。
- 禁止产品路径在启用表上循环完整保存。

### C. 启用表一次落盘

- 仍一次 `PUT /api/connections/:connId/enabled-tables`（`dryRun: false`）提交最终全集。
- `ktx.yaml` 写入成功后，`settleExecutionRuntime` 抛错不得再抛成请求级 503；响应 `written: true` 且 `executionRuntimePending: true`。
- 同进程同时只允许一笔启用表非 dryRun 写；第二笔立即 429 `CONFIG_WRITE_BUSY`，`Retry-After: 1`，文案「配置写入较多，请稍后重试。」（与 REQ-0144 码对齐，范围仅本路径）。

### D. 写窗连带读

不重开 0132 合同。UAT 必须以启用表大保存为写触发源复核展示读。

## 核心流程（伪代码）

```text
读取所选表的结构，每批最多 50 张；取消时停止发后续批次
当选表数达到 200：
  按每批 150 张生成累计 Manifest
  中间批落盘并延后目录重载；末批完成后重载一次
  取消时保留已写子集，按已写进度续跑
否则按现有单批上传流程完成
提交启用表最终全集：
  若已有非 dryRun 启用表写在途，返回可重试的 429
  取得写入资格后一次落盘，再等待问数运行时确认
  若已落盘但确认失败，返回已写入且运行时待确认
  结束时释放本次写入资格
```

## 验收标准

| ID | 断言 | 证据 |
|---|---|---|
| SC-01 | 勾选 2000 表：分批读完，单次 schema-structure 响应有界，无「无进展」死循环 | UAT BTO-01 |
| SC-02 | 勾选 5000 表：同 SC-01 | UAT BTO-02 |
| SC-03 | Manifest 分批写入：中间批无全连接 catalog reload；末次后 sources／tables 可见 | UAT BTO-03；单测 |
| SC-04 | 启用表一次 PUT 成交；前端不得循环完整 PUT | UAT BTO-04；代码门禁／单测 |
| SC-05 | 启用表写在途时第二笔非 dryRun → 429 `CONFIG_WRITE_BUSY`，无落盘 | 单测；UAT BTO-05 |
| SC-06 | 启用表大保存写窗内展示读 0×`DISPLAY_SNAPSHOT_BUSY` | UAT BTO-06 |
| SC-07 | 同窗至少 1 路已授权 MCP 问数成功 | UAT BTO-07 |
| SC-08 | 中途取消：已写入 Manifest 子集可查；可续跑 | UAT BTO-08 |

## 配对

- 需求：[REQ-0162](../backlog/entries/REQ-0162-bulk-table-onboard-write-resilience.md)
- Plan：[lucy-20261202-bulk-table-onboard-write-resilience-plan.md](../plans/lucy-20261202-bulk-table-onboard-write-resilience-plan.md)
- UAT：[UAT-SUITE-BULK-TABLE-ONBOARD](../qa/uat/suites/bulk-table-onboard/suite.md)
