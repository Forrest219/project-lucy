# 平台运维可问题库（lucy-ops 升级盘点）

| 元数据 | 内容 |
|---|---|
| 文档名称 | 平台运维可问题库 |
| 文档类型 | Roadmap／产品盘点（**不是**功能 Spec；**不构成**开发授权） |
| 版本 | **v1.3**（题目不变 **102**；补充：43 问归属已由 [REQ-0228 Spec §1.2](../specs/lucy-20261209-ops-observability-control-surface-spec.md) 统一分配，本表「拟归通道」冲突时以其为准） |
| 撰写日期 | 2026-12-09 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | v1.1；委托人裁定：统计线（REQ-0226）只做**数据统计类**问答；2026-12-09 委托人另授权整体分工，活态读数与探针归 REQ-0228 |
| 适用范围 | 平台运维**统计可问**升级的需求澄清与切片输入 |
| 输出位置 | `docs/roadmap/lucy-20261209-platform-ops-askable-question-bank.md` |
| 状态 | **题库定稿＋统计补充**｜可作需求池输入 |
| 授权边界 | **题库定稿／补充 ≠ 立项 ≠ Spec 终稿确权 ≠ 开发授权** |

## 0. 定位与跨波次基线

站在 **P3 运维方·运行观察面**维护规范问句。

**本流范围（委托人 2026-12-09）：只做数据统计类问答**（人口／次数／分布／排名／清单计数／漂移表数等）。  
**统计线不管：** 能力探查（「OPS／MCP 能不能查／能不能触发」）、reindex／publish 操作指引、故障处置步骤、health／runbook 执行类问题——**不纳入 REQ-0226 实现与验收**。这些题的归属（探针／统计／runbook）由 [REQ-0228 Spec §1.2](../specs/lucy-20261209-ops-observability-control-surface-spec.md) 统一分配（43 问：探针 25、统计线 10、runbook 8）；本表「拟归通道」列与之冲突时以该 Spec 为准。

**跨波次共同基线（R06）：**

1. Q1–Q6 回归不得因新投影而破坏；Skill 须继续可路由。
2. 治理源 `unready` 时保留 W0 调用流水可用（N01）。
3. 存量 Role 未扩表 → 诚实 deny＋扩表／模板重建路径（D22）；不得静默空结果。
4. 区分四态回答：`unready`／证据不全／无权限／可信零值。
5. 硬禁：首次调用冒充创建；`token_label` 去重当 Token 人口；「从未访问」假关闭。

**Pri 判据（R07）：** 中断用户主路径／误判风险／恢复成本高 → 优先于纯增长 KPI。

## 1. 字段说明

| 列 | 含义 |
|---|---|
| 现行通道 | 今天应去哪里看／问 |
| 拟归通道 | 若升级投影，目标入口（可与现行相同） |
| 覆盖态 | 仅当**拟归 `lucy-ops` 且现不能诚实答**时标 `gap` |

覆盖态：`covered`／`partial`（含「事实可答、Skill 路由待核」）／`gap`／`admin_only`／`channel_other`／`deferred`。

## 2. 模块索引

| 模块 | 主题 | 条数 | P0 |
|---|---|---|---|
| M01 | 实例健康／就绪／MCP 主路径 | 6 | 4 |
| M02 | Agent 人口与生命周期 | 12 | 3 |
| M03 | Token 人口与生命周期 | 11 | 1 |
| M04 | 调用用量／成败／工具 | 11 | 4 |
| M05 | 访问深度 MECE／沉默 | 8 | 4 |
| M06 | 授权图／越权／覆盖率 | 9 | 3 |
| M07 | 表采用／语义覆盖 | 7 | 3 |
| M08 | 连接／启用表／目录／内容资产 | 10 | 3 |
| M09 | 拒绝／错误／时延／故障归因 | 9 | 4 |
| M10 | 配置变更／运维步骤 | 8 | 1 |
| M11 | 容量／覆盖水位／资源 | 5 | 1 |
| M12 | 交付／升级／备份／回滚 | 6 | 3 |
| **合计** | | **102** | **34** |

## 3. 题库正文

### M01 实例健康／就绪／MCP 主路径

| ID | Pri | 问句 | 单位 | 现行通道 | 拟归通道 | 覆盖态 | 备注 |
|---|---|---|---|---|---|---|---|
| OPS-H-01 | P0 | 实例是否就绪（readyz）？诊断快照是否显示异常？ | 就绪布尔＋诊断摘要 | health | health | channel_other | 区分 /api/readyz 与诊断快照；非 lucy-ops |
| OPS-H-02 | P0 | 产品版本／gitSha 与实际运行镜像摘要分别是什么？ | 版本＋镜像摘要（分源） | health | health | channel_other | 产品版本与镜像摘要分源披露 |
| OPS-H-03 | P0 | KTX／执行层是否 ready？bundledKtxVersion？ | ready＋版本 | health | health | channel_other | H-01 下钻 |
| OPS-H-04 | P1 | MCP 公开入口是否已配置？当前是否真实可达？ | 配置态＋可达性（分列） | health | health | channel_other | configured ≠ reachable |
| OPS-H-05 | P1 | 最近一次进程／容器重启时间？ | ts | runbook | runbook | channel_other |  |
| OPS-H-09 | P0 | 具备既有权限的纯 MCP 客户端，当前能否完成一次代表性只读问数？失败在哪一环？恢复后如何复验？ | 成交／失败环节／复验步骤 | health+runbook | health+runbook | channel_other | P3 故障主路径；R07 新增 |

### M02 Agent 人口与生命周期

| ID | Pri | 问句 | 单位 | 现行通道 | 拟归通道 | 覆盖态 | 备注 |
|---|---|---|---|---|---|---|---|
| OPS-A-01 | P0 | 现在配置了多少 Agent（含未启用）？ | 配置人口 | lucy-ops | lucy-ops | covered | Q1／ops_agents.agent_count |
| OPS-A-02 | P0 | 启用／停用各多少？ | 两计数 | lucy-ops | lucy-ops | partial | 物理列 enabled 已有；缺省 Skill 路由待核 |
| OPS-A-03 | P0 | 过去 N 天（默认 7，可 30）新创建了多少／哪些 Agent？ | **计数＝窗内已提交 `agent_create` 操作数**（审计行 id／幂等键消重试，**不按** agent_id 折叠）；名单＝每次创建事件。窗＝上海日历半开（对齐治理日历窗）。**入口＝** 经 Admin／配置写路径落入 `config_change_log` 且 `change_type=agent_create`∧`write_status=committed` 的记录（不含手工改 YAML 未走审计者）。**覆盖：** 列表查询不能证明窗内审计连续完整 → 默认答「已观测创建事件数」并披露覆盖未知；仅当实例能证明审计自某起点连续且窗内无事件时，才可报可信 0 | lucy-ops | lucy-ops | gap | 首切片；禁首次调用；R15 闭合 |
| OPS-A-05 | P1 | 过去 N 天删除了多少／哪些 Agent？ | 窗内已提交 agent_delete 事件（去重策略写明） | lucy-ops | lucy-ops | gap | 波次1后；非首切片 |
| OPS-A-06 | P1 | 过去 N 天 Agent 净变动（已观测 create−delete）？ | 净事件差；披露≠名册期末−期初 | lucy-ops | lucy-ops | gap | 仅已覆盖审计事件 |
| OPS-A-07 | P1 | 过去 N 天实际启停翻转了哪些 Agent？ | enabled 布尔翻转事件（非一切 patch） | lucy-ops | lucy-ops | gap |  |
| OPS-A-08 | P1 | 名册中 created_at 未知的 Agent 有多少／名单？无记录 vs 审计不可读如何区分？ | 未知人口＋原因码 | admin | admin | admin_only | R01：先 Admin 诊断 |
| OPS-A-09 | P1 | 按绑定 Role 的 Agent 数量分布？ | Role→count | lucy-ops | lucy-ops | partial | role_id 已有；路由待核 |
| OPS-A-10 | P1 | 按 workloadClass 分布？ | class→count | lucy-ops | lucy-ops | gap | 字段未投影 |
| OPS-A-11 | P1 | 过去 N 天新建但窗内无默认用量调用的 Agent？ | create∩无活跃；须先有 A-03 事件源 | lucy-ops | lucy-ops | gap | 依赖生命周期×activity |
| OPS-A-12 | P2 | 谁创建／删除了这些 Agent？（汇总） | actor 分布 | admin | admin | admin_only | 受限 Admin；不进 lucy-ops 明细 |
| OPS-A-13 | P2 | 过去 N 天净增与名册期末−窗起点差是否一致？ | 一致性披露（通常否） | lucy-ops | lucy-ops | deferred | 教育题：事件净增≠存量差分 |

### M03 Token 人口与生命周期

| ID | Pri | 问句 | 单位 | 现行通道 | 拟归通道 | 覆盖态 | 备注 |
|---|---|---|---|---|---|---|---|
| OPS-T-01 | P0 | 当前可用 Token 人口？ | availableTokenCount 合计 | lucy-ops | lucy-ops | covered | 禁 label 去重 |
| OPS-T-02 | P1 | 过去 N 天显式签发操作数／涉及凭证数？ | 操作数与凭证数分列 | lucy-ops | lucy-ops | gap | 非首切片；token_create |
| OPS-T-03 | P1 | 过去 N 天显式吊销操作数？随 Agent 删除失效的凭证是否另列？ | 显式 revoke 操作数；级联失效另列 | lucy-ops | lucy-ops | gap | R02 澄清单位 |
| OPS-T-04 | P1 | 过去 N 天续期操作数／凭证数？ | 操作数与凭证数分列 | lucy-ops | lucy-ops | gap |  |
| OPS-T-05 | P1 | 即将在 N 天内过期的可用 Token 数？ | 将过期人口 | lucy-ops | lucy-ops | gap | 需 expires 投影 |
| OPS-T-06 | P1 | 哪些 Agent 可用 Token 为 0？ | Agent 名单 | lucy-ops | lucy-ops | partial | 列已有；路由待核 |
| OPS-T-07 | P1 | 配置 Token 条目 vs 可用人口差？ | 两计数差 | lucy-ops | lucy-ops | partial | 度量已有；路由待核 |
| OPS-T-08 | P2 | 过去 N 天签发后从未调用的 Token？ | — | lucy-ops | lucy-ops | deferred | R02：无凭证代次前不开；禁无流水=从未调用 |
| OPS-T-09 | P1 | 吊销后是否仍出现成功放行调用？（拒绝尝试另计） | 成功放行异常计数；拒绝尝试分列；**须同一凭证代次关联**；关联不足→未知 | admin | admin | admin_only | 现行证据**待核**；无代次关联不得宣称；R16 |
| OPS-T-10 | P2 | 按 actor 的签发／吊销频次？ | actor→count | admin | admin | admin_only |  |
| OPS-T-11 | P1 | 某 Agent 下按标签汇总的窗内调用次数与最近调用时间？ | Agent×label 用量（D23） | lucy-ops | lucy-ops | covered | 非凭证身份；已有 ops_tokens |

### M04 调用用量／成败／工具

| ID | Pri | 问句 | 单位 | 现行通道 | 拟归通道 | 覆盖态 | 备注 |
|---|---|---|---|---|---|---|---|
| OPS-C-01 | P0 | 过去滚动 24h 或近 7 个 UTC 日调用总次数？（默认用量∧自追问排除） | call_count；窗类型写明 | lucy-ops | lucy-ops | covered | W0 |
| OPS-C-02 | P0 | 同上窗按 outcome 分布？ | ok／denied／error | lucy-ops | lucy-ops | covered |  |
| OPS-C-03 | P0 | 同上窗最活跃的 N 个 Agent？ | 排名 | lucy-ops | lucy-ops | covered |  |
| OPS-C-04 | P0 | 同上窗哪些工具调用最多？ | tool 排名 | lucy-ops | lucy-ops | covered |  |
| OPS-C-05 | P1 | 同上窗 lucy_query 次数与同窗占比？ | 计数＋占比 | lucy-ops | lucy-ops | partial | 两次聚合可答；路由待核 |
| OPS-C-06 | P1 | 窗内配置 Agent 已上报的真实问询合计？ | real_question_count 合计 | lucy-ops | lucy-ops | covered | Q4 度量；非趋势 |
| OPS-C-07 | P1 | 按 UTC call_day 的调用时序？（小时级另标缺口） | 日时序 | lucy-ops | lucy-ops | partial | 有 call_day；缺小时 |
| OPS-C-08 | P1 | 同上窗哪些 Agent 错误最多？ | error 排名 | lucy-ops | lucy-ops | covered |  |
| OPS-C-10 | P2 | 按连接统计触达调用数（调用去重；跨连接不可直接相加）？ | connection→去重调用 | lucy-ops | lucy-ops | partial | 披露无法归因调用 |
| OPS-C-11 | P1 | 窗内「已上报真实问询数（conversation_turns）」与「默认用量调用数」的比率？ | 比率＝Σ real_question_count（配置 Agent）／同集合 Agent 的 W0 call_count；事件集见 [Spec §4.2](../specs/lucy-20261101-ops-evidence-askable-governance-spec.md)；缺报问询单独披露 | lucy-ops | lucy-ops | gap | 分母限同一 Agent 集合；关联 REQ-0218–0220 |
| OPS-C-12 | P2 | 评测探针在窗内调用中的占比？ | 占比 | lucy-ops | lucy-ops | deferred | 默认用量已排除；勿双口径 |

### M05 访问深度 MECE／沉默

| ID | Pri | 问句 | 单位 | 现行通道 | 拟归通道 | 覆盖态 | 备注 |
|---|---|---|---|---|---|---|---|
| OPS-D-01 | P0 | 过去 7 个 UTC call_day 哪些 Agent 访问了？ | 窗口活跃名单（严格 7 个 UTC 日） | lucy-ops | lucy-ops | covered | Q2；**不得**用 `gov.window_hours=168` 替代（滚动 168h≠7 个 UTC 日）；滚动窗另题 OPS-D-01b（未开） |
| OPS-D-02 | P0 | 连续 30 个上海日历日沉默的 Agent？ | 沉默名单 | lucy-ops | lucy-ops | covered | Q3；≠窗口无记录 |
| OPS-D-03 | P0 | MECE 五档各多少 Agent？ | 五档计数 | lucy-ops | lucy-ops | covered | Q4 |
| OPS-D-04 | P0 | 「窗口仅连接」有哪些 Agent？ | 档②名单 | lucy-ops | lucy-ops | covered |  |
| OPS-D-05 | P1 | 「窗口查数未问」有哪些？ | 档④名单 | lucy-ops | lucy-ops | covered |  |
| OPS-D-06 | P1 | 「窗口问询活跃」有哪些？ | 档⑤名单 | lucy-ops | lucy-ops | covered |  |
| OPS-D-07 | P1 | 沉默且仍启用且有可用 Token 的 Agent？ | 闲置授权名单 | lucy-ops | lucy-ops | partial | 同窗同代际集合差；非新投影必经 |
| OPS-D-08 | P2 | 窗口无记录与沉默 Agent 如何区分？ | 口径说明题 | lucy-ops | lucy-ops | covered | Wiki／Skill 已有；非对账 |

### M06 授权图／越权／覆盖率

| ID | Pri | 问句 | 单位 | 现行通道 | 拟归通道 | 覆盖态 | 备注 |
|---|---|---|---|---|---|---|---|
| OPS-G-01 | P0 | 授权路径／访问路径总数？ | 两计数 | lucy-ops | lucy-ops | covered | ops_map_meta |
| OPS-G-02 | P0 | 确凿越权边有多少／哪些？ | 边集合 | lucy-ops | lucy-ops | covered |  |
| OPS-G-03 | P0 | 需复核／dormant／overflow 边各多少？ | state 分布 | lucy-ops | lucy-ops | covered |  |
| OPS-G-04 | P1 | 孤儿授权有多少？ | orphan_grants | lucy-ops | lucy-ops | covered |  |
| OPS-G-05 | P1 | 快照覆盖率？ | ratio／分子分母 | lucy-ops | lucy-ops | covered |  |
| OPS-G-06 | P1 | 原始调用 vs 拒绝调用（图 meta）？ | 两计数 | lucy-ops | lucy-ops | covered |  |
| OPS-G-07 | P1 | 某 Agent 授权路径覆盖哪些连接／表？ | 路径明细 | lucy-ops | lucy-ops | covered |  |
| OPS-G-08 | P2 | 近窗有授权路径但无对应访问路径触达的规模？ | 授权路径未触达计数 | lucy-ops | lucy-ops | partial | 单位＝路径非边／表 |
| OPS-G-09 | P2 | trust／focus 参数下授权路径集合是否被 token focus 误改？ | 不变性检查 | lucy-ops | lucy-ops | covered | SC-08f；Skill 已披露 |

### M07 表采用／语义覆盖

| ID | Pri | 问句 | 单位 | 现行通道 | 拟归通道 | 覆盖态 | 备注 |
|---|---|---|---|---|---|---|---|
| OPS-S-01 | P0 | 近 30 个上海日历日，授权面可解析表中哪些近窗未访问？（排除 deny／评测） | 表名单；对齐 Q5 | lucy-ops | lucy-ops | covered | 禁「从未」；人口≠启用表库存 |
| OPS-S-02 | P0 | 哪些表活跃率最高／最低？（active_days/denom_days；披露 days_online_in_window） | activity_rate | lucy-ops | lucy-ops | covered | Q6／D19 |
| OPS-S-03 | P1 | 启用表中语义未完成多少张？ | completion≠done | admin | admin | admin_only |  |
| OPS-S-04 | P1 | 按连接分组的近窗未访问表数？（目录启用库存见 N-03） | 连接→未访问数 | lucy-ops | lucy-ops | partial | Q5 分组；不与启用库存混称 |
| OPS-S-05 | P0 | 过去 7 个 UTC 日，哪些表在成功查数调用中被触达最多？ | 表排名；outcome=ok 且查数工具；粒度＝调用×表 | lucy-ops | lucy-ops | covered | 旧问「被问得最多」须先澄清＝成功查数触达（非 deny、非真实问询归因）；R19 |
| OPS-S-06 | P1 | 查询窗内可归因 W0 流水中仅以 deny 出现的表？ | 表名单＋归因缺口说明 | lucy-ops | lucy-ops | partial | 不证明无有效访问 |
| OPS-S-07 | P2 | 新启用后从未 allow 访问的表？ | — | lucy-ops | lucy-ops | deferred | D18；需启用锚点 |

### M08 连接／启用表／目录／内容资产

| ID | Pri | 问句 | 单位 | 现行通道 | 拟归通道 | 覆盖态 | 备注 |
|---|---|---|---|---|---|---|---|
| OPS-N-01 | P0 | 当前有多少数据连接？各引擎类型？ | 连接清单 | admin | admin | admin_only | 入口：/connections |
| OPS-N-02 | P0 | 哪些连接最近连通测试失败？（时间范围写明） | 失败清单 | admin（**证据待核**） | admin | admin_only | 现行入口待核；不得假装已有清单 API |
| OPS-N-03 | P1 | 各连接已发现表 vs 已启用表？ | 两计数 | admin | admin | admin_only | 目录库存 |
| OPS-N-05 | P1 | 最近一次 catalog reload／reindex 结果？ | 结果摘要 | admin（**证据待核**） | admin | admin_only | **非统计题**（活态状态）；归 REQ-0228 探针 `status.publish`（G2）；pending 文件数见 N-10 |
| OPS-N-06 | P1 | 执行层 activation／verification 状态？ | 状态枚举 | admin | admin | admin_only |  |
| OPS-N-07 | P2 | 连续感知开关与落后连接？ | 清单 | admin | admin | admin_only |  |
| OPS-N-08 | P2 | Schema Manifest 缺失的连接／schema？ | 清单 | admin | admin | admin_only | 「缺失」≠「列已漂移」；漂移见 N-11 |
| OPS-N-09 | P2 | lucy-ops 连接是否仍受只读／防删保护？ | 保护布尔 | runbook | runbook | channel_other | 契约探测 |
| OPS-N-10 | P1 | 语义层资产（Manifest 文件数、overlay 文件数）与 Wiki 文档数各多少？pending 各多少？ | 分源计数；上传历史条数不得冒充现网库存 | admin | admin | admin_only | **活态读数**，归 REQ-0228 探针 `status.inventory`（G2）；Admin 派生计数；今日无 lucy-ops 投影；若需趋势才另作 R1 快照 |
| OPS-N-11 | P0 | 有多少／哪些表的 Schema Manifest 列相对 live DB 已漂移（增／删／类型／可空／PK）？ | 漂移表数＋表清单 | admin | admin | admin_only | **活态读数**，归 REQ-0228 探针 `status.connections`（G2，读缓存，不触发现算）；`table-structure-diff`；≠ S-03／N-08／overlay 口径；今日无 lucy-ops 投影 |

### M09 拒绝／错误／时延／故障归因

| ID | Pri | 问句 | 单位 | 现行通道 | 拟归通道 | 覆盖态 | 备注 |
|---|---|---|---|---|---|---|---|
| OPS-E-01 | P0 | 过去 7 个 UTC 日拒绝次数与 Top decision_reason？（W0 默认用量） | 计数＋排名 | lucy-ops | lucy-ops | covered |  |
| OPS-E-02 | P0 | 同上窗错误次数？稳定错误类下钻另述 | error 计数 | lucy-ops | lucy-ops | partial | 自由文本聚类不稳 |
| OPS-E-03 | P0 | 同上窗哪个 Agent 被拒绝最多？ | Agent 排名 | lucy-ops | lucy-ops | covered |  |
| OPS-E-04 | P1 | 工具级拒绝分布？ | reason 分布 | lucy-ops | lucy-ops | partial | 列已有；路由待核 |
| OPS-E-05 | P1 | 窗内调用耗时分位数（P50／P95／P99）？ | 分位数 | lucy-ops | lucy-ops | partial | duration_ms 已有；分位回答路径待核 |
| OPS-E-06 | P1 | 窗内最慢的 N 次 lucy_query？（仅允许字段） | 明细 | lucy-ops | lucy-ops | partial | 限定工具与字段 |
| OPS-E-07 | P1 | 入口／上游 503／504／upstream_unavailable 是否出现？频次？ | 计数 | health+logs | health+logs | channel_other | 非 lucy-ops gap |
| OPS-E-08 | P1 | 问数并发触顶／问题预算耗尽／续问／恢复结果？ | 分列计数 | proxy-diag | proxy-diag | channel_other | 原 P-02 合并；非 lucy-ops 投影首要 |
| OPS-E-09 | P0 | 最近异常从何时开始？影响哪些入口／连接／合法调用？可用哪个 request_id 定位？下一步？ | 时间线＋影响面＋定位键 | admin+logs | admin+logs | channel_other | P3 故障归因 |

### M10 配置变更／运维步骤

| ID | Pri | 问句 | 单位 | 现行通道 | 拟归通道 | 覆盖态 | 备注 |
|---|---|---|---|---|---|---|---|
| OPS-K-01 | P1 | 过去 N 天已提交配置变更总次数？ | committed 事件计数 | lucy-ops | lucy-ops | gap | 与生命周期共用已提交口径；非首切片 |
| OPS-K-02 | P1 | 按 change_type 的变更分布？ | type→count | lucy-ops | lucy-ops | gap |  |
| OPS-K-03 | P1 | 哪些对象被改得最多？ | target 排名 | lucy-ops | lucy-ops | gap |  |
| OPS-K-04 | P1 | 进行中／失败的运维步骤？ | ops-steps 清单 | admin | admin | admin_only | /admin/ops-steps |
| OPS-K-05 | P1 | 最近版本冲突／CAS 失败次数？ | 计数 | admin（**证据待核**） | admin | admin_only | 现行入口待核 |
| OPS-K-07 | P2 | 最高频变更 actor？ | actor 排名 | admin | admin | admin_only |  |
| OPS-K-08 | P2 | pending／未终态审计意图是否残留？ | 残留计数 | admin（**证据待核**） | admin | admin_only | 现行入口待核 |
| OPS-K-09 | P0 | 故障前最后一批已提交的配置／策略／目录变化是什么？何时生效？ | 变更摘要＋生效时点 | admin | admin | admin_only | P3 故障相关 |

### M11 容量／覆盖水位／资源

| ID | Pri | 问句 | 单位 | 现行通道 | 拟归通道 | 覆盖态 | 备注 |
|---|---|---|---|---|---|---|---|
| OPS-P-01 | P1 | 规模水位：Agent／可用 Token（链 A-01／T-01）＋ Role／启用表（Admin）？ | 分源四计数 | mixed | mixed | partial | 勿整题 admin_only |
| OPS-P-03 | P1 | 治理快照物化最近是否失败／耗时异常？（日志／health） | 失败／耗时 | health+logs | health+logs | channel_other | 非 lucy-ops gap |
| OPS-P-05 | P1 | 审计库字节与行数增长是否异常？ | 字节＋行／日 | admin | admin | admin_only | 原 H-06 并入 |
| OPS-P-07 | P0 | 审计与治理数据最新覆盖到何时？当前窗有无缺段？不可用是权限／覆盖／物化？ | 覆盖水位＋原因码 | admin+health（**分项来源待核**） | admin+health | channel_other | P3 数据可信；通道名≠已证实可答；R17 |
| OPS-P-08 | P1 | 磁盘／内存／审计库是否接近影响服务的水位？谁先触限？ | 资源水位 | health+runbook | health+runbook | channel_other |  |

### M12 交付／升级／备份／回滚

| ID | Pri | 问句 | 单位 | 现行通道 | 拟归通道 | 覆盖态 | 备注 |
|---|---|---|---|---|---|---|---|
| OPS-X-01 | P0 | 上次平滑升级是否成功？是否保留卷？ | 结果＋preserved | runbook | runbook | channel_other |  |
| OPS-X-03 | P0 | 最近哪个备份已验证可恢复？还原到何时点？恢复后如何复验合法 MCP 主路径？ | 备份＋时点＋复验 | runbook | runbook | channel_other | 扩写原 X-03；含原 X-07 |
| OPS-X-04 | P1 | 现场运行版本、镜像与交付物如何双向定位？ | 定位三元组 | runbook | runbook | channel_other |  |
| OPS-X-05 | P1 | 引导密钥是否成套？（不泄密） | 布尔 | runbook | runbook | channel_other |  |
| OPS-X-06 | P2 | 是否支持多副本／HA？现行边界是什么？ | 诚实边界（单实例） | runbook | runbook | channel_other | 可答边界 |
| OPS-X-08 | P0 | 可回滚到哪个已验证版本？前置备份与回滚后检查？ | 版本＋检查清单 | runbook | runbook | channel_other |  |

## 4. 覆盖态汇总（v1.1）

| 覆盖态 | 条数 |
|---|---|
| `covered` | 29 |
| `partial` | 16 |
| `gap` | 14 |
| `admin_only` | 20 |
| `channel_other` | 19 |
| `deferred` | 4 |
| **合计** | **102** |

## 5. 建议波次（提案；≠ 开发授权）

1. **首切片（仅 OPS-A-03）**：事件计数口径见正文；伞形已入账 **[REQ-0226](../backlog/entries/REQ-0226-platform-ops-askable-stats-upgrade.md)**（S2｜Spec v1.0 终稿已确权；暂不进入开发；≠ 开发授权）。
2. **切片 1b**：OPS-A-05～07 — **待入账**（可挂同一伞形 REQ）。
3. **切片 2**：OPS-T-02～05 — **待入账**（伞形或子 REQ）。
4. **切片 3**：OPS-K-01～03 — **待入账**。
5. **并行校准（非投影）**：OPS-H-09／E-09／K-09／P-07／X-03／X-08 — 文档／runbook 校准，**不一定**开投影 Spec。
6. **活态补充（已移交 REQ-0228 探针）**：N-10／N-11 不再排在统计线波次；统计线仍不挤占 A-03。
7. **持续回归**：Q1–Q6／W0；`partial` 路由核证后可升 `covered`。

## 6. 移出主表／附录（保留指针）

| 原题／主题 | 处置 |
|---|---|
| OPS-S-08「上线以来从未访问」 | Q5 旧问法改述样例，不独立可答 |
| OPS-C-09 自追问前后差 | 口径说明；视图已排除 |
| 旧 OPS-D-08「两人口差值对账」 | 改为口径区分题（见正文 D-08） |
| OPS-H-08／原 OPS-N-04 | 契约／架构说明附录 |
| OPS-P-04／OPS-X-02 | 验证／demo 附录（撤 P0） |
| OPS-A-04 | 合并进 A-03 窗参数 |
| OPS-H-07 | 并入 H-01 |
| OPS-T-08 | deferred（无凭证代次） |

## 7. 修订记录

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1-draft | 2026-12-09 | 初稿 100 问 |
| v0.2-draft | 2026-12-09 | 吸收 Codex R1（R01–R14）：口径锁定、通道分列、故障路径、首切片收窄、覆盖态重算 |
| v0.3-draft | 2026-12-09 | 吸收 Codex R2（R15–R20）：A-03 事件计数锁定、T-09／待核通道、C-11 单位、S-05 澄清、波次措辞 |
| v0.4-draft | 2026-12-09 | 吸收 Codex R3：A-03 覆盖／入口边界；D-01 禁止 168h 冒充 7 UTC 日；C-11 同分母集合 |
| **v1.0** | 2026-12-09 | **委托人授权定稿** 100 问；正文相对 v0.4 无改口径；后续对齐见 `lucy-20261209-platform-ops-sqlite-gap-upgrade.md` |
| **v1.1** | 2026-12-09 | 现场补充 N-10／N-11；曾扩写 N-05（含能力探查） |
| **v1.2** | 2026-12-09 | 委托人收口：**只做数据统计类问答**；N-05 撤回能力探查扩写；N-10／N-11 保留为统计题；能力／reindex 操作本流不管 |
| **v1.3** | 2026-12-09 | 整体 review 与分工：题目与计数不变（102）；N-05／N-10／N-11 备注改指 REQ-0228 探针；43 问归属唯一来源＝REQ-0228 Spec §1.2；E-07／E-08 改判 R1 待核 |
