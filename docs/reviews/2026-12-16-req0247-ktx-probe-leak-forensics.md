# REQ-0247 现场取证报告：`Column '__probe__' does not exist` 定性纠正（工单 P1-1）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 现场取证报告（不是功能 Spec，不构成开发授权或上线放行） |
| 稳定 ID | `REQ-0247`（工单 P1-1） |
| 版本 / 日期 | v1.1 / 2026-12-16（v1.0 首版；v1.1 补充调用方令牌归属与真实使用核对，见[归属与校对清单](2026-12-16-req0247-caller-attribution-xuhan-cross-check.md)，待与徐韩校对） |
| 环境 | 生产审计 API `http://10.69.95.109:8276`（只读）；Lucy `0.40.0`（gitSha `29b41837`），bundled KTX `0.16.0` |
| 数据源 | `GET /api/admin/audit/export`（access_log 调用流水，分页游标拉全） |
| 时间窗 | 主窗 2026-11-14 ~ 2026-12-08（27,890 行）；延伸窗 2026-12-08 ~ 2026-12-17（12,684 行） |
| 证据包 | `inbox/req-0247-forensics/20261216-2021/`（tmp，可删；结论已持久化于本报告与 REQ-0247 正文） |

## 1. 结论

**`__probe__` 不是 KTX 内部探测列泄漏，而是调用方（MCP agent／脚本）在 `lucy_query` 入参里主动传入的占位字段名。** KTX 的源级字段/度量校验按调用方传入的字段名报错，并回显该源 `Available: <可用列清单>`；请求在 KTX 源校验阶段失败，**没有进入 SQL 编译**。

| 维度 | 实测 |
|---|---|
| 窗口内 lucy_query 总量 / error | 17,794 / 2,717；`__probe__` error 占 error 的 5.2% |
| `args_summary` 含 `__probe__` | 280 行 / 86 个 request_id / 27 个会话 / 62 张表 |
| `error_detail` 含 `__probe__` | 141 行 / 64 个 request_id / 78 个 (request_id, lucy_turn_id) 对 / 59 张表 / 6 个账号 |
| 错误形态 | KTX 源字段校验 + `Available:` 清单 138 行；StarRocks `cannot be resolved` 2 行；KTX 度量校验 1 行 |
| 编译 SQL | 141 行 `generated_sql` 全为空；`query-artifacts` 抽检 `ERR_QUERY_ARTIFACT_NOT_FOUND` |
| 占位符变体 | 11 种：`__probe__`、`__probe_col__`、`__x__`、`__probe_measure__`、`__probe_columns__`、`__col_probe__`、`__probe_nonexistent_col__`、`__probe_nonexistent_m__`、`__nope__`、`__probe_fake_col__`、`__not_exist__` |
| 工单“81 次” | 接近去重后的 (request_id, turn) 78 对或较早快照口径 |
| 12-07 之后 | 延伸窗 12-08..12-17 仍出现 10 行（12-08 5 行、12-16 5 行） |

## 2. 证据链

1. **入参来源**：`args_summary` 是入站参数经 `webui/server/proxy/audit-privacy.ts::summarizeArgsForAudit` 的脱敏摘要（敏感键过滤、filters 摘要、值截断），不注入字段。哨兵名只出现在 `dimensions[].field`、`measures[]`、`measures[].expr`。
2. **仓库核对**：`webui/server`、`webui/client`、skills、wiki 检索无 `__probe__` 字面量；Lucy 不生成该标识符。
3. **任意性**：同一请求可同时使用 `__probe__` 与 `__x__` 并报 `Column '__x__' does not exist…`（audit id 87158），说明错误文本跟随调用方入参而非固定内部列。
4. **行为特征**：27 个探针会话中 7 个对 >1 个连接发同型探针（`sql_server`、`rds-test`、`kc-starrocks`、`fin_mysql`）；典型会话 `5573fbde-…` 跨 4 连接试探后，同会话完成 24 次成功 `lucy_query`；20/27 会话在探针后有成功查询。属于用报错 `Available:` 清单枚举字段的 schema/connection probing。
5. **账号/客户端分布（脱敏）**：U1 74 行、U2 29、U3 17、U4 13、U5 6、U6 2；客户端（行）：未上报 58、kscc-code 35、comate-adk 33、local 6、probe 5、wps 2、kscc-script 2。U1 的 token 标签为 `rowperm-verify-20261118`：归属 agent `xuhan`（徐韩，角色 `salesops_internet`＝互联网销管业务BP），11-18~12-16 共 829 次调用中混有 6 个已上报原文的真实业务问询（千寻/库洛科技/边缘云事业部等，103 次调用）与 curl 批量探针/验证流量（154 次 `__probe__`，0 成功）；**此前“疑似平台验证脚本”的表述撤回**，详见[调用方归属与 xuhan 校对清单](2026-12-16-req0247-caller-attribution-xuhan-cross-check.md)。U4 为 `lucy_admin` 账号；其余为业务账号 + 对话型 agent。

### 触发条件假设验证

| 代号 | 假设 | 结论 |
|---|---|---|
| T1 | 无度量、仅 dimensions | falsified（141 条中 dimensions-only=0） |
| T2 | 空投影 | falsified |
| T3 | 特定 filters/segments | falsified（无 filters 同样触发） |
| T4 | 源表列名冲突 | falsified（错误随调用方任选哨兵名变化） |
| T5 | 版本相关 | unproven（仅观测 0.16.0；机制为输入校验回显） |
| T6 | 调用方哨兵字段探测 | **proven** |

### 样本索引（脱敏；详见证据包 `samples.jsonl`）

| 样本 | audit_id | ts (UTC) | source/表 | 形态 |
|---|---|---|---|---|
| S1 | 81773 | 2026-11-25T08:35:26Z | biods.dbo.ods_pulsar_uf_purchase_asset_logbook | measures expr `count(<t>.__probe__)`，无 dimensions |
| S2 | 92113 | 2026-12-02T08:40:25Z | bidw.dbo.dwd_uss_token_bill_income_dtl | dimensions `__probe__` + measures count |
| S3 | 92992 | 2026-12-03T09:17:12Z | dwd.dwd_pub_sy_base | dimensions `__probe__` + expr measure |
| S4 | 95100 | 2026-12-04T10:26:38Z | dwd.dwd_pub_sy_fy27_budget_product_pnl | dimensions `__probe__` + string measure |
| S5 | 87158 | 2026-11-26T11:38:59Z | ods.ods_uss_quotation_order_info | dimensions `__probe__` + measures `__x__`，报错报 `__x__` |
| S6 | 68646 | 2026-11-20T03:51:20Z | bidw.hs_order_item_dtl_all | 同会话跨 4 连接探针之一（fin_mysql） |
| S7 | 118382 | 2026-12-16T10:44:52Z | dm_app_sp_bill_adjust_dtl | 延伸窗仍现：measures `count(<t>.__probe__)` + 行策略 forced_filters |

## 3. 处置建议

1. **撤销原 Step 2 的 `ktx_internal_probe_leak` 标签方案**：这是调用方输入错误，不是内部编译故障；改标签会掩盖真实入参问题。
2. **不提交 KTX 上游编译器 bug**；如需收敛 `Available:` 全量列清单回显，与 KTX 另行协商。
3. **调用方治理（优先、零代码）**：先与 xuhan（徐韩，销管业务BP）核对其令牌 `rowperm-verify-20261118` 的业务问数与验证脚本混用情况，**不贸然停用该令牌**；校对后建议拆令牌（个人业务 PAT＋短有效期验证专用令牌）并改造探针调用；`lucy_admin` 关联脚本另行排查；业务侧 agent 提示词/技能改走 `lucy_read_source` / `lucy_catalog` / `lucy_explain_query`。详见[归属与校对清单](2026-12-16-req0247-caller-attribution-xuhan-cross-check.md)。
4. **可选 Lucy 侧入参前置校验（需另行裁定/授权）**：对 `dimensions[].field` / `measures[]` / `measures[].expr` 中形如 `__[A-Za-z0-9_]+__` 的哨兵字段返回 `invalid_arguments` 类可操作提示，不计 `upstream_error`。

## 4. 未证实 / 证据边界

- 未直连 KTX 上游或取 KTX 容器日志，未取 KTX 编译日志；结论基于 8276 审计流水与仓库源码核对。
- 未主动重放生产调用（只读取证）；离线复验与证伪对照见证据包 `repro.md`。
- 客户端归属仅依据审计 `client` / `client_version` / `token_label`，未做身份归因确认。
- 导出中 `error_detail` 按 500 字符截断（尾部 `<truncated sha256:…>`）。

## 5. 工单 P1-1 答复稿（可发送）

> **标题**：关于《Lucy 平台问题工单-20261211》P1-1（`Column '__probe__' does not exist`）的核实结果
>
> 赵颖，你好：
>
> 我方已于 2026-12-16 对 8276 审计流水（2026-11-14 ~ 12-08）做了全量核实，P1-1 的定性需要纠正：**该报错不是 Lucy 或 KTX 的内部探测列/编译器缺陷，而是调用方在 `lucy_query` 入参里主动传入了占位字段名 `__probe__`**（`dimensions[].field`、`measures[]` 或 `measures[].expr`）。KTX 的源级字段校验按调用方传入的字段名报错，并附上该源 `Available: <可用列>` 清单——这正是部分 agent 用来枚举表字段/试连接的方式。
>
> 核实数据（与工单“81 次”的口径差异）：主窗共 141 行 `error_detail` 含 `__probe__`，去重后为 64 个 request_id、78 个 (request_id, 问询轮次) 对，覆盖 59 张表、6 个账号；占窗内 `lucy_query` error 的 5.2%。共发现 11 种调用方自造占位名（`__probe__`、`__x__`、`__probe_col__` 等）；141 行 `generated_sql` 全部为空，说明请求在源校验阶段即失败，未进入 SQL 编译。27 个含探针的会话中有 7 个对多个 `connectionId` 轮询试探（`sql_server`/`rds-test`/`kc-starrocks`/`fin_mysql`），其中 20 个会话在探针后正常查数成功。12-08 之后仍零星出现（12-08 5 行、12-16 5 行）。
>
> 我方后续动作：
> 1. 不再将其作为 KTX 编译器 bug 提交上游，也取消原计划的代理层内部故障标签方案；
> 2. 先治理调用方：调用方账号 `xuhan`（徐韩，销管业务BP）名下 `rowperm-verify-20261118` 令牌存在 `__probe__` 等占位字段探测调用（与真实业务问数混用，具体脚本与行为正与其本人核对），另有 `lucy_admin` 账号关联脚本；我方将协同整改（不直接停用业务令牌），推动改用 `lucy_read_source` / `lucy_catalog` / `lucy_explain_query` 读取字段与连接，不再用 `__probe__` 等占位字段试探；
> 3. 评估在 Lucy 侧对明显哨兵字段做入参前置校验并返回可操作提示（需另行立项授权），以及和 KTX 协商收敛报错里的全量 `Available:` 列清单。
>
> 如工单方需要，我们可另行提供脱敏样本摘要。感谢反馈——这条线索也帮助我们发现并收紧了 agent 的字段探测习惯。
>
> （附：取证报告 `docs/reviews/2026-12-16-req0247-ktx-probe-leak-forensics.md`）

## 6. 补充：调用方令牌归属与真实使用核对（2026-12-16 晚，待与徐韩校对）

- 探针主力令牌 `rowperm-verify-20261118` 归属 agent `xuhan`（徐韩），角色 `salesops_internet`（互联网销管业务BP），名下 8 个令牌中唯一 `available`，有效期 2026-11-18 → 2027-05-17。
- 该令牌 11-18 ~ 12-16 共 829 次调用：既有 6 个已上报原文的真实业务问询轮次（共 103 次调用：千寻/库洛科技/边缘云事业部账单收入等），也有 154 次 `__probe__` 全失败探针与 12-01 起的 curl 批量验证流量 → 定性为**业务问数与验证脚本混用**。
- 结论修正：撤回“疑似平台验证/管理员脚本”的表述；校对前**不建议停用/撤销该令牌**，建议与徐韩校对后拆令牌（个人业务 PAT＋短有效期验证令牌）并改脚本。
- 完整事实表、6 轮问询、按日分布与 9 条待校对问题见[调用方归属与 xuhan 校对清单](2026-12-16-req0247-caller-attribution-xuhan-cross-check.md)。
