# REQ-0247 调用方归属与真实使用核对：xuhan / `rowperm-verify-20261118`（待审阅・待与徐韩校对）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 现场取证补充与校对清单（不是责任认定，不是功能 Spec，不构成开发授权或上线放行） |
| 稳定 ID | `REQ-0247`（工单 P1-1） |
| 版本 / 日期 | v0.1 / 2026-12-16 |
| 状态 | **待委托人审阅；待与 xuhan（徐韩）本人校对；校对前不得据此停用令牌或下归因结论** |
| 数据源 | 8276 管理端只读 API：`/api/admin/tokens`、`/api/admin/agents`、`/api/admin/roles/:id`、`/api/admin/audit/export?tokenHashPrefix=…`、`/api/admin/audit/turns?user=xuhan` |
| 窗口 | 令牌创建 2026-11-18 至导出时 2026-12-16（UTC） |
| 前序文档 | [取证报告 v1.0](2026-12-16-req0247-ktx-probe-leak-forensics.md) · [REQ-0247 正文](../backlog/entries/REQ-0247-ktx-probe-column-compiler-leak-fix.md) |

## 0. 一句话结论（待校对）

`rowperm-verify-20261118` **不是无主测试脚本的令牌**：它归属 agent `xuhan`（徐韩，角色 `salesops_internet`＝互联网销管业务BP），是徐韩名下 8 个令牌中唯一 `available` 且长期有效（2026-11-18 → 2027-05-17）的令牌。11-18~12-16 共 **829 次**调用中，既有 **6 个已上报原文的真实业务问询轮次**（共 103 次调用，11-18~11-25），也有大量 curl 批量验证/探针流量（**154 次 `__probe__`，0 成功**）。定性为“**业务问数与验证脚本混用**”；此前“疑似平台验证/管理员脚本”的表述撤回。**校对前不建议停用/撤销该令牌。**

## 1. 令牌与账号事实（8276 admin API，2026-12-16 读取）

| 项 | 值 |
|---|---|
| 令牌 label | `rowperm-verify-20261118` |
| 归属 agent | `xuhan`（徐韩），enabled |
| 角色 | `salesops_internet`，描述“互联网销管业务BP”；同角色 `usageCount=10`（含 yinfulan、lilinkun1、xiaojiayi 等业务同事），不是一次性测试角色 |
| 令牌创建 / 过期 / 状态 | 2026-11-18 / 2027-05-17T23:59:59.999Z / `available` |
| agent 创建 / 配置更新 | 2026-10-23T11:29:51Z / 2026-12-16T09:21:38Z（今天验证窗口内有过配置更新） |
| 最近使用 | 2026-12-16T11:08:27Z，`lucy_query`，`error`，UA `curl/8.22.0` |
| 名下令牌 | 8 个已配置，**仅本令牌 `available`**，其余 7 个已过期 |

### 1.1 徐韩名下 8 个令牌

| label | created | expires | status | 最近 UA / 工具 |
|---|---|---|---|---|
| `rowperm-verify-20261118` | 2026-11-18 | 2027-05-17 | available | curl/8.22.0 / lucy_query |
| `verify-rowperm-20261127` | 2026-11-27 | 2026-11-28 | expired | node / lucy_query |
| `verify-rowperm-20261130` | 2026-11-30 | 2026-12-01 | expired | node / lucy_continue_question |
| `verify-roe-20261130b` | 2026-11-30 | 2026-12-01 | expired | node / lucy_query |
| `verify-bill-adjust-20261130` | 2026-11-30 | 2026-12-02 | expired | node / lucy_query |
| `verify-restart-20261130d` | 2026-11-30 | 2026-12-02 | expired | node / lucy_query |
| `verify-1201` | 2026-12-01 | 2026-12-03 | expired | node / lucy_query |
| `verify-1201b` | 2026-12-01 | 2026-12-04 | expired | Windows PowerShell / lucy_query |

> 7 个短期 `verify-*` 令牌（1–3 天有效期）全部过期，与“临时验证令牌”的使用方式一致；唯独 `rowperm-verify-20261118` 有效期半年且持续使用，是徐韩账号当前唯一可用凭据。

## 2. 使用画像（本令牌 11-18 ~ 12-16，829 次）

| 维度 | 分布 |
|---|---|
| 结局 | ok 445 / error 260 / denied 103 / budget_stop 21 |
| 工具 | `lucy_query` 712、`lucy_catalog` 22、`lucy_read_source` 21、`lucy_explain_query` 12、其余（discover_data / lucy_continue_question / entity_details / lucy_begin_question / dictionary_search / lucy_skill_search / kx_catalog / wiki_search 等）合计约 62 |
| 覆盖 | 24 张表、33 个会话；`query_hash` 去重 392 个查询 |
| User-Agent | curl/8.22.0 303、kscc-code/1.3.8 (cli) 276、curl/8.7.1 243、curl/8.21.0 4、node 3 |
| 自报 client 头 | （空）390、kscc-code 276、ksxc 64、probe 60、verify 15、v5 8、verify2 4、lucy-client-demo 3、v6 2、v4 2 |
| 带 `forced_filters` | 466 行（其中 ok 295） |
| 带 `__probe__` 入参 | 154 行（**0 次成功**）；其中 149 行落在 11-14~12-07 主窗，约占主窗 280 行探针入参的 53% |
| 网络特征 | 全部 `client_ip=10.42.0.1`（网关地址，无法定位来源机器） |

### 2.1 按日分布

| 日期 (UTC) | 总行 | ok | error | denied | budget_stop | `__probe__` | forced_filters | 主要 UA |
|---|---|---|---|---|---|---|---|---|
| 11-18 | 58 | 31 | 6 | 21 | 0 | 0 | 0 | curl/8.7.1 23、curl/8.21.0 4、kscc-code 31 |
| 11-19 | 5 | 4 | 1 | 0 | 0 | 0 | 0 | kscc-code 5 |
| 11-20 | 50 | 25 | 10 | 13 | 2 | 2 | 22 | kscc-code 37、curl/8.7.1 13 |
| 11-23 | 29 | 20 | 2 | 7 | 0 | 5 | 6 | kscc-code 29 |
| 11-24 | 17 | 9 | 4 | 4 | 0 | 1 | 4 | kscc-code 17 |
| 11-25 | 13 | 11 | 1 | 1 | 0 | 0 | 4 | kscc-code 13 |
| 11-26 | 30 | 2 | 18 | 10 | 0 | 12 | 11 | kscc-code 30 |
| 11-27 | 107 | 54 | 50 | 2 | 1 | 20 | 70 | kscc-code 104、node 3 |
| 11-30 | 7 | 7 | 0 | 0 | 0 | 0 | 6 | kscc-code 7 |
| 12-01 | 99 | 41 | 40 | 15 | 3 | 19 | 67 | curl/8.7.1 60、curl/8.22.0 36、kscc-code 3 |
| 12-02 | 10 | 9 | 1 | 0 | 0 | 0 | 9 | curl/8.22.0 10 |
| 12-03 | 39 | 24 | 13 | 0 | 2 | 7 | 22 | curl/8.7.1 39 |
| 12-04 | 212 | 92 | 83 | 26 | 11 | 83 | 137 | curl/8.22.0 168、curl/8.7.1 44 |
| 12-07 | 52 | 47 | 5 | 0 | 0 | 0 | 46 | curl/8.7.1 52 |
| 12-08 | 15 | 11 | 2 | 0 | 2 | 0 | 8 | curl/8.7.1 12、curl/8.22.0 3 |
| 12-16 | 86 | 58 | 24 | 4 | 0 | 5 | 54 | curl/8.22.0 86 |

## 3. 真实业务问数证据（已上报原文的 6 个问询轮次）

来源：`/api/admin/audit/turns?user=xuhan&since=2026-11-18&until=2026-12-17`，`inquiryKind=real` 共 6 轮（其余 140 轮 `unreported_query`）。6 轮对应会话内本令牌共 103 次调用（占 829 的 12.4%）。

| startedAt (UTC) | client | questionPreview（问询原文节选） | questionSummary | 本令牌该会话 calls / ok / probe |
|---|---|---|---|---|
| 2026-11-18 06:26 | kscc-code | 根据剩下的两张表，帮我查查千寻现在开了哪些机器？机型、台数，各个月份的收入 | 查询客户“千寻”在 GPU 账单收入表中各月份、各机型的收入金额与计费台数 | 32 / 24 / 0 |
| 2026-11-18 13:17 | verify2 | 各销售一级部门的账单收入金额是多少 | 查询销管账单收入按部门分布 | 4 / 2 / 0 |
| 2026-11-20 11:20 | kscc-code | 边缘云事业部呢？有这个部门的数吗？ | 查询边缘云事业部在 GPU 账单收入表中的月份分布与收入金额 | 34 / 19 / 2 |
| 2026-11-24 07:39 | kscc-code | 帮我查一下千寻这个客户26年1-10月的账单收入，核心产品线是啥？ | 查询客户“千寻”2026年1-10月账单收入，并按核心产品线拆分 | 14 / 7 / 0 |
| 2026-11-25 10:52 | kscc-code | Lucy 现在能查哪几张表？权限是否有变化？ | 复核 Lucy MCP 当前可访问的数据源清单及权限变化 | 5 / 4 / 0 |
| 2026-11-25 10:53 | kscc-code | 帮我查查库洛科技的账单收入情况，从几月开始没有收入的 | 查询库洛科技的账单收入按月趋势，判断从哪个月开始无收入 | 14 / 7 / 0 |

说明：
- 前 4 条与第 6 条是典型业务分析问句（客户/部门账单收入，涉及 千寻、库洛科技、边缘云事业部），第 5 条是权限/可查表核对（也属于真实工作问询）。
- 工单备注已提到平台 1,080 轮问询 `questionSummary` 多为“未上报问询原文”，因此**“无原文”不等于“非真实使用”**；上述 6 轮是可确认真实业务使用口径的**下限**。
- 注意到“边缘云事业部”真实会话中也出现过 2 次 `__probe__`，说明探针行为不只存在于脚本，也可能被对话型 agent 在权限/字段受限时触发。

## 4. 验证/探针流量证据（混用的另一面）

- **154 次 `__probe__` 入参全部来自本令牌**（按日：12-04 83、11-27 20、12-01 19、11-26 12、12-03 7、12-16 5、11-23 5、11-20 2、11-24 1），**0 次成功**；典型形态是 `measures:["count(<table>.__probe__)"]` / `dimensions:[{"field":"<table>.__probe__"}]`，且常伴随 `forced_filters`（该角色有行策略，例如按 `dept_name_l1` 限定）。
- 12-01 起流量的 User-Agent 以 `curl/8.22.0`、`curl/8.7.1` 为主，自报 client 头含 `ksxc`、`probe`、`verify`、`verify2`、`v5` 等；12-04 单日 212 次、12-16 单日 86 次（集中在 02:58–03:02、08:29–08:40、10:08–11:08 UTC）呈脚本批量 burst；这些日期均无已上报问询原文。
- 11-27、12-01、12-03、12-04、12-07、12-08、12-16 的会话没有已上报原文，推测主要为行权限/回归验证或脚本化为的查数；需徐韩本人确认。

## 5. 推断、不确定性与证据边界

- **确定**：令牌归属 `xuhan`（徐韩）、角色为真实业务角色、本令牌是唯一可用且长期有效的令牌；6 个真实问询轮次；154 次 `__probe__` 全部来自该令牌且 0 成功。
- **不能仅凭审计判定**：11-26 之后无原文的会话/curl 流量中，哪些是行权限验证、哪些仍是真实业务查数；“真实业务 vs 验证”的边界需要徐韩本人确认。
- **脚本位置未找到**：本机定向检索（Projects、Inbox@Projects、Nutstore Files、Desktop/Downloads、scripts/workspace/bin、shell history、Cursor 日志）无该令牌字面量；本机 curl 版本 `8.14.1`，调用 UA 为 `curl/8.22.0` / `8.7.1`，脚本应在徐韩侧机器或其它 runner 上。
- **签发人未取到**：`/api/admin/tokens` 列表无签发人字段，令牌创建操作人需查 `config_change_log` 或直接问徐韩/管理员。
- 不导出令牌明文/哈希/Cookie/密码；本文保留令牌 label 与账号名作为校对对象；问询原文来自审计 turns 的 `questionPreview`。

## 6. 待与徐韩校对的问题清单

1. `rowperm-verify-20261118` 是否是你本人在用的令牌？11-18 ~ 12-16 的调用是否都是你本人或你的脚本发出？
2. 以下 6 个问句是否确认是你本人的业务问数：千寻 1-10 月账单收入 / 千寻 GPU 账单机器机型 / 库洛科技账单收入从几月开始无收入 / 边缘云事业部 GPU 账单 / 销售一级部门账单收入 / Lucy 能查哪几张表、权限是否有变化？
3. 11-27、12-01、12-03、12-04、12-07、12-08、12-16 的 curl 批量调用（多数带 `forced_filters`）是哪个脚本或哪项验证？目前是否还在跑？
4. `__probe__` / `__x__` 等占位字段是脚本硬编码还是 agent 自动生成？目的是拿 KTX 报错里的 `Available:` 列清单，还是试探表是否存在（跨连接猜表）？
5. 当时是否因为 `lucy_read_source` / `entity_details` / `discover_data` 被行策略拒绝（`row_policy_requires_wrapped_tool` / `sensitive_metadata_forbidden`）而退回探针？若是，需要把正确的字段读取路径（wrapped 工具/授权）打通。
6. 还有哪些验证脚本/定时任务需要保留？是否同意拆令牌：个人业务问数用一个长期 PAT；验证脚本改用短有效期专用令牌？
7. 你名下另外 7 个 `verify-*` 令牌是否确认都已过期、没有残留脚本在跑？（系统显示仅本令牌 available）
8. `rowperm-verify-20261118` 是哪位管理员签发、为何有效期设到 2027-05-17？
9. 是否同意探针类调用改走 `lucy_catalog` / `lucy_read_source` / `lucy_explain_query` / `lucy_freshness`，不再向 `lucy_query` 传占位字段。

## 7. 已同步的文档修订（待校对，校对后按结论再定稿）

- REQ-0247 正文第 7 条、阶段 1 T1：由“疑似平台验证/管理员脚本”“停用 `rowperm-verify-20261118` 令牌”改为“归属 xuhan（徐韩，销管业务BP），业务问数与验证脚本混用；先校对后拆令牌/改脚本，不贸然停用”。
- 取证报告 v1.1 §2 第 5 条、§3 第 3 条、§5 工单答复稿第 2 条：同步更新为现实归属描述。
- `docs/backlog/README.md` 与 `docs/governance/e2e-ledger.md` 的 REQ-0247 行：同步补充“调用方归属已核，待与徐韩校对”。
- `/Users/zhangxingchen/Nutstore Files/.../20261211-ops 问题/20261216-P1-1问题回复-__probe__报错定性纠正.md` 中“我方平台验证脚本（如 `rowperm-verify` 令牌…）”的措辞，**待与徐韩校对后再修订**（当前 Nutstore 回复文件暂未改动）。
