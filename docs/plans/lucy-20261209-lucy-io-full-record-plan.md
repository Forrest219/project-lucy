# Lucy 输入输出完整留痕 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | Lucy 输入输出完整留痕 Plan |
| 文档类型 | Plan |
| 版本 | v1.1 |
| 撰写日期 | 2026-12-09 |
| 撰写人 | Claude（Grok Build Agent） |
| 委托人 | xingchen |
| 基于材料 | [Spec](../specs/lucy-20261209-lucy-io-full-record-spec.md) v1.2；[Codex 对抗评审记录](../reviews/2026-12-09-inquiry-trace-suite-codex-review.md) |
| 适用范围 | 配对 Spec（REQ-0219）的实施与取证计划 |
| 输出位置 | `docs/plans/lucy-20261209-lucy-io-full-record-plan.md` |
| 稳定 ID | REQ-0219 |
| 状态 | S5｜功能合同已收口（0.41 功能范围，2026-12-10）。测试台缩小范围跑次 [narrow-2](../qa/uat/suites/lucy-io-full-record/runs/2026-12-10-ior-narrow-2/2026-12-10-ior-suite-narrow.md) **PASS WITH FINDINGS**。SC-02／03／05／06／07／09／12 定版 v0.45.0 实现。≠ 可上线 |
| 授权边界 | 当前只授权起草文档。未获终稿确权（S2）与开发授权（S3）前禁止改运行代码；`0.40` 核心五道闸锁仓前不启动 `0.45` 运行代码；不改导航 IA；不修改 KTX 上游源码。步骤 0 只在独立 compose 项目与卷上实测，不触碰本机 demo 的数据卷，不改仓库运行代码 |
| 验收 | 0.41 出口：SC-01、SC-04、SC-08、SC-10、SC-11。[UAT-SUITE-LUCY-IO-FULL-RECORD](../qa/uat/suites/lucy-io-full-record/suite.md) 缩小范围跑次。SC-02／03／05／06／07／09／12 定版 v0.45.0 |

## 目标

按 Spec D1–D14，让 Lucy 每个入口事件都有一条可对账、按「不留数」字段边界记录的输入输出投影，并以问询为单位按 365 天一致保留与清理。

## 开工前置

1. Spec v1.2 终稿已确权；开发授权已获得（S3，委托人 2026-12-09）；§8 O1–O5 已闭合。
2. 委托人对 `0.45` 范围的取舍已纳入本条；开发授权（S2→S3）另行明示；版本列车容量水位只作提醒。
3. 步骤 0 结论已写入 Spec（SC-03 数据库执行失败一例的期望值、D8 中 KTX 编译回显的固定位置、§2.3 各状态的实际出现条件与原因码、D11 各出口与两代证据包的实际成员、D12 义务表现有上限、现有日志中的结果体输出）。
4. 与 REQ-0218 约定共用列、调用流水投影写入点（接入类别）与清理归属；与 REQ-0136 确认本条不改写入时机。
5. 记录改前基线：「性能对比口径」中的改前测程；固定数据与时间下两种 CSV 导出的文件体哈希。
6. 需测试基建授权的项（与运行代码授权分开申请）：模拟上游服务、投影写入与响应写入故障点、终态写入故障点、写入延迟故障点、「响应已交给传输层、投影未写」与「响应前」两个进程停点、「投影先写／终态先写」顺序钩子、投影调度暂停开关、上游响应观测（隔离栈独立记录 KTX 响应体，作 SQL 哈希 oracle）、HiveServer2 断连夹具、清理与对账的手动触发、隔离库语句日志与 Hive 桥日志采集、规模种子按表回填时间列、产品专项工具测程 runner。阶段 0 的隔离实测只读现有行为，不需要这些改动。

## 实施步骤

| 步骤 | 范围 | 预计改动文件 | 验证 |
|---|---|---|---|
| 0 | 隔离实测：① 物理表已删的语义源调用 `lucy_query`，看 KTX 失败响应是否带 SQL；② 按工具与所捆绑 KTX 版本各自确定编译回显 SQL 的固定位置（排除结果行与名为 `sql` 的数据列）；③ 查明样本送达状态全为 `unknown` 的原因；④ 列出各审计表现有行数／字节上限，并核对 §2.4 逐表矩阵是否覆盖审计库全部表；⑤ 盘点现有日志是否输出结果体或外部错误文本；⑥ 盘点 API、CSV、两代证据包与阶段记录读出的字段成员 | 结论写入 Spec 与 `inbox/` 探查记录 | 结论在隔离栈上可复现 |
| 1 | 代码审计：列出全部早退分支与 §2.2 每条路径的观察点（含内部路由走 Hive）；列出提交门之前直接写响应的分支（准入拒绝、请求体超限与读取中断、`ledger.admit` 失败的 POST 与 SSE 两处等），在写响应处带操作 ID；新增进程内存活集合；投影以操作 ID 幂等写入，入口类别（`tools/call`、协议、通知、流、准入拒绝），SSE 帧不成行 | `webui/server/proxy/mcp-proxy.ts`、`webui/server/proxy/admission.ts`、`webui/server/proxy/audit.ts` | 早退分支与入口类别逐条单测；直接写出分支带操作 ID；存活集合加入与移出；幂等单测 |
| 2 | 执行参数与在传输边界记录的各次尝试（D6、D7：KTX 请求结束、发出 `ExecuteStatement`；发送前失败）：Hive 子进程新增目标语句 `ExecuteStatement` 应答上报（拿到句柄即上报；Thrift 服务端状态错误、网络与超时分开；默认库 `USE` 不上报）；规范 JSON、凭据掩码、合法截断包装、SQL 独立编码、`upstream_not_called` | `webui/server/proxy/mcp-proxy.ts`、`webui/server/proxy/audit.ts`、`webui/server/proxy/audit-privacy.ts` | 单测：30 维度、超限包装可解析、哈希独立复算、超限早退仍有尝试记录 |
| 3 | SQL 三字段（§2.2：`sql_text` 只取步骤 0 确定的固定位置，`sql_sent` 只认数据库侧证据）与输出摘要白名单（§2.1：外部错误文本替换、`next_step` 区分 Lucy 生成与上游自带、可核对块逐字段重建；新行 `generated_sql`、`error_detail` 同一规则） | `webui/server/proxy/mcp-proxy.ts`、`webui/server/audit/query-artifact-capture.ts`、`webui/server/proxy/audit.ts`、`webui/server/hive/hs2-worker-child.ts`（上报点） | 路径矩阵单测；哨兵单测（含上游错误、驱动错误、二次问询） |
| 4 | 当前健康 15 分钟窗口；对账以账本 HTTP 入口为全集、按操作 ID 读安全投影，在途读存活集合，三条件结算、未结算窗口记原因与最早在途时间、只存汇总与缺口键、迟到重算、保留截止逐入口判断、手动补记；交付终态按 §2.3 顺序读取；测试专用故障点 | `webui/server/proxy/audit-write-health.ts`、`webui/server/security/projector.ts`（只读）、`webui/server/proxy/audit.ts`、`webui/server/admin/audit.ts` | 故障注入单测；对账各类单测；终态先后顺序单测 |
| 5 | 按 §2.4 逐表矩阵以问询为单位清理（`inquiry_serial_meta` 不删、`security.sqlite` 不在范围）、悬挂引用、会话访问保留、可续迁移；选表旅程文件按最后更新时间清理；`trace_events` 淘汰区间与条数写维护日志；规模夹具清理脚本对齐 | `webui/server/proxy/audit.ts`、`webui/server/admin/audit-inquiry-serial.ts`、`webui/server/proxy/source-ambiguity-journey.ts`、`webui/server/trace/evidence.ts`、`scripts/uat/seed-scale-audit-rows.mjs` | 364／365／366 天混合父子、断点续跑、会话访问保留单测；逐表到期与序号不复用单测 |
| 6 | 导出不变的回归：新增字段不进 CSV | `webui/server/admin/audit.ts`（如需） | 导出等价守卫保持绿；冻结旧行在固定导出时间下文件体哈希不变 |
| 7 | 规模种子扩展：365 天义务表数据（按表回填时间列）、宽表来源、长入参 | `scripts/uat/seed-scale-audit-rows.mjs` | 种子可重复、可清理 |
| 8 | 隔离本机 Docker 执行测试台；跑 `UAT-MIP` `optimization-ab` 候选测程 | 测试台 `runs/` | SC-01–SC-12 |

## 性能对比口径

- 测程：在 `UAT-MIP` `optimization-ab` 跑次旁登记产品专项工具测程（确定性 MCP 客户端，不计入 MIP 的 Agent 分母），写清 runner、身份、并发 1、成功判据与原始时间戳；同机、同夹具、同规模档，单变量为镜像。
- 样本：`lucy_query` 每侧 ≥ 100 次成功调用；另在投影写入积压期间采集 ≥ 30 次，只判成交，不判 p95。
- 判定：候选 p95 ≤ 改前 p95 × 1.05 为通过；超出为 FAIL；改前测程缺失或指纹不可比为 BLOCKED。

## 浏览器验证

不适用：本条只改 MCP Proxy 的记录、对账与清理，不改变用户可见 WebUI 表面（文件名与内容不变，Spec 已登记交互合同豁免）；页面展示归 REQ-0220。

## 验收

以 Spec SC-01–SC-12 为准，在隔离本机 Docker 上用纯 MCP 脚本、故障点与独立 oracle（客户端发送与接收清单、隔离库语句日志、Hive 桥日志、脚本复算哈希）执行。单测通过不代替 UAT PASS；MCP 面 PASS 须在跑次中链接 `UAT-MIP` 文档与两侧原始样本。

## 完成定义

- D1–D14 全部落地，单测、导出等价守卫与静态门禁全绿。
- 测试台必做用例全部 PASS，`optimization-ab` 对比通过。
- 有收口记录后方可推进 S5；本条收口不表示可上线。

## 风险

| 风险 | 缓解措施 |
|---|---|
| 记录变大拖慢写入或审计库膨胀 | 记录类每天 MB 级；入参与 SQL 设单份上限；投影仍异步；O2 复核 `trace_events` 上限 |
| 错误文本或 SQL 中出现业务敏感值 | 外部错误文本替换为长度与哈希；输入中的取值原样保留（O5 已裁决）；查看权限沿用访问日志现有读权限（O1 已裁决） |
| KTX 失败时不返回 SQL | 步骤 0 实测；如实记缺失原因，不由 Lucy 补造 |
| 对账与迁移在大库上耗时或争锁 | 只读或小批次、限时、可续；SC-09 记录最长单批锁等待并并行问数 |
| 进程崩溃导致投影丢失 | 对账检出并补记账本已知字段；不承诺补回完整内容 |
| 与 REQ-0218 同改 `audit.ts` 与 `mcp-proxy.ts` | 开工前置第 4 条先约定；同批实施时串行合入 |
