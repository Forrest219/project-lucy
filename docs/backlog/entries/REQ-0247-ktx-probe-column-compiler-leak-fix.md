# REQ-0247 调用方哨兵字段（`__probe__` 等）触发 KTX 源校验报错（工单 P1-1）——原“KTX 内部探测列泄漏”定性已纠正

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（事故修复轻量条目；2026-12-16 现场取证后纠正定性）。不是独立产品功能 Spec，不构成开发授权。文件名沿用 v0.1 稳定路径，不代表原定性 |
| 稳定 ID | `REQ-0247` |
| 版本 | v0.2-forensics-20261216（v0.1 2026-12-11 入池） |
| 类型 | 事故修复（定性已纠正：调用方输入行为导致的校验报错，非 KTX 编译器缺陷） |
| 优先级 | P0（`v0.42.0` 生产止血事故修复跟踪项；不占独立产品 Spec 槽位） |
| 阶段 | S0（现场取证完成；是否立项做入参守卫待委托人裁定；未获开发授权） |
| 目标版本 | —（2026-12-14 独立跟踪，不阻断 0.42） |
| 授权边界 | 入池不等于开发授权。未获开发授权前禁止改运行代码 |
| 现场取证 | [REQ-0247 现场取证 Runbook](../../runbooks/req-0247-ktx-probe-leak-forensics.md) · [取证报告](../../reviews/2026-12-16-req0247-ktx-probe-leak-forensics.md) · 证据包 `inbox/req-0247-forensics/20261216-2021/`（tmp，可删；结论已回写本正文与取证报告） |

## 现场取证结论（2026-12-16，生产 8276 审计只读）

**结论：`__probe__` 不是 KTX 内部探测/编译阶段生成的虚拟探测列，而是调用方（MCP agent／脚本）自己写进 `lucy_query` 入参的占位字段名；KTX 只是在源级字段/度量校验报错里回显了调用方传入的字段名，并附上该源 `Available: <可用列清单>`。未见任何“泄漏到 SQL 编译路径”的情况。**

1. **入参原始证据**：2026-11-14 ~ 12-08 审计导出 27,890 行（`lucy_query` 17,794 行）。其中 **280 行** `args_summary` 含 `__probe__`（86 个 request_id、27 个会话、62 张表），只出现在 `dimensions[].field`、`measures[]`、`measures[].expr` 三类位置。`args_summary` 由 `webui/server/proxy/audit-privacy.ts::summarizeArgsForAudit` 对**入站参数**做脱敏摘要，不注入字段。典型入参：`{"connectionId":"kc-starrocks","dimensions":[{"field":"__probe__"}],"measures":["sum(<source>.<col>)"],"limit":5}`。
2. **仓库无该字面量**：`webui/server`、`webui/client`、skills、wiki 全量检索无 `__probe__`；Lucy 不生成该标识符。
3. **占位符由调用方任选**：窗口内共 11 种调用方自造哨兵名——`__probe__`(280)、`__probe_col__`(16)、`__x__`(16)、`__probe_measure__`(15)、`__probe_columns__`(4)、`__col_probe__`(3)、`__probe_nonexistent_col__`(3)、`__probe_nonexistent_m__`(2)、`__nope__`(1)、`__probe_fake_col__`(1)、`__not_exist__`(1)。存在同一请求里 dimensions 用 `__probe__`、measures 用 `__x__`、报错报 `__x__` 的样本（audit id 87158）。
4. **错误形态与影响面**：`error_detail` 含 `__probe__` 共 **141 行 / 64 个 request_id / 78 个 (request_id, lucy_turn_id) 对** / 59 张表 / 6 个账号，占 `lucy_query` error（2,717 行）的 **5.2%**。形态：KTX 源字段校验 `Column '__probe__' does not exist in source '…'. Available: …` **138 行**、StarRocks 引擎 `Column '__probe__' cannot be resolved` **2 行**、KTX 度量校验 `Measure '…__probe__' is not a pre-defined measure` **1 行**。工单“81 次”接近去重后的 (request_id, turn) 计数（实测 78）或较早快照口径。
5. **未进入编译**：141 行 `generated_sql` 全部为空；抽检 `/api/admin/audit/query-artifacts` 返回 `ERR_QUERY_ARTIFACT_NOT_FOUND`。报错发生在 KTX 源校验阶段。
6. **行为特征**：27 个含 `__probe__` 的会话中 7 个对 >1 个 `connectionId` 发同型探针（`sql_server` 161 行、`rds-test` 57、`kc-starrocks` 49、`fin_mysql` 11）；典型会话 `5573fbde-…` 依次试 4 个连接，同会话随后完成 24 次成功 `lucy_query`；20/27 探针会话在探针后有正常成功查询。属于 agent 用“发不存在字段 → 读报错 `Available:` 清单”猜表/猜连接的行为。
7. **持续发生**：延伸窗 12-08..12-17 仍有 10 行（12-08 5 行、12-16 5 行）。其中 1 个账号 token 标签为 `rowperm-verify-20261118`、client 含 `probe`，另有 `lucy_admin` 账号，疑似平台验证/管理员脚本；其余为业务账号 + 对话型 agent（comate-adk / kscc-script / wps / 未上报 client）。

### 触发条件假设验证（Runbook §5）

| 代号 | 假设 | 结论 | 依据 |
|---|---|---|---|
| T1 | 无度量、仅 dimensions | **falsified** | 141 条错误中 dimensions-only = 0（dims+measures 81、measures-only 60） |
| T2 | 空投影／空 measures+dimensions | **falsified** | 投影非空且含哨兵字段 |
| T3 | 特定 filters/segments 组合 | **falsified** | 无 filters 的探针同样触发 |
| T4 | 源表存在 `__probe__` 列名冲突 | **falsified** | 报错明确源无此列；错误随调用方任选哨兵名变化 |
| T5 | 版本/配置相关（仅 KTX 0.16.0） | **unproven** | 仅观测到生产 0.16.0；机制是输入校验回显，非内部生成列 |
| T6 | 调用方哨兵字段探测（schema/connection probing） | **proven** | 入站 `args_summary` 原文、11 种哨兵名、7/27 会话跨连接探测、20/27 会话随后正常查数成功 |

## 来源与背景

2026-12-11 生产运维工单（`Lucy平台问题工单-20261211.md`，P1-1）初报：

- 现象：用户正常 `lucy_query` 查数返回上游错误 `Column '__probe__' does not exist`（2026-11-14 ~ 2026-12-07 工单记 81 次）。
- 初判（已证伪）：因仓库无 `__probe__` 字面量，推测是上游 KTX（0.16.0）内部探测列泄漏进入面向用户的 SQL 编译路径。

## 处置策略（2026-12-16 修正版）

1. **Step 1 — 现场取证（已完成）**：结论、统计、样本索引与假设验证见上及[取证报告](../../reviews/2026-12-16-req0247-ktx-probe-leak-forensics.md)。
2. **Step 2 — 原方案撤销，后续待裁定**：
   - **撤销**：原“在 `webui/server/proxy/mcp-proxy.ts` 捕获该错误并归为 `ktx_internal_probe_leak`”不实施。该错误是调用方入参错误，不是内部编译故障；贴内部故障标签会误导排障与回归判断。
   - **不再作为 KTX 上游编译器 bug 提交**：KTX 校验回显调用方字段名 + `Available:` 列清单属输入校验行为；如需收敛回显文案，与 KTX 另行协商。
   - **候选治理方向（均需另行裁定/授权，未获授权前不改运行代码）**：
     - A. 调用方治理（零代码，优先）：平台验证脚本先停用哨兵探针；业务侧 agent 提示词/技能约束改用 `lucy_read_source` / `lucy_catalog` / `lucy_explain_query` 获取字段与连接。
     - B. Lucy 侧入参前置校验：对 `dimensions[].field` / `measures[]` / `measures[].expr` 中形如 `__…__` 的明显哨兵字段（需覆盖多种变体，不能只匹配 `__probe__`）返回 `invalid_arguments` 类可操作提示，不计 `upstream_error`。
     - C. 与 KTX 协商收敛报错中的全量 `Available:` 列清单，减少“用报错枚举字段”的正反馈。

## 边界

- 不占用 `v0.42.0` 版本列车的独立产品 Spec 容量槽位（`≤ 5` 独立 Spec 红线）；若裁定采用 Lucy 侧入参前置校验或错误文案处理，再按流程升级 Spec／Plan 并走 cross-review。
- 不改 WebUI 导航 IA；取证阶段未改任何运行代码。
- 本条目当前结论：**已定性为调用方行为，非已修复、非已上线**。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 目标版本范围单：[docs/releases/v0.42.0-scope.md](../../releases/v0.42.0-scope.md)
- 现场取证 Runbook：[docs/runbooks/req-0247-ktx-probe-leak-forensics.md](../../runbooks/req-0247-ktx-probe-leak-forensics.md)
- 取证报告与工单 P1-1 答复稿：[docs/reviews/2026-12-16-req0247-ktx-probe-leak-forensics.md](../../reviews/2026-12-16-req0247-ktx-probe-leak-forensics.md)
- 证据包（tmp）：`inbox/req-0247-forensics/20261216-2021/`（manifest.md / samples.jsonl / repro.md / redaction.md / stats.json）
- 现场工单：`20-现场故障与取证/20261211-ops 问题/Lucy平台问题工单-20261211.md`（P1-1）
