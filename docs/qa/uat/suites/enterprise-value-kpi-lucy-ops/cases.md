# REQ-0310 v0.3 用例清单

全部必测，当前 NOT RUN。按 [夹具](fixtures.md) 独立重置。每项保存脱敏请求、响应、期望与实测、执行身份及耗时。拒绝需有未执行证据，内部绑定与重建只看隔离服务诊断，禁止向 MCP 暴露内部 ID。正例默认 R 以 data_query_run 指定 connectionId=lucy-ops，无顶层源名。对照管理操作由 Owner 独立执行。

| 用例 ID | 覆盖 SC | 操作 | 必过断言 |
| --- | --- | --- | --- |
| EVKO-01 | SC-01 | F0 冷启动只传连接及 measures=["ops_agents.agent_count"]，新增 Agent 后原请求重发。另用 dimensions 对象 field 分组读 agent_id、workload_class、materialized_at。再以 ops_calls.call_count 携 gov.calendar_days=7 | 计数 K→K+1，明细匹配配置且 UTC 时间非空。仅一代，旧代仍在也不累加。W0 返回 gov_filters_not_allowed_on_legacy_ops_source |
| EVKO-02 | SC-02 | F1 活跃组按 call_day_cst、call_access_class、agent_id 取全并分别计算 D 和近 30 日，核对 UTC 16:00 分界 | 两类 DAU、MAU、粘性逐一等于 F1，噪声无影响，报告 X-01 状态 |
| EVKO-03 | SC-03 | F2 读取 ops_monthly_retention，分别使用默认、7 日、30 日，按月和类别取全 | 同一锚月均 12 行，六组交集及率逐项等于 F2，上月为空返回 NULL |
| EVKO-04 | SC-04 | F1 查询 ops_inquiries 日与类别，按周/月归并；读 schema 并请求 question_text | 只见 t2、t3、t5，2/1、合计 3，NULL 保留。元数据无禁止列，原文查询拒绝，响应无哨兵 |
| EVKO-05 | SC-05 | F1 取 W 内 ops_calls 的事件、Agent、结果、turn、可用状态及两项查询计数，独立归并 | 成功 4/7，解决 1/4，缺归因 1，窗外重试不计，GET 404 不改变结果 |
| EVKO-06 | SC-06 | F3 查询 ops_semantic_coverage，用 GET /api/sources 按 §3.1 同口径对照并记录排除项 | a–h 唯一，无运维/停用表。逐表核对 5 个整数标志、完成度和授权集合，done 3/8、defined 5/8 |
| EVKO-07 | SC-07、08 | F0 对照 ops_map_meta 与图谱，F4 查 ops_latency_daily 并记录冷重建及重复读取，检查 Skill/Wiki | 四原数、两率同窗一致，日分位匹配 F4，5xx 明确归外部，冷重建超过 2s 须排查复测 |
| EVKO-08 | SC-09 | F0 用 A 对普通业务连接做合法、越权两组基线与候选比较，另在 R 重建期间重复 | 合法结果及拒绝语义一致。各组中位数和 P95 对照并附受影响场景 MIP 判定，明显回退须定位修复复测 |
| EVKO-09 | SC-09 | U1 连续升级启动两次，对照 PRAGMA、资产摘要、角色与连接。用原身份查旧表和四新源，Owner 显式增四表后再查，恢复原授权 | 两旧表各补两列无重复，16 源已启用无资产冲突，原角色字节未变。旧表持续可用，新源先拒后可查，回退后再拒。无手工重建 |
| EVKO-10 | SC-09 | 分别启动 U2/U3/U4。U2 查旧表及新源，A 查已知和未知 ops 源。U4 显式绑定 R 后逐一读四新源 | U2 定制保留且仅原授权成交，A 两次均 ACL 拒绝无探测差异，无物化。U3 保留定制文件、报 OPS_EVIDENCE_ASSET_CONFLICT 且未就绪。U4 缺则创建 16 源角色，无自动绑定，授权后可查 |
| EVKO-11 | SC-01 | 执行下方解析矩阵，记录响应和出站诊断，再在同 MCP 会话修正为唯一合法源 | 拒绝不建快照、不转发，合法治理查询仅绑定一代，保留普通过滤，重试成交 |
| EVKO-12 | SC-06 | F3 固定 W 和参数，TTL 内先重复一次，随后只保存 b 的 overlay 并立即重查，恢复后再查 | 首次重复命中，配置与 ktx 未变，语义变更两次均换代。done 3→4→3，高频 done 1→2→1，访问次数不变。另附并发漂移/读取失败单测，证明扩展代拒绝时旧治理源仍可用 |
| EVKO-13 | SC-06 | F3 按三元组取访问次数和标志，按独立事件清单重算，再换空访问副本 | 8,5,5,3,2,1,0,0，激活 6/8 和 5/6，Top 为 a,b，两率 1/2、2/2。空访问两激活率 0，Top 两率 NULL |
| EVKO-14 | SC-03 | F2 以已过去的月首为 endIso、前七天为查询窗，检查首尾 1ms、前置月及两类，另附月末当天时钟单测 | 基线月不展示，首行交集 1，未结束月不入集，12 行逐项一致，无重复 Agent |
| EVKO-15 | SC-08 | F4 对两个桶独立升序复算，核对 query_count、ok_count、duration_sample_count、P50、P95，附 NULL 聚合单测 | 交互 23/21/20、9/18，集成 1/0/0、NULL/NULL。空值单测 3/2/1、0/0 |

## EVKO-11 解析矩阵

1. 合法单源用显式和省略源两支，对照 ops_agents、ops_map_meta、ops_table_adoption 的配置、图谱及授权人口真值。以 agent_id 单谓词、平铺对象、合法 dimensions/order_by 对象和顶层 gov 组合，验证剥离、单代顶层合取及过滤后结果。以值 `'ops_calls.call_count'` 和 `'gov.calendar_days'` 作字面量负控，匹配不到时正常返回空集。
2. 遗留源携合法顶层 gov 按 EVKO-01。治理与遗留混查含合法 gov、两个治理源均拒 `ops_governance_multi_source_unsupported`。显式源与引用冲突拒 `ops_governance_source_conflict`。客户端引用 snapshot_id 拒 `ops_governance_snapshot_filter_forbidden`。
3. W0、治理、混查分别直发嵌套 and/or 内含 gov 及布尔组合字符串，按 §4.1 原形状错误拒绝；单独字符串 gov 返回 gov_filter_must_be_object。用仅获 ops_agents 的副本发未限定 agent_count 拒 `ops_governance_source_unresolved`，明确源后重试。公开 schema 不支持的形状以原始 JSON-RPC 负测，另附递归解析单测，不要求客户端 SDK 构造合法请求。
