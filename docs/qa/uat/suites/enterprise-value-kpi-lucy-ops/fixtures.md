# REQ-0310 v0.3 夹具与独立真值

本页为待执行设计。使用隔离 Docker Compose lean 项目，各组独立副本或恢复各自初始数据，显式项目名，单次任务 run --rm，结束 down 保留卷。仅合成数据。记录候选与改前 SHA、配置摘要、窗口、时区、授权差集、X-01 状态和脱敏事件清单。所有期望由本页种子独立计算，不从候选结果反推。

## F0 身份、时钟与基线

- Owner 仅执行管理操作。MCP 独立身份 R=ops_reader_uat，绑定标准 lucy_ops_reader；A、B、C 为 interactive，J 为 integration，后四者仅业务权限。配置键 users[].workloadClass。冻结所有配置身份（含禁用项）的实际总数 K 与各自角色、Token 数。记录 `GET /api/admin/agents` 分页全集，若过滤禁用项，以隔离配置原数为准。新建一个不重复的禁用 Agent 使 K→K+1。
- D 为执行日前一个完整 CST 日，W=[D 00:00,D+1 00:00)，W0 传行筛选，W2 用顶层 `{"field":"gov.start_iso","op":"eq","value":"<UTC ISO>"}` 和同形 gov.end_iso。日历窗另用 `{"field":"gov.calendar_days","op":"eq","value":7}`（或 30）。分组使用独立历史窗口或副本，实时正反查询保存在 W 外。事件缺省为 D 中午、唯一 id、默认业务、lucy_query、ok、usable、10ms、真实业务来源；交替加入等价 data_query_run。噪声各一条 GET 404、协议、评测探针、probe、未知类、纯运维自查，不能增加 Q。
- M7 对照先冻结同窗、同 trust、无 focus 的控制面图谱四原数及路径清单，至少一个拒绝和一个允许，授权分母非零。另以零分母单测核对 NULL。候选与基线同机同资源，普通连接同身份同参数预热 3 次、各测 20 次，保留原始值、中位数与最近秩 P95，区分 MCP 往返、代理重建、管理 API。单独测冷重建和 TTL 内重复读。

## F1 日活、问询与解决率（各行独立重置）

- 活跃：A 在 D 零点及当天再查一次，B 在 D 零点前 1ms 及 D−29 零点各一次，C 仅在 D−30 和 D+1 零点，J 在 D−1 和 D 各一次。D 的交互 DAU/MAU=1/2，粘性 0.5；集成 1/1，粘性 1。加入 F0 噪声，交互噪声用 C。
- 问询：同一 CST 周一（取执行日前一完整周的周一）及次日，创建有效上报 t1 仅 ops、t2 同 turn 业务与 ops 各一次、t3 无调用的历史 NULL、t4 空连接但物理表 main.ops_agents、t5 非 ops 连接同名物理表。t1 另有无来源上报，t2 有重复来源。t2/t5 为 interactive/integration，分别在周一/周二，t3 周一；t1/t4 排除。t2 用 reported_tool，其他用 reported。加入空白 turn 和无效上报来源。预期两日 2/1、周总数 3，月按实际日期归并。原文用合成哨兵，禁止透出。
- 解决率：A 的 u1 为 error→ok usable→denied，u2 为 ok empty，u3 为 ok partial，u4 为 denied，再加一条无 turn 的 ok usable。调用成功 4/7，解决 1/4，缺归因 1。另在窗外给 u2 加一次 usable，不改变上述值。

## F2 七个月与边界

以 Spec §4.3 的 B 为月界，M−7 至 M−1 每月 interactive 集合依次为 {A,B}、{B,C}、{C}、∅、{A}、{A,B}、{B}。每人一次，另给 M−6 的 B 一次重复。M−7 的 B 在月末最后 1ms，M−6 的 B 在月初零点。J 每月一次，当前月首若已到则另放 C。首月前再放 C 作越界对照。

六行 interactive（本月数/上月数/交集/率）依次为 2/2/1/0.5、1/2/1/0.5、0/1/0/0、1/0/0/NULL、2/1/1/1、1/2/1/0.5。J 六行均 1/1/1/1。固定历史月界另建相对该界的副本，避免依赖运行日期；月末当天 asOf 另用可控时钟单测。

## F3 表人口、访问和语义

同一业务连接同 schema 启用 a–h 八表。每表有可见主键。done 配齐表/全可见列人工描述、粒度、度量及主键，partial 的 e 仅有表描述，b 的 manifest 有主键、表与全可见列人工描述，仅缺粒度和度量，not_started 无描述、无粒度。按 computeCompletion 预验。只对 a,b,c,d,e,g 有当前授权。

| 表 | a | b | c | d | e | f | g | h |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 成熟度 | done | partial | done | not_started | partial | not_started | done | not_started |
| 成功访问次数 | 8 | 5 | 5 | 3 | 2 | 1 | 0 | 0 |

f 曾访问后撤权。一个 a 事件同时访问 d（包含在原数），另一个 a 事件有两条不同提取来源匹配同键。另加 g 被拒、h 非查数工具、停用表和纯运维调用。全量激活 6/8，已授权 5/6，done 3/8，defined 5/8；高频前二 a,b，done 1/2，defined 2/2。空访问副本保留人口，激活均 0，高频两率 NULL。只改 b 的 overlay 补齐 grain 和 measures 至 done 后全量 done 4/8，高频 done 2/2。

## F4 时延与升级

- W 内 interactive 成功时延 0 至 19 整数各一条，再加成功 −1、失败 900、拒绝 999；integration 仅失败 10。另放窗外成功及噪声。交互计数 23/21/20，P50=9、P95=18；集成 1/0/0，两分位 NULL。真实库 duration_ms NOT NULL，另在聚合单测用 [ok NULL, ok 0, denied 50] 得 3/2/1、0/0。
- 独立升级副本 U1 为旧表缺两列、原厂 12 源资产和 12 表旧角色；U2 为同版资产、仅授 ops_calls 的定制角色；U3 为手改 ops_calls.yaml 的定制资产；U4 为缺角色的新装。记录原始摘要、选择器、绑定和表结构，禁止保存 Token 明文。U3 与 U2 分开，避免就绪冲突掩盖 ACL 结论。
