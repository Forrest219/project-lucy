# REQ-0247 调用方哨兵字段（`__probe__` 等）触发 KTX 源校验报错（工单 P1-1）——原“KTX 内部探测列泄漏”定性已纠正

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（事故修复轻量条目；2026-12-16 现场取证后纠正定性）。不是独立产品功能 Spec，不构成开发授权。文件名沿用 v0.1 稳定路径，不代表原定性 |
| 稳定 ID | `REQ-0247` |
| 版本 | v0.4-rowperm-gap-experiments-20261216（v0.1 2026-12-11 入池；v0.2 取证定性纠正；v0.3 补充调用方令牌归属与真实使用核对，待与徐韩校对；v0.4 补充隔离栈 4 组行权限产品缺口对照实验） |
| 类型 | 事故修复（定性已纠正：调用方输入行为导致的校验报错，非 KTX 编译器缺陷） |
| 优先级 | P0（`v0.42.0` 生产止血事故修复跟踪项；不占独立产品 Spec 槽位） |
| 阶段 | S0（现场取证完成；2026-12-16 委托人批准先执行阶段 1 零代码调用方治理＋7 天观察窗，观察后再裁定是否做阶段 2；未获开发授权） |
| 目标版本 | —（2026-12-14 独立跟踪，不阻断 0.42） |
| 授权边界 | 入池不等于开发授权。未获开发授权前禁止改运行代码 |
| 现场取证 | [REQ-0247 现场取证 Runbook](../../runbooks/req-0247-ktx-probe-leak-forensics.md) · [取证报告](../../reviews/2026-12-16-req0247-ktx-probe-leak-forensics.md) · [调用方归属与 xuhan 校对清单](../../reviews/2026-12-16-req0247-caller-attribution-xuhan-cross-check.md)（待校对） · [行权限产品缺口对照实验（A/B/C/D，隔离栈）](../../reviews/2026-12-16-req0247-rowperm-capability-gap-experiments.md) · 证据包 `inbox/req-0247-forensics/20261216-2021/` 与实验证据 `inbox/req-0247-rowperm-exp/evidence/`（tmp，可删；结论已回写本正文与相关报告） |

## 现场取证结论（2026-12-16，生产 8276 审计只读）

**结论：`__probe__` 不是 KTX 内部探测/编译阶段生成的虚拟探测列，而是调用方（MCP agent／脚本）自己写进 `lucy_query` 入参的占位字段名；KTX 只是在源级字段/度量校验报错里回显了调用方传入的字段名，并附上该源 `Available: <可用列清单>`。未见任何“泄漏到 SQL 编译路径”的情况。**

1. **入参原始证据**：2026-11-14 ~ 12-08 审计导出 27,890 行（`lucy_query` 17,794 行）。其中 **280 行** `args_summary` 含 `__probe__`（86 个 request_id、27 个会话、62 张表），只出现在 `dimensions[].field`、`measures[]`、`measures[].expr` 三类位置。`args_summary` 由 `webui/server/proxy/audit-privacy.ts::summarizeArgsForAudit` 对**入站参数**做脱敏摘要，不注入字段。典型入参：`{"connectionId":"kc-starrocks","dimensions":[{"field":"__probe__"}],"measures":["sum(<source>.<col>)"],"limit":5}`。
2. **仓库无该字面量**：`webui/server`、`webui/client`、skills、wiki 全量检索无 `__probe__`；Lucy 不生成该标识符。
3. **占位符由调用方任选**：窗口内共 11 种调用方自造哨兵名——`__probe__`(280)、`__probe_col__`(16)、`__x__`(16)、`__probe_measure__`(15)、`__probe_columns__`(4)、`__col_probe__`(3)、`__probe_nonexistent_col__`(3)、`__probe_nonexistent_m__`(2)、`__nope__`(1)、`__probe_fake_col__`(1)、`__not_exist__`(1)。存在同一请求里 dimensions 用 `__probe__`、measures 用 `__x__`、报错报 `__x__` 的样本（audit id 87158）。
4. **错误形态与影响面**：`error_detail` 含 `__probe__` 共 **141 行 / 64 个 request_id / 78 个 (request_id, lucy_turn_id) 对** / 59 张表 / 6 个账号，占 `lucy_query` error（2,717 行）的 **5.2%**。形态：KTX 源字段校验 `Column '__probe__' does not exist in source '…'. Available: …` **138 行**、StarRocks 引擎 `Column '__probe__' cannot be resolved` **2 行**、KTX 度量校验 `Measure '…__probe__' is not a pre-defined measure` **1 行**。工单“81 次”接近去重后的 (request_id, turn) 计数（实测 78）或较早快照口径。
5. **未进入编译**：141 行 `generated_sql` 全部为空；抽检 `/api/admin/audit/query-artifacts` 返回 `ERR_QUERY_ARTIFACT_NOT_FOUND`。报错发生在 KTX 源校验阶段。
6. **行为特征**：27 个含 `__probe__` 的会话中 7 个对 >1 个 `connectionId` 发同型探针（`sql_server` 161 行、`rds-test` 57、`kc-starrocks` 49、`fin_mysql` 11）；典型会话 `5573fbde-…` 依次试 4 个连接，同会话随后完成 24 次成功 `lucy_query`；20/27 探针会话在探针后有正常成功查询。属于 agent 用“发不存在字段 → 读报错 `Available:` 清单”猜表/猜连接的行为。
7. **持续发生与调用方归属（2026-12-16 晚补充，待与徐韩校对）**：延伸窗 12-08..12-17 仍有 10 行（12-08 5 行、12-16 5 行）。探针主力令牌 `rowperm-verify-20261118` 归属 agent `xuhan`（徐韩，角色 `salesops_internet`＝互联网销管业务BP），是其名下 8 个令牌中唯一 `available` 且长期有效（2026-11-18 → 2027-05-17）的令牌；11-18~12-16 共 829 次调用中，既有 6 个已上报原文的真实业务问询轮次（共 103 次调用：千寻/库洛科技/边缘云事业部账单收入等），也有 154 次 `__probe__` 探针（0 成功）与 12-01 起的 curl 批量验证流量，定性为**业务问数与验证脚本混用**；此前“疑似平台验证/管理员脚本”的表述撤回。`lucy_admin` 账号另有 13 行；其余为业务账号 + 对话型 agent（comate-adk / kscc-script / wps / 未上报 client）。详见[调用方归属与 xuhan 校对清单](../../reviews/2026-12-16-req0247-caller-attribution-xuhan-cross-check.md)。

### 触发条件假设验证（Runbook §5）

| 代号 | 假设 | 结论 | 依据 |
|---|---|---|---|
| T1 | 无度量、仅 dimensions | **falsified** | 141 条错误中 dimensions-only = 0（dims+measures 81、measures-only 60） |
| T2 | 空投影／空 measures+dimensions | **falsified** | 投影非空且含哨兵字段 |
| T3 | 特定 filters/segments 组合 | **falsified** | 无 filters 的探针同样触发 |
| T4 | 源表存在 `__probe__` 列名冲突 | **falsified** | 报错明确源无此列；错误随调用方任选哨兵名变化 |
| T5 | 版本/配置相关（仅 KTX 0.16.0） | **unproven** | 仅观测到生产 0.16.0；机制是输入校验回显，非内部生成列 |
| T6 | 调用方哨兵字段探测（schema/connection probing） | **proven** | 入站 `args_summary` 原文、11 种哨兵名、7/27 会话跨连接探测、20/27 会话随后正常查数成功 |

## 行权限产品缺口对照实验（2026-12-16 晚，隔离栈 A/B/C/D）

为定位「为什么一线会写验证脚本、发临时令牌、用 `__probe__` 试探」，在本机隔离 compose 栈（独立项目 `lucy-req0247-exp`、镜像自 main `e5043910`，跑完 `down -v`，不碰共享容器/卷/生产 8276）用受限角色 `exp_sales_east`（`row_access: scoped`，`region = 'East'`）跑完 4 组对照实验；完整原始请求/响应与审计记录见[实验报告](../../reviews/2026-12-16-req0247-rowperm-capability-gap-experiments.md)与 `inbox/req-0247-rowperm-exp/evidence/`。关键发现：

1. **受限身份的元数据通路断裂（A 组）**：`lucy_read_source` 在 scoped 源被 `row_policy_requires_wrapped_tool` 拒绝，且文案自相矛盾地说「可用来源：superstore_orders。请改用当前角色已授权的来源：superstore_orders」；`discover_data`/`entity_details` 被 `unscoped_metadata_requires_full_inventory` 隐藏/拒绝并给出「下一跳：lucy_catalog → lucy_read_source → lucy_query」——指向恰好被拒的 `lucy_read_source`（对照组无行权限角色 `lucy_read_source` 正常返回完整 YAML，证明断点只在行权限源）；`lucy_catalog` 不提供列/度量、也不提示该表有行权限限制；仅 `lucy_explain_query` 能看到 `forcedPredicateAst`。
2. **探针回执与审计（B 组，最新 main 含 REQ-0259）**：`__probe__` 的 MCP 回执被包装为通用中文「失败原因尚未确认…请重试同一请求（保持相同请求条件）」+ trace id，**不再向 Agent 吐 `Available:` 全量列**；审计 `decision_reason` 仍记 `upstream_error`，`error_detail` 仅存 `[external_text bytes=333 sha256=…]` 占位；`forced_filters`/强制谓词照常注入（审计 args_summary 或上游 KTX 参数日志可见）；完整 35 列 `Available:` 仍在容器内 KTX 日志。`measures[].expr` 被 scoped 拒绝时以「权限拒绝/请改用已授权来源」呈现（`invalid_arguments:lucy_query:measures_expr_forbidden_on_scoped`）。
3. **越界部门问数体验（C 组）**：按 dimension 查 `region=Southwest` 返回 `scope_intersection_empty` 披露（0 行、与行权限范围无交集），但 `next_tools` 推荐的 `lucy_read_source`/`lucy_freshness` 在本角色均被 `row_policy_requires_wrapped_tool` 拒绝；不带维度的聚合越界返回单行 `[[null]]` 且**不触发** `scope_intersection_empty`；`answer_verifiability.systemConstraints` 声明「行权限注入 1 条强制过滤（值已省略）」而无「我的行范围」自查字段（值仅间接出现在 `sql`）。
4. **管理员配后验证路径（D 组）**：`preview-row-policy` / `authorization-summary` / `row-policy/views/table` 能静态核对每角色/每 Agent 的 `rowGrant`/`finalRows` 与保存前确认；但 `acl-preview` 只答 allow/deny 不露最终注入谓词（越界 `lucy_query` 直接答 allowed）；`authorization-summary` 把运行期必拒的 `lucy_read_source`/`lucy_freshness`/`entity_details`/`sl_validate` 仍列为 granted 能力；`row_policy_requires_wrapped_tool`/`unscoped_metadata_requires_full_inventory` 在管理台 `decisionReasonLabel` 为「未识别裁决原因」；`roles/:roleId` 的 `data.role` 缺 `permission_model_version` 导致回传预览 400；`live-smoke` 需 Bearer Token 且仅允许 `tools/list` → **要验运行期行为只能签临时 PAT + curl**，与生产中 8 个 `verify-*` 令牌 + curl 的习惯吻合。
5. 以上为产品缺口证据，**不是已裁定方案**；是否立项/改代码仍按本条目阶段 1 观察窗与授权边界执行（当前未获开发授权，未改运行代码）。

## 来源与背景

2026-12-11 生产运维工单（`Lucy平台问题工单-20261211.md`，P1-1）初报：

- 现象：用户正常 `lucy_query` 查数返回上游错误 `Column '__probe__' does not exist`（2026-11-14 ~ 2026-12-07 工单记 81 次）。
- 初判（已证伪）：因仓库无 `__probe__` 字面量，推测是上游 KTX（0.16.0）内部探测列泄漏进入面向用户的 SQL 编译路径。

## 处置策略（2026-12-16 修正版）

1. **Step 1 — 现场取证（已完成）**：结论、统计、样本索引与假设验证见上及[取证报告](../../reviews/2026-12-16-req0247-ktx-probe-leak-forensics.md)。
2. **Step 2 — 原方案撤销，按阶段 1 零代码治理先行（2026-12-16 委托人批准）**：
   - **撤销**：原“在 `webui/server/proxy/mcp-proxy.ts` 捕获该错误并归为 `ktx_internal_probe_leak`”不实施。该错误是调用方入参错误，不是内部编译故障；贴内部故障标签会误导排障与回归判断。
   - **不再作为 KTX 上游编译器 bug 提交**：KTX 校验回显调用方字段名 + `Available:` 列清单属输入校验行为；如需收敛回显文案，与 KTX 另行协商。
   - **阶段 1（已批准执行，零代码改动）**：
     - T1 调用方令牌归属核对与整改（先校对，不贸然停令牌）：`rowperm-verify-20261118` 归属 xuhan（徐韩，销管业务BP）且与真实业务问数混用（6 个已上报问询轮次、154 次探针、829 次总调用），先与本人核对其验证脚本/真实用途；建议拆令牌（个人业务 PAT＋短有效期验证专用令牌）并改造探针调用，改走 `lucy_catalog` / `lucy_read_source` / `lucy_freshness`；`lucy_admin` 关联脚本另行排查（本仓库 `scripts/` 与 `webui/` 已核查无 `rowperm-verify` 字面量，需在脚本侧收口）。校对清单见[调用方归属与 xuhan 校对清单](../../reviews/2026-12-16-req0247-caller-attribution-xuhan-cross-check.md)。
     - T2 业务侧 Agent 同步：已向工单方发出 P1-1 定性纠正回复，推动 `comate-adk` / `kscc-code` / `kscc-script` / `wps` 等维护方约束 prompt/skill 改走 `lucy_read_source` / `lucy_catalog` / `lucy_explain_query`。
     - T3 7 天观察窗复查（预计 `2026-12-23` 起）：只读复查 `8276` 审计导出，统计 `__probe__` 等 11 类哨兵字段频次及占 `lucy_query` error 比例。
   - **阶段 2（暂缓，观察窗后再裁定，未获授权前不改运行代码）**：
     - 前置约束（2026-12-16 对照实验实证）：在 [REQ-0278](REQ-0278-row-policy-scoped-metadata-main-path.md) 打通 `row_access: scoped` 源的 `lucy_read_source` 只读元数据主路径前，**不得在代理层硬拦 `__probe__`**（否则会堵死受限角色获取列清单的唯一逃生路）。
     - 触发条件：仅当 `REQ-0278` 落地且 7 天复查后外部 Agent 仍持续发送哨兵探针，导致 `upstream_error` 告警/SLO 失真或消耗重查询预算时，再另行授权在 `webui/config/data-qa-instructions.md` 补强禁止项并在 `webui/server/proxy/mcp-proxy.ts` 增加前置 `invalid_arguments` 校验（须避免误杀真实双下划线业务列）；确定性字段校验错误归因另由 [REQ-0279](REQ-0279-row-policy-scope-explainability-and-field-error-attribution.md) 统筹。
     - 若观察窗内报错基本归零且无误报，直接收口关闭本条目。
   - **阶段 3（低优先级／可选）**：仅当存在明确元数据最小暴露安全要求或出现随机假列名绕过探测时，再与 KTX 协商收敛报错中的全量 `Available:` 列清单。

## 边界

- 不占用 `v0.42.0` 版本列车的独立产品 Spec 容量槽位（`≤ 5` 独立 Spec 红线）；若裁定采用 Lucy 侧入参前置校验或错误文案处理，再按流程升级 Spec／Plan 并走 cross-review。
- 不改 WebUI 导航 IA；取证阶段未改任何运行代码。
- 本条目当前结论：**已定性为调用方行为，非已修复、非已上线**。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 目标版本范围单：[docs/releases/v0.42.0-scope.md](../../releases/v0.42.0-scope.md)
- 现场取证 Runbook：[docs/runbooks/req-0247-ktx-probe-leak-forensics.md](../../runbooks/req-0247-ktx-probe-leak-forensics.md)
- 取证报告与工单 P1-1 答复稿：[docs/reviews/2026-12-16-req0247-ktx-probe-leak-forensics.md](../../reviews/2026-12-16-req0247-ktx-probe-leak-forensics.md)
- 调用方归属与 xuhan 校对清单（待校对）：[docs/reviews/2026-12-16-req0247-caller-attribution-xuhan-cross-check.md](../../reviews/2026-12-16-req0247-caller-attribution-xuhan-cross-check.md)
- 行权限产品缺口对照实验报告：[docs/reviews/2026-12-16-req0247-rowperm-capability-gap-experiments.md](../../reviews/2026-12-16-req0247-rowperm-capability-gap-experiments.md)
- 衍生产品缺口条目：[REQ-0278](REQ-0278-row-policy-scoped-metadata-main-path.md)（P0）· [REQ-0279](REQ-0279-row-policy-scope-explainability-and-field-error-attribution.md)（P1）· [REQ-0280](REQ-0280-admin-row-policy-runtime-verification-and-view-consistency.md)（P1）
- 行权限产品缺口对照实验报告（隔离栈 A/B/C/D）：[docs/reviews/2026-12-16-req0247-rowperm-capability-gap-experiments.md](../../reviews/2026-12-16-req0247-rowperm-capability-gap-experiments.md)
- Nutstore 工单回复：`20-现场故障与取证/20261211-ops 问题/20261216-P1-1问题回复-__probe__报错定性纠正.md`（其中调用方归属措辞待与徐韩校对后修订）
- 证据包（tmp）：`inbox/req-0247-forensics/20261216-2021/`（manifest.md / samples.jsonl / repro.md / redaction.md / stats.json）
- 对照实验证据（tmp）：`inbox/req-0247-rowperm-exp/evidence/`（environment/setup/expA/expB/expC/expD/audit-rows-final）
- 现场工单：`20-现场故障与取证/20261211-ops 问题/Lucy平台问题工单-20261211.md`（P1-1）
