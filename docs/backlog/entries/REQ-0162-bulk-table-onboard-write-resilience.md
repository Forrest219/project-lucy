# REQ-0162 大批量选表导入／启用写韧性（2000～5000）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池条目 |
| 稳定 ID | `REQ-0162` |
| 类型 | 需求 |
| 优先级 | P1（不入既有核心分母） |
| 目标版本 | v0.40.0 |
| 授权边界 | 委托人 2026-12-02 明示「Implement the plan」（大批量选表零阻塞方案）＝本条终稿确权＋开发授权同批。阶段以 Spec 头部为准。入池不等于可上线。 |

## 来源与背景

- 提出日期／来源：2026-12-02／委托人（xingchen）。
- 现象：在连接接入／启用表路径一次勾选约 2000～5000 张表时，读结构、写 Schema Manifest、启用表保存及写窗连带读均可出现 503／卡死。
- 已核实分层：
  - 读结构已有每批 ≤50 的骨架（大 Schema 接入 Spec），缺 5000 臂进度／取消合同。
  - Manifest 今日一次整包上传并强制 `reloadCatalog`，中间不可分批跳过 reload。
  - 启用表 `PUT` 在写屏障内串行 catalog／policy／MCP settle；settle 失败会把「配置已写入」打成硬 503。
  - 展示读写窗零 `DISPLAY_SNAPSHOT_BUSY` 已由 [REQ-0132](REQ-0132-write-window-zero-503-and-io-relief.md) S5 收口，但启用表大保存作写源的复核仍须本条 UAT 覆盖。
- **禁止**把启用表拆成 N 次完整 `PUT`（每次都全量 reload）——写窗会放大约 N 倍。

## 期望方向

- 前台分批进度（一次勾选 → 自动分批 → 可取消）；不做后台任务队列；不改 Schema 多选。
- Manifest：按批追加／累积写入，**中间批跳过**全连接 catalog reload，**末次**一次 reload。
- 启用表：最终**一次**落盘；分段可观测；settle 失败 → 已写＋`executionRuntimePending`，不整单硬 503 伪装回滚。
- 同会话／实例叠写：启用表保存单飞（429）；全量会话／全局限额仍归 [REQ-0144](REQ-0144-config-write-admission.md)。
- 同窗展示读零 `DISPLAY_SNAPSHOT_BUSY`（复用 0132）；同窗已授权 MCP 问数仍可用。

## 边界与关联

- 非目标：Schema 多选；元数据入库（REQ-0118）；拆 `publish-coordinator`（REQ-0134）；后台 job／离开页通知。
- 前序：[REQ-0132](REQ-0132-write-window-zero-503-and-io-relief.md) · [大 Schema 接入](../../specs/lucy-20261115-large-schema-ingestion-spec.md) · [REQ-0144](REQ-0144-config-write-admission.md)
- [常青需求池](../README.md)
- [Spec](../../specs/lucy-20261202-bulk-table-onboard-write-resilience-spec.md) · [Plan](../../plans/lucy-20261202-bulk-table-onboard-write-resilience-plan.md) · [UAT](../../qa/uat/suites/bulk-table-onboard/suite.md)

## 收口状态（2026-12-07）

- **S5｜功能合同收口**：UAT **PASS**（[bto-r2](../../qa/uat/suites/bulk-table-onboard/runs/2026-12-07-cursor-bto-r2/report.md)：隔离 `target-10k` 2C/4Gi，干净提交 `babd96ee`／`gitDirty=false`，前台 Chromium 1920×1080 分列计时，`BTO-R0`＋`BTO-01`–`BTO-08` 全 9 项 PASS）；[收口记录](../../reviews/2026-12-07-req0162-s5-closure-record.md)。
- 边界：仅覆盖现行 **2,000–5,000 表**功能合同；B 档 ≥8,000 表升档合同（`GAP-SCALE-CEILING`）未闭环，另开 Spec。≠ 可上线。
