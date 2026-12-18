# UAT 用例 — `UAT-SUITE-DETAIL-SYNC-GUIDANCE`

| 用例 | 合同 SC | 输入／步骤 | 期望（可判定断言） | 证据 |
|---|---|---|---|---|
| DSG-R0 | 环境 | 隔离 Docker lean 栈启动；记录镜像摘要/SHA/KTX 版本与初始发布权威基线；准备管理员（具语义发布/重建索引权限）、普通查看者、纯 MCP 业务 Agent；记录 WebUI 真实前台浏览器规格与改前基线 | `gitDirty=false`；前台浏览器 vs API 计时分列；账号权限实测符合 | `evidence.json` `DSG-R0-*` |
| DSG-01 | SC-01 | 启用新表/保存 Manifest 但不点「同步索引并生效」；执行纯明细 `lucy_query` 与同表带 `measures` 聚合查询 | 纯明细 fail-closed 拒绝、零 SQL 下发；同表聚合查询成功且独立 SQL 真值一致 | `DSG-01-*` |
| DSG-02 | SC-02 | 同 DSG-01 的未同步纯明细拒绝 | `reason:"field_exposure_unavailable"`、`detail_reason:"index_not_synced"`、`message` 不以 `Access denied` 开头、`next_step.retryable===true`（域语义：责任方处理后原请求有效）、`recovery={owner:"governance",action:"handoff",phase:"planning",executionStatus:"not_executed",traceId}`、顶层 `retryable` 若存在同值不矛盾、`trace_id`、`feedback.category:"governance"`、无扁平 `owner:"admin"`/`action:"sync_semantic_index"`、`repair` 为可执行同步指引 | `DSG-02-*` |
| DSG-03 | SC-03 | 四类发布权威夹具（`index_not_synced` / `recovery_pending` / `execution_unconfirmed` / `generation_mismatch`）＋ `PublishedContentUnavailableError` / 无效引用 ＋ `detail_grain_internal_error`（REQ-0235 D2 `view_current_check`）＋ 穷举 proof reason 与 9 stages 映射表逐项 | 四类子码逐一命中、响应无本地路径/内部密钥/未授权对象名；`recovery_pending` 引导先关闭恢复、禁止一键同步 CTA；`PublishedContentUnavailableError`/`attempt_reference_invalid`/`release_reference_invalid` 保持 `definition_or_generation_unavailable`；`detail_grain_internal_error` 保持 REQ-0235 D2（`retryable:true`/内部审计 `internal_error`）不被改写；无映射者保持 `definition_or_generation_unavailable` 且不附同步引导 | `DSG-03-*` |
| DSG-04 | SC-04 | 对未同步源执行 `lucy_explain_query`/`data_query_explain`（无度量明细，按 `capabilityId` 路由）；另构造 `grain_not_exposed` 等其他不可用原因对照 | 发布权威原因：成功规划响应（`isError` 字段省略）、`detailPlanning.available===false`、`detailExecutable===false`、同 `detail_reason`/`repair`/`recovery` 建议；其他原因保持既有 `detail_reason`/语义，不附同步引导；零 SQL | `DSG-04-*` |
| DSG-05 | SC-05 | 真实前台浏览器（Chrome 1440×900）管理员页面（`owner｜operator`）：启用表/保存 Manifest 后观察来源级横幅与「同步索引并生效」按钮；另测 `recovery_pending` 态与跨来源并发变更；监控网络与后台日志；点击前不操作 | 横幅/按钮按来源级状态正确展示（`recovery_pending` 仅见关闭恢复引导无同步按钮）；点击前后台零自动 `POST /api/semantic-assets/reindex`；确认页展示受影响全部来源与 `globalPendingDigest`，摘要冲突被拒并提示刷新；浏览器与 API 耗时分列计时 + 截图 | `DSG-05-*` |
| DSG-06 | SC-06 | 管理员点击「同步索引并生效」完成；观察横幅；重放原纯明细 `lucy_query` 请求；对照独立 SQL 真值 | 横幅消退；原请求原样成交且返回真实行粒度数据与独立 SQL 一致；同步期间改写/导航按既有 UI 合同 | `DSG-06-*` |
| DSG-07 | SC-07 | 普通查看者（无发布/索引权限）登录前台观察同一页面 | 不显示可点击同步按钮，仅见只读状态提示；无自动请求 | `DSG-07-*` |
| DSG-08 | SC-08 | 真实无表权/列权/未暴露字段/行策略拒绝请求（`grain_not_exposed` 等） | 保持既有权限拒绝语义与形状，不带 `detail_reason` 同步子码、不附 `recovery`，不混淆 | `DSG-08-*` |

## 判定规则

逐用例按断言全量满足方可 PASS；WebUI 部分必须有真实前台浏览器证据与截图、浏览器/API 分列计时；任意新增自动 reindex 或违反 fail-closed 记 FAIL；环境不足记 BLOCKED；清理完成方可登记结果。
