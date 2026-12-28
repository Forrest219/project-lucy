# UAT-SUITE-REQ0199-AI-DATA-PRUNING-PROFILING

> **[验证边界](cases.md#验证边界)**　停止按总失败数返工。诊断对照不替代正式验收。

## 套件元信息

| 字段 | 值 |
| --- | --- |
| 套件 ID | `UAT-SUITE-REQ0199-AI-DATA-PRUNING-PROFILING` |
| 覆盖需求 | `REQ-0199`（`v0.46.0` AI 飞轮 `0.46-AI-W1` 第一顺位 `P1-0`；2026-12-28 自 `v0.45.0` 推迟；硬前置 `P1-26`／`REQ-030-047`） |
| 对应 Spec | [REQ-0199 Spec](../../../../specs/lucy-20261225-req0199-ai-data-pruning-and-profiling-spec.md)（`S4.2｜v1.0`） |
| 对应 Plan | [REQ-0199 Plan](../../../../plans/lucy-20261225-req0199-ai-data-pruning-and-profiling-plan.md)（`S4.2｜v1.0`） |
| 验收面 | `suite-faces.json`：`faces=[webui, api, mcp]`、`tier=strict`、`mip linked`（关联 [`UAT-SUITE-MCP-INQUIRY-PERFORMANCE`](../mcp-inquiry-performance/suite.md)，验证未裁剪表零回归及探查并发舱壁不拖慢数据面查数） |
| 依赖夹具 | [fixtures.md](./fixtures.md) |
| 用例清单 | [cases.md](./cases.md)（`ADPP-R0`、`ADPP-01`–`ADPP-10`） |
| 当前状态 | **FAIL**。[执行记录](runs/2026-12-27-integration.md)。功能场景通过，[最新执行语义复测](runs/2026-12-27-s5-retest.md)在首次发布后真实 Agent 仍为 9 个正确、6 个失败，未达 S5。 |

## 验收目标

1. 验证 Wave 0 硬前置 `P1-26`（`REQ-030-047`）已独立合入并复测绿灯：字段暴露台账落盘 `<contentRoot>/exposure/<conn>/<source>.yaml`，KTX reindex 零报错，`UAT-EXPOSURE-02-R`／`03`／`04` 全绿。
2. 验证受控只读样本预览（WebUI 与 `gov_table_preview`）：覆盖 0.44 已认证 6 类引擎（首版核心夹具含 MySQL／PostgreSQL／SQLite，未支持引擎返回 `501 PROFILING_ENGINE_UNSUPPORTED`），强制 `LIMIT <= 100`、单格 `<= 512B`、总载荷 `<= 256 KiB`、`rowCountEstimated` 来自引擎元数据估算且默认路径零全表 `COUNT(*)`。
3. 验证字段级轻量画像与结构化裁剪建议（WebUI 与 `gov_table_profile`）：有界样本（`<= 5000` 行）准确识别 `all_null`、`single_constant`、`technical_noise`，跳过已被语义资产引用的列，300s 内存缓存生效。
4. 验证草稿与 B1 引用门禁闭环及双端同构：保存草稿不立即影响线上查数、B1 引用冲突返回精确位置（409）、发布激活后 MCP 同步切代生效（点名未暴露列返回 `field_not_exposed`）；4 个 `gov_*` 控制面工具符合冻名令，与 WebUI 读写同一草稿服务。
5. 验证控制面权限强隔离、并发舱壁与 WebUI 交互合同：Explorer 与无对应连接 `OpsGrant` 调用 4 个 `gov_*` 工具或管理 REST API 一律 fail-closed 403；审计日志不落盘样本行明文；超并发返回 `429 PROFILING_BUSY` 且不阻塞 `/api/livez` 与数据面查数；真实前台 Chrome `1920×1080` 验证 `/catalog/:conn/:schema/:table` 与 `/connections/enabled-tables` 覆盖 `E1`–`E18`（无样本 CSV 导出与单单元格复制按钮，常驻「业务暴露裁剪 ≠ 列级安全」口径）。
6. 验证面向下游 `REQ-0116`（CoModel／Join 推断）的净表字段画像契约输出（排除未暴露列）。

## 判定与封存纪律

- **PASS**：`ADPP-R0` 与 `ADPP-01`–`ADPP-10` 全部在隔离 Docker `lean` 环境通过，附带容器镜像摘要、`lint:codename-freeze` 与 `lint:design-system` 绿灯记录、浏览器（`1920×1080`，覆全 `E1`–`E18`）与 API 分列计时记录及关联 `UAT-MIP` 零退化证据。
- **BLOCKED / FAIL**：`P1-26` 未独立合入或 `UAT-EXPOSURE-02-R/03/04` 未绿记 `BLOCKED`；默认预览发出全表 `COUNT(*)`、Explorer 越权探查成功、审计日志泄露样本明文、草稿绕过发布提前生效、出现 `lucy_ops_*` 冻名令违规或 UI 出现 CSV 导出／复制单元格按钮均直接记 `FAIL`。
