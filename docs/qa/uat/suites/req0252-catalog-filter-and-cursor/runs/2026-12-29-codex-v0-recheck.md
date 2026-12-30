# REQ-0252 目录交接与规模复验

2026-12-29 · v0.45.1 · **S4.1 · BLOCKED** · [独立复核](../../../../../reviews/2026-12-29-req0252-v0-independent-review.md) · [首轮与首败](2026-12-29-codex-batch1-s4.md) · [用例](../cases.md)

V0 三项满足。此结论仅交接 SC-12。保留原 S5。未执行 0357。

## 可核对的基线

- [两版对照](2026-12-29-codex-v0-recheck.jsonl)每行给出最终候选请求及 prior 首测定位。v01 为 1e3ee1793，v02 为 ff60df1db。两版分别有 8 个独立 MCP 会话、86 条记录，其中 78 个有编号的请求逐笔对上审计，其余 8 条为通知。工具声明保留 inputSchema，工具调用保留解析后的结果，非原始 HTTP 包。sid 与游标只留摘要。服务端审计中的 snap 为授权摘要，ver 为策略代次，均不冒充目录内容哈希。目录 summary 只含标志，未在对应执行参数检出检索词或游标字段。
- [权限、快照和规模记录](2026-12-29-codex-v0-recheck-calls.jsonl)为指引变更前的补测。case 1、3 是本机 Docker SQLite lean 新建隔离栈，分别开启、关闭目录缓存。case 6 为 MySQL scale。镜像底座 project-lucy:formal099-9862407，KTX 0.16.0，挂载对应工作树 server 和指引。目录页使用真实 HTTP MCP，Node 24 与 Ajv 取实际声明，附加组用 Python。ms 为调用耗时，bytes 为 MCP 回包字节。客户端能读到的结果与服务审计分别记录，delivery_status 为 unknown 时不据此推断宿主展示。
- 复现用 [SC-12 夹具](../fixtures.md)。gate_agent 可见甲除 hidden_rates 外的测试来源及乙同名 a_rates。甲 main 下 a_rates 描述为“采购折扣。渠道采购结算台账，记录实际执行的折扣率，小数比例。”，z_terms 为“采购折扣。供应商合同调度，合同约定折扣率，小数比例。尾部专词”，b_stock 为“仓储盘点”。另有 p00～p50 共用“页界样本”。实际返回顺序按三元组逐项比较。

## SC-01～10、12

下表编号取 vr-v02 后三位，关缓存重复组对应加 43。主会话 snap d7656bc0dada，ver 53deda1e6610。每组独立 initialize 后先取 tools/list。客户端拒绝和协议直送负例分列。

| 证据 | 实测与边界 |
|---|---|
| 003～008 | 规范入口空参 58 项、43115 B，末项 truncated。scope=sources、connection_id=alpha、query=采购折扣、limit=1 得 a_rates → z_terms，1398 / 867 B，31.27 / 21.41 ms。末页无游标。原游标重放仍是第二项，limit=2 恰为同两项且结束 |
| 009～015 | 仓储盘点只得 b_stock，无此条目为空。all 查共同词依次甲 a_rates、乙 a_rates、甲 z_terms。跨字段 stock仓储、字面百分号、星号和隐藏专词均空 |
| 016～023 | 默认页 50 项再取 p50，与 limit=200 一页的 51 项完全一致。变页长、范围、词、连接均拒绝且不含旧末项，回首页成功 |
| 024～043 | 两种无界工具未声明，直送拒绝。单源定义和指定来源查询成功，暖请求成员不变。仅连接声明拒绝来源视图，直送同样拒绝。查 a 的两页为 alpha、beta，items 一致。legacy 空参同序，无目录权角色直查为 8 |
| SC-05 换位 | 关缓存交换首末两份完整描述，再恢复。ff2d7d08ae5a、f2d3a76f40b3、32db54d58f3c 的专词依次只得 z_terms、a_rates、z_terms。三次宽页均为 8192 UTF-16 码元且三态齐全。交换的是定义位置，未改排序算法 |
| SC-07 换代与过期 | 仅替换尾部专词，dd4c99e68882 旧页拒绝，835141abebe1 原词空，8f93257563f4 新词命中，重取两页并恢复定义。另组 e0dad028928c 签发后正常续页，等待 302.02 秒，833ddb275c51 拒绝，ac95e8ab96fd → 7d55db494939 恢复 |
| SC-08、09 双角色 | split_agent 甲可发现和读定义，乙只可查。以带版本的正式角色更新后回读有效授权，70a9da6819d8 → 1dbc9d85ea3e → 70a9da6819d8。仅加乙目录权，再撤回。规范名和旧名集合均为甲 → 甲乙 → 甲。乙定义始终拒绝，甲查询始终拒绝，乙查询始终返回 8。撤后 24c2beff7106 拒绝旧游标，d3321462eb93 仍可直查。开关缓存两组结果一致 |

## SC-11 万表功能臂

默认 check 缺容器。只读复制已有规模卷到隔离项目，复用授权和审计，复查只缺 MySQL 数据，单独补建 10001 表。指定容器再跑 npm run uat:scale-baseline:check:target-10k 通过。2 核 / 4 GiB，发现表 10001、宽角色 5000、审计 1015971。追踪 501099 为 WARN，Hive 两项 SKIPPED。首个 initialize 审计提示 instructions_basic:deadline，按实际 tools/list 验证，未用作完整指引证据。

预先读取 uat_role_wide_5k 的 uat_t3m_scale / uat_scale_mysql 清单。固定授权 t_00001～t_05000，检索 t_0，每页 200。两次均为 25 页、5000 项、去重 5000，逐项与预期同序，终页无游标。总 MCP 2325.11 / 2827.48 ms，最慢单页 189.20 / 277.97 ms。查 99 两次各 95 项，368.82 / 122.82 ms。查 t_05000 一项，t_05001、t_09999 为空。成员摘要按页内 sourceName 顺序用 LF 连接，无末尾换行，取 UTF-8 的 SHA-256。仅为两次功能观察。

**仍阻塞**。待补淘汰、多实例、降级、授权生效至首字节前的确定性屏障、取消、繁忙、预算耗尽和[专项 MIP](../../mcp-inquiry-performance/suite.md)认可跑次。专项真实 Agent 与 nightly 仍暂停。其余首轮未覆盖的组合继续保留。未将命中缓存作为仅凭耗时即可推断的事实。

隔离规模副本已移除临时身份。两套 lean 各禁用并回读 9 个测试身份。全部 Compose 项目已 down，保留具名卷。原规模卷未写入。
