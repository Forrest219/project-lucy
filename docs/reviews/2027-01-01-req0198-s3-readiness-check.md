# REQ-0198 v1.7 开工前核对与 S3 推进记录

| 元数据 | 内容 |
|---|---|
| 文档类型 | 开工前核对与 S3 推进记录 |
| 日期 | 2027-01-01（Asia/Shanghai） |
| 关联需求 | [REQ-0198](../backlog/entries/REQ-0198-governed-semantic-data-api.md) · [Spec v1.7](../specs/lucy-20261206-governed-semantic-data-api-spec.md) · [Plan v1.7](../plans/lucy-20261206-governed-semantic-data-api-plan.md) |
| 核对基线 | `origin/main @ 02b819c55`（含 PR #354 `7a042b5cb` 拆分与 v1.7 S2 冻结基线） |
| 授权记录 | 2027-01-01 委托人明示「批准推进 198」——仅授权 `REQ-0198`（受治理语义指标 API v1.7）进入 `S3` 开发阶段；`REQ-0385`、`REQ-0386` 保持 `S1` 未授权开发 |

## 1. 交互评审 Q1–Q6 逐项审定（全部通过）

对照 `REQ-0198 v1.7` 交互合同（4 个既有路由：`/admin/tokens`、`/admin/tokens/new`、`/admin/agents/:userId/tokens/new`、`/admin/agents/:userId`）、元素清单 `E1–E36`、现行页面源码（`Tokens.tsx`、`NewToken.tsx`、`AgentDetail.tsx`）、设计系统按钮规范（`10-components-button.md` §3）与术语标准（`00-product-terminology-standard.md` §3）：

| 问项 | 结论 | 核对依据 |
|---|---|---|
| Q1 主任务入口 | **通过** | 四路由均从既有页头或主工作区直接进入签发、只读识别、状态核对与吊销（E1/E9/E17/E25/E33–E36），无需先读 Spec |
| Q2 按钮预算与唯一 primary | **通过** | `/admin/tokens` 页头 1 primary（「签发新 Token」）；两签发页脚 1 primary（「生成 Token」）与成功页 1 primary（「我已保存，关闭」）；Agent Token 页签 1 primary（「+ 生成新 Token」）；均满足 §3 第 8 条且无编辑协议入口 |
| Q3 空／错误／0 条原因 | **通过** | `E2/E4/E5`、`E10/E12/E13`、`E18/E20/E21`、`E26/E28/E29` 与 `E33–E36` 均在面板内说明原因或写明无该状态面的理由 |
| Q4 决定信息充分 | **通过** | 只读协议标签、协议中性「最近访问」与既有「最近业务使用」分离、签发后不可修改说明、未启用禁选原因、操作号核对入口及双协议部分交付提示齐全（E8/E16/E24/E32/E33–E36） |
| Q5 控件与基准页一致 | **通过** | 基准页 `/admin/tokens`，复用既有 `PageHeader`、`pl-btn`、`pl-card`、`pl-status-badge`、`pl-admin-tab` 与设计系统既有章节（11/16/20/10），无新视觉模式、无导航 IA 变更 |
| Q6 术语已登记 | **通过** | 「语义数据 API」（`Data API`）与「接入协议」（`protocols`）已于 2026-12-25 正式登记在 `webui/docs/00-product-terminology-standard.md` §3 并写入本 Spec `Terminology Compliance` |

## 2. B4 精确金额通路核查（`@kaelio/ktx 0.16.0`）

通过隔离 `docker compose run --rm --no-deps` 只读核查本地现行镜像 `project-lucy:uat-v0460-de5ae9aa` 内 `@kaelio/ktx 0.16.0` 源码：

- **MySQL**：`dist/connectors/mysql/connector.js`（`mysqlConnectionPoolConfigFromConfig`）使用 `mysql2/promise`，未设置 `decimalNumbers: true`（默认 `decimalNumbers: false`），`DECIMAL`/`NEWDECIMAL` 列原生以精确十进制字符串返回。
- **PostgreSQL**：`dist/connectors/postgres/connector.js` 使用 `pg` `Pool`，未覆写 OID 1700（`numeric`），原生以精确十进制字符串返回。
- **MCP 序列化**：`dist/context/mcp/context-tools.js` 中 `slQueryOutputSchema` 的 `rows` 为 `z.array(z.array(z.unknown()))`，直接经 `JSON.stringify` 输出，不将字符串单元格强转为 JS `number`。
- **结论与实测留痕**：MySQL / PostgreSQL 无需修改 KTX 或旁路直连即可保真传递 `DECIMAL(18,2)`；SQLite 等无原生定点小数引擎按 Spec §2.9 报 `422 AMOUNT_PRECISION_UNAVAILABLE`。T2/T5/T9 Day-0 仍须在真实 MySQL 实例上跑 `90071992547409.91` 与 `0.30 - 0.20` 端到端实测留证。

## 3. 显式 `split＋完整 WAL` 同配置核对与缺口

| 既有证据 | 覆盖范围 | 明确缺口（须在 S3 底座探针与集成前闭合） |
|---|---|---|
| [2026-12-06 G-DAY0](../qa/uat/suites/control-data-plane-decoupling/runs/2026-12-06-gday0-final/report.md)（`750f43bc`） | `split + WAL` 进程隔离、WAL 迁移与读取、Token 签发 `policyRev=2 + policyRuntimeAck=true`、纯 MCP 探针与拒绝 | 历史基线；`CDP-01` 注入面 BLOCKED、`CDP-08` 宽角色 FAIL、`seed-target-3m` 与 WAL 权威不兼容 |
| [2026-12-27 IR-01 三档补验](../qa/uat/suites/instance-consistent-backup-recovery/runs/2026-12-27-split-profiles/report.md)（`04569b393`） | 三进程隔离、`split-wal-read`、`split-wal-role`、Role 索引、UDS 代次与冻结、MCP 撤销 401 | 完整 WAL 写档仅用于清理阶段吊销；尚未在 `0.46.0` 现行 `main` 上执行同栈五项（含完整 WAL 写与撤权发送屏障）探针 |

- **处置**：S3 首个实现里程碑（T1/T2 集成前）须在现行 `0.46.0` 显式 `split＋完整 WAL` 隔离栈上补齐五项同配置实测并复核 `CDP-01/04/07/08`，不以局部 S5 或旧提交替代。

## 4. v1.7 工作量重估与首批部署边界

- **工作量重估（对比 v1.6 初估 26–36 人日）**：
  - `T1`：8–11 人日（+3–4，含 WAL schema `v1→v2`、`protocols` 列、`token_issuances` 表与两页 `E33–E36`）
  - `T2/T4`：10–13 人日（+2–3，含 B3 同号发布冲突互斥裁决与测试注入边界、B4 原始十进制校验与 422）
  - `T3`：2–3 人日（不变）
  - `T9`：6–9 人日（+1，含 B2 `catalogCursorTtlMs` 单调时钟退避与控制账对照）
  - `T5/T6`：8–10 人日（+2，含双端 `Decimal`/`BigDecimal` DTO、F-ISSUE/F-TTL/F2 金额组、A08.4 控制面高压窗）
  - **合计**：**34–46 人日**（目录不可复用另加 3–5 人日；不含底座返工）。
- **首批部署与接入者**：研发与 UAT 在本机隔离 Docker 显式 `split＋WAL` 栈验证；外部客户首批可启用部署、接入者与样例发放路径由产品/交付负责人在功能收口前补登记，未核实前不宣称外部用户已获益。
