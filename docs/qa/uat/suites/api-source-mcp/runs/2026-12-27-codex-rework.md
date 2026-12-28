# REQ-0207 · C6 返工、C7 目录修复与独立复核

[Spec](../../../../../specs/lucy-20261227-api-source-mcp-spec.md) · [Plan](../../../../../plans/lucy-20261227-api-source-mcp-plan.md) · [用例](../cases.md) · [C1–C5 首次集成](2026-12-27-codex-integration.md) · [测试入口](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/scripts/uat/api-source-mcp/README.md)

**S4.2，FAIL**。本次为 0.45 核心功能返工，未申请发布。保留首次集成、冻结冒烟失败与原宿主判定。表内数字只适用于所列模拟业务和运行环境。时刻均为 2026-12-27 UTC。

## 版本和边界

| 角色 | Git SHA | 本地镜像 ID |
|---|---|---|
| 固定主干 A | `eb00bfe3b262aa063791fc5d0e478f2e08c71203` | `sha256:cc9ae9f2005f602e6da3315c1a2ff664d75126552c03e1033e1168bad4c16e7b` |
| 重建 C5 | `4ae1484091553691f1517444022fc68aa295809b` | `sha256:6acf395cd416af42a72f0a9bc84e765d9aff08df207ae6a6c4878e5551e3a566` |
| 返工 C6 | `62a1d8f9d790ef6ec7464b8aada05368ab75b8ee` | `sha256:2534c83a53d2402d6396fe2b20cb9a126ba7676609036a0b868294200e16130e` |
| 目录修复 C7 | `0fdcf28f2e8d3eb55d3b7f4beb06016f98a51f03` | `sha256:64889fe90ee70bf29aeb51d9d6f6f3107bf9fd8205704196f70046e6dda77f45` |

起点 `ddb68d099`，并入 A 后采用 C6。C6 在发送成功前校验序列化后的三载体、核对信息结构、日序列状态和范围证明，补充通用的条件继承、声明关联和字段核对指引。C6 之后的目录提示修复另列。主干随后已有新提交，配对均锁定各自的运行 SHA。

原部署资源不可用，重建时重新签发专用合成身份。没有跨已消失卷的恢复结论。普通栈 `lucy0207`、拆分栈 `lucy0207split`、升级栈 `lucy0207recheck` 使用独立卷，真实 HTTPS、SQLite 和公开 MCP，业务压测限制 2 CPU、4 GiB。性能栈 `lucy0207-mip` 使用仓库合成 MySQL、KTX 和专属身份。未连接客户实例。没有引入业务同步、调度器或中间业务表。

## 功能与兼容验收

| UAT-API | 观测和范围 |
|---|---|
| 01–03 | [升级与控制面](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-recheck/README.md)覆盖普通和拆分导入、六类拒绝输入、正式凭据 401 与测试凭据 200 对照。试查失败 422、预览 409、业务和写入均零。地址变化旧证明 409，两端均未发业务，重证后恢复。保护和激活中断及五分钟过期沿用原记录，未重跑全部停点。 |
| 04 | [范围分页](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/c6-split-evidence/report.md)普通和拆分各 17/17。128 项共 1294212 字节，16 页无缺项，发现零出站，首末项成交。跨身份、跨会话和撤权后旧游标拒绝。 |
| 05–06 | [纯 MCP](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/ordinary/journey.jsonl)负向 8 次零出站，双域 28 次只发合法 8 次。两种查询按 V1、V2 返回新值。普通与拆分各加 10 个角色组合、A/B 同会话撤权和重授，两支独立。 |
| 07 | [三类损坏](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/ordinary/corrupt.jsonl)均返回 source_contract_changed，零业务行。逐一恢复后每次返回两行，无写入。不能映射的 6 次请求均未出站。 |
| 08 | [普通](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-recheck/c6-ordinary.jsonl)与[拆分](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-recheck/c6-split.jsonl)各 30 项形状和声明对照。各 6 项合法含恢复，22 项结构变化、2 项不完整均无行。可空与缺列、无数据与业务零值分判。 |
| 09、15 | [普通负载](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/ordinary/load-all-1798353441222.json)与[拆分负载](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/c6-split-evidence/load-all-1798353464782.json)各 30/30，保持原上限。普通单次与累计阈内分别 2886、7621 ms，混跑第九人 15 ms 被拒，取消后替补 41 ms。[普通审计](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/ordinary/audit-load-ordinary-1798353531231.json)与[拆分审计](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/c6-split-evidence/audit-load-split-1798353559576.json)各 53 条追踪号、71 次发送全部对齐。取消另核断开与补位。MIP 独立判定。 |
| 10 | [准入后](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/ordinary/pre.jsonl)、[两页间](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/ordinary/between.jsonl)、[写出前](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/ordinary/final.jsonl)各 10/10。字段、筛选、排序、窗口、撤支各测东／西。在已发 0、1、2 次处改变权限并回读，东区原请求没有继续发送或返回受保护结果，新请求拒绝。西区原请求和新请求均成功。撤身份、目标或密钥变更等历史结果见上轮。 |
| 11 | [Kimi CLI 2.11.0](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/ordinary/kimi.jsonl)四轮同一会话，依次 15405、7015、7556、6845 ms，业务请求 1、0、1、1。首问、拒月汇总、日序列恢复、更新重问均符合真值。[纯 MCP 预算](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/ordinary/budget.jsonl)60 次成交，第 61 次停，显式续查恢复。[Kimi 两轮](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/ordinary/kimi-budget.jsonl)复用已预填的后端会话和本地续查别名，18662 ms 停止且无发包，9636 ms 续查且仅一次发包。Kimi 默认模型未给具体指纹。 |
| 12 | [审计故障](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/ordinary/audit.jsonl)及[导出](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/ordinary/export-check.jsonl)与治理组交叉核对。普通三种非空导出未命中测试凭据或响应标记。拆分仅开放指定轻读，三路导出实测 503，未取得 CSV，不能记通过。普通扫描 937、拆分 989 个文件。原话开关、主动复述、WAL 和日志样本见[说明](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-recheck/README.md)。未覆盖外部采集器，历史崩溃留下的未知交付仍需人工核账，不重发。 |
| 13 | 前台 E1–E18 和三档宽度沿用[前台原件](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/browser/index.md)及[C5 联合复核](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/browser-c5-sc13/index.md)。本轮未改 WebUI，未在 C6 重录。 |
| 14 | [C5 返工首败和双会话复验](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/r1-retest/report.md)。修复冒烟客户端并发请求编号、通知格式、拒绝判据，增加合法参数正控。未改冻结清单。[C6 原件](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/ordinary/frozen-r1-1798353531291.json)两个独立会话各 19/19、冻结 7/7，临时绑定已撤回，预算恢复。 |
| 16 | [真实同卷升级](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-recheck/upgrade.jsonl)从 A 到 C5、C6 再切拆分。11 组原身份均见订单 6、订单拒绝、人员 3。无 API 状态允许旧版，存在新状态的卷预检旧目标退出 2、同候选退出 0，未强行启动不兼容目标。最终 21/21 确认、17/17 保护释放。 |

### 故障注入和复原

只在测试容器只读挂载临时源码副本，停点和篡改器没有写进产品。故障注入结果不能作为未修改镜像的性能证据。去除挂载后核对[原件与副本](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/ordinary/probes.jsonl)和[复原摘要](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/ordinary/restored.txt)。[复原首轮](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/ordinary/restored.jsonl)在 08 第四次调用收到非错误、无结果信封。随后同一无会话身份实测 [question_budget_exhausted](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/ordinary/recover.jsonl)，显式续查无出站，[九组复验通过](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/ordinary/recovered.jsonl)。首轮未保存该次信封全文。升级中出现过 ENOSPC，原样幂等重试通过，原因未定。登录 429 等待正常窗口后恢复。

## MIP 原配置

按 PR 高风险档运行。该档每个纯 MCP 场景 20 次，每个真实 Agent 场景 3 次，不要求 20／50 路独立并发、SOAK 或 LONG_FOLLOW。这些版本级测试本轮未执行。两侧使用相同 Compose 项目、端口、资源、种子、题目和预算，每次切换使用独立测试卷。真实宿主单独计时。批内 15 个独立 Claude Code 2.1.346 会话、共 33 轮，固定 DeepSeek-Flash。原始日志保留在受限区，入库只含样本编号、摘要、计时和核对统计。

### 纯 MCP

[A1 首轮](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/mip/control-first.json) 340 次正确，拒绝未知关联 P95 为 635.25 ms，超过 500 ms，事件循环峰值 4445.962 ms。首轮与其他工作相交，未能证明单一原因。重新建独立卷，其他本任务负载停止后运行 A2、B1。[正序配对](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/mip/control-pair.json)每侧 340 次正确、2240 条调用记录，稳定性均通过、相对结论均为 SEED_ONLY。B1 的 FOLLOW、FOLLOW_REGION 分别增加 408.22 ms（34.76%）和 692.07 ms（57.32%），均达到双阈值。两组 tools/call P95 分别从 347.77、366.20 增至 450.79、557.40 ms。现有记录不能把客户端耗时归到特定 SQL、权限或调度阶段。

复算器以主场景和六个合法对照的实际配对 ID 复算。初版遗漏 D16 对应关系，复算误报缺合法对照，补齐后与原判一致。混合题库外层 fixtureDigest 为 null，逐场景核对每行夹具摘要。11 组内存副本篡改均被拒绝，包括缺失和重复样本、破坏对照、统一预算、伪造通过和改 RTT。仅为复算器负控，未替代完整版本级 D12。未变更冻结预算、题目、判据或 LATEST。

### 真实 Agent

[主干](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/mip/agent6a.jsonl)和[C6](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/mip/agent6b.jsonl)原始状态均为 BLOCKED。通用单轮判定不足以证明跨轮查询。使用[独立查询和会话对账](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/scripts/uat/api-source-mcp/mip-agent-replay.md)，原种子独立计算 7 项聚合，与[主干实库](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/mip/mysql-snapshot.json)和[C6 实库](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/mip/mysql6b.json)相符。[主干初判](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/mip/agent6a-initial-replay.json)和[C6 初判](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/mip/agent6b-initial-replay.json)各 9/15 匹配。历史 [5b](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/mip/agent5b-replay.json) 为 10/15。下表来自[配对原件](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/mip/agent6-pair.json)。全尝试墙钟含失败，不能代替最终正确答案耗时、D8 或正式分位。

| 原场景 | 初判匹配 A / B | 工具次数 A / B | 查询错误次数 A / B | 旅程墙钟中位数 ms A / B |
|---|---|---|---|---|
| SIMPLE | 3 / 3 | 21 / 11 | 10 / 3 | 17045 / 11871 |
| FOLLOW | 2 / 3 | 31 / 27 | 14 / 14 | 31116 / 33743 |
| FOLLOW_REGION | 2 / 2 | 31 / 31 | 14 / 12 | 40903 / 43394 |
| FOLLOW_JOIN | 0 / 0 | 71 / 110 | 41 / 70 | 79078 / 128333 |
| JOIN | 2 / 1 | 34 / 33 | 16 / 18 | 31273 / 36653 |

单轮上限 120 秒，最长单轮分别 51.12、78.07 秒。三轮整段 128.33 秒不触发单轮超时。主干环比一位小数和完整月分组唯一目标行另有[等价旁证](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/mip/agent6a-supplement.json)。C6 的退货追问第 2 例三次退货查询均失败且答案错误，两个单轮关联样本虽有正确数值却无声明关联路径。[C6 初始旁证](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/mip/agent6b-supplement.json)后，[补充复核](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/mip/agent6b-supplement-v2.json)核实区域第 2 个样本的直接利润率投影，以及多轮关联第 3 个样本的退货和非退货分组。两侧各 2 项另有等价证明，各 4 项实质未通过。C6 为退货追问第 1、2 个样本和单轮关联第 2、3 个样本。不自动改判，不把主干同类问题认作候选已获豁免。

[主干](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/mip/discovery6a.json)、[部署角色](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/mip/role6b.json) 和 [C6 公开入口](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/mip/discovery6b.json)证实，题库 demo_readonly 在测试栈实际绑定 uat_compat_readonly_mysql。它只含目录、连接、查询、发起问题和续查五项。默认协议不列 data_schema_get，直调 tool_forbidden，目录不含所需指标、关联或负责人字段，却提示调用 lucy_read_source。主干与 C6 均有这一发现障碍。已知字段的纯 MCP 正控无法证明真实 Agent 具备发现字段的条件。尚不能量化该障碍对每次错误或总耗时的贡献。

### 反序验证

[逐场景表](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/mip/control-table.md)与[反序明细](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/mip/control-reverse.json)保留失败。B2 的覆盖配置首次生成了两个 volumes 键，Compose 拒绝解析，尚未启动。改为替换已有卷名后执行。B2 完成 159 个正确样本后，在 07:08:21.590–07:08:23.146 连续出现 181 个 transport_error，逐项为 crash，首个失败在 READONLY_OPS 的合法对照 tools/call，随后连 initialize 都无法获取 HTTP 回执。15 秒采样的哨兵给出 PASS，不能抵销完整流量记录。未复现失败瞬间服务器和本机网络状态，没有足够依据断言服务进程崩溃。A3 340/340、SEED_ONLY。B2 在中断前完整测得的 FOLLOW、FOLLOW_REGION P95 分别较 A3 低 15.3 和 553.0 ms。方向冲突，且 B2 全轮有故障，未作存量归因，未以反序撤销正序风险。

## C7 目录提示修复

`0fdcf28f2` 在 canonical 返回前按该身份、令牌和策略代次实际收到的工具清单处理目录示例。可见时显示当前工具名，已确认缺少定义工具时提示联系治理方核对指标和关联，缺少可靠观察时引导查看工具清单。复用同一缓存的 legacy 输出、鉴权、工具权限和业务参数不变。没有把未授权的字段或关联塞回目录。指标与维度的错误引导来自另一条反馈链路，未随本次目录修复改变。

[九组查询](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/c7/journey.jsonl)全部通过。[双会话 R1](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/c7/frozen-r1-1798355627974.json)各 19/19、冻结 7/7，独立对照 5632 ms、原始路径 5728 ms，绑定和预算已恢复。C7 独立树 7 组 110 项测试及类型检查通过，覆盖真实代理回环的工具清单、两种 profile、缓存、不同身份和旧策略。

[原角色回查](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/c7/discovery7b.json)仍拒绝直接调用定义工具，目录已不再出现旧名或未授权的新名，合法查询保持可用。[A3 与 C7 纯 MCP](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/c7/control-pair.json)各 340/340，哨兵通过。C7 单并发各组初始化 P50 的最大值 108.8 ms，事件循环峰值 626 ms，绝对检查通过，综合 SEED_ONLY。与 A3 比较有 10 个组的观测 P95 同时达到相对退化条件，包含两组关联、两个拒绝和六组合法对照。各个栈使用同一台开发机，没有独占整机资源。保留这一风险，未把资源波动解释成已确认的外因。

## 经确认的隔离身份修订

委托人单独批准按原有三表范围新增一个只读定义正向身份，保留原低权负控、原题和判据，另准边界实测通过后每侧追加 15 个合成样本。变更仅用于[独立 PR 夹具](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/scripts/uat/api-source-mcp/mip-schema-fixture.md)。原始低权限纯 MCP 跑完后增量部署，按同样顺序预热。新旧配对不合并，不修改客户角色、冻结清单或正式基线。

[首次写入](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/schema/fixture7b-first.json)在替换配置前失败。原文件由预置脚本复制，属主 501，容器服务进程 10001 无法切回原属主。按唯一临时文件名和测试身份清理这一副本，保留原件与私有凭据。修复后仅在隔离栈写入阶段以 Compose exec 保留 uid、gid 和模式，随后原子替换和重启。失败清场和重试、边界拒绝和复核包括在 [50 项自动化测试](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/schema/identity.tap)中。

[C7 身份](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/schema/fixture7b.json)及[边界回执](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/schema/boundary7b.json)在 07:21:57 通过。legacy 增加 1 个工具至 6 个，canonical 增加 1 个至 5 个。低权三表读定义均为 tool_forbidden。正向三表列数分别为 31、12、11，订单 4 个指标、订单到退货和负责人两条声明边均可读。范围外和运维连接均拒绝，两个身份合法查询恢复。新增夹具指纹为 `sha256:ed9c95a66361dca011cbf6bfc5d6dbfac3b039c94271877596309e6532dd37d1`。

[主干身份](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/schema/fixture7a.json)和[主干边界](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/schema/boundary7a.json)在 07:35:17 通过同样的权限核验。主干两种身份看到的目录均有旧工具名提示，记录两个告警。两边均在实测前通过只读定义、负控与合法恢复，指纹一致。七个 [A](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/schema/mysql7a.json)、[C7](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/schema/mysql7b.json) MySQL 核对项均与合成种子一致。

### 新身份下的真实宿主

执行次序为 C7 后 A。Claude Code 2.1.346 固定 DeepSeek-Flash，各 15 个独立会话、33 轮。保留 [A 原件](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/schema/agent7a.jsonl)、[C7 原件](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/schema/agent7b.jsonl)及两边原判 BLOCKED。独立回放 [A](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/schema/agent7a-initial-replay.json)、[C7](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/schema/agent7b-initial-replay.json) 各为 FAIL，初判分别仅 1、0 个样本完整匹配。新身份能看到 active_rows，实际查询多用条件聚合，原独立回放只识别直接 SUM。保留各版结果，未修改判题器或样本。

[复核方法](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/scripts/uat/api-source-mcp/mip-agent-active-segment.md)在种子内存副本上执行固定查询，独立核对声明关联、条件聚合、去重计数、组集合和答案。第一版对 [A](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/schema/agent7a-active.json) 仅支持 11 例，对 [C7](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/schema/agent7b-active.json) 支持 14 例。对只返回四个退货组的三次追问，追加核对退货域、两条声明边、锚点或筛选条件及附加去重明细计数。[A 二次核验](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/schema/agent7a-active-v2.json)和 [C7 二次核验](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/schema/agent7b-active-v2.json)各支持 **14/15**。仍各有一例 QB-JOIN-01 没有有效答案。A 第 3 例查询 11 次，执行失败 8 次，治理拒绝 3 次。C7 第 1 例查询 3 次，均执行失败。这两例不能由 SQL 等价性解释。

| 同一批宿主记录 | A | C7 |
|---|---:|---:|
| MCP 总调用 | 132 | 131 |
| 查询错误 / 查询调用 | 34 / 85 | 39 / 83 |
| 最长单轮（秒） | 43.47 | 46.88 |
| 简单查询全旅程中位数（秒） | 9.96 | 9.95 |
| 普通追问 | 22.27 | 23.37 |
| 地区追问 | 24.09 | 23.90 |
| 关联追问 | 48.23 | 60.85 |
| 单轮关联 | 24.78 | 25.22 |

[配对明细](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/schema/agent7-pair.json)每组仅 3 个样本，旅程包含错误尝试。均未触发 120 秒单轮上限。关联追问中位数增加 12.61 秒，需排查。缺少已接受基线、完整环境指纹及全样本最终正确答案时间，相对门禁 BLOCKED。没有将新旧夹具拼接计算提升或据此判定通过。

### 单轮关联最小对照

[诊断脚本](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/scripts/uat/api-source-mcp/mip-join-diagnostic.mjs)为每组建立独立 canonical 会话，固定原三表范围。仅本机 MCP，未再请求模型。[A](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/schema/join7a.json)和 [C7](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/schema/join7b.json)各 8 组。C7 再次建栈后的[身份](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/schema/fixture8b.json)与[权限边界](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/schema/boundary8b.json)已复核。

- 复用 C7 未答出题目的参数形状，分段为 `active_rows` 时，两边原样或仅限定指标来源均失败。公开原因均归入 unknown，不能推断底层具体异常。
- 只把分段改为 `superstore_orders.active_rows` 即可执行。再限定指标、限定排序、去掉排序、去掉人员表过滤的四组也都能执行。两边冻结模板均得到正确结果。
- `correct` 按无分段模板的直接 SUM 校验，不能确认五种带分段的条件聚合。C7 用 `--active` 加验，五组 `activeCorrect` 均为真，覆盖关联键、负责人、销售额、去重订单数和请求的排序。A 未追加这一项。此差异可解释一种参数失败，不能证明两边所有重试均同因。未让代理自动猜测分段归属。

### C7 纯 MCP 复验

[四次实测](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/c7/control-table.md)按 A3、C7 首轮、A4、C7 确认顺序，各 340/340，哨兵通过，综合均为 SEED_ONLY。[冻结客户端](../../../../../../scripts/e2e/lib/mcp-inquiry-performance-client.mjs#L39)固定 legacy，使用原始低权夹具，在增设正向身份之前完成。不能由此证明 canonical 目录的性能或将波动归因于新目录提示。

[首轮](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/c7/control-pair.json) 10/17 组 P95 同时增加超过 20% 和 50 ms。[确认轮](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/c7/control-confirm.json) 3/17，重复出现的两组是单轮关联（首轮 +351.8 ms，确认 +194.3 ms）和运维身份拒绝场景的合法业务对照（+1107.0、+124.4 ms）。确认轮另一项为跨连接拒绝（+58.7 ms）。[相邻反序](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/c7/control-reverse.json) 5/17，复用了 C7 首轮与 A4。每组 n=20，变化幅度不稳定，仍有重复出现的退化风险。

## 结论与交接

本批返工记录从约 06:00 至 07:50，含独立跑次和历史证据引用。C6 交付校验的先行测试初次因模块尚不存在而不能加载，补齐实现后 18 个文件 246 项通过。扩大到 23 个文件时 304/305，初始化指引一项达到 5 秒超时，单文件重试 36/36。C7 最终定向回归 24 个文件 315/315，WebUI 类型检查通过。[Node 417/417](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/c7/controls.tap)覆盖 PR 判据、冒烟探针、夹具、负控与关联复核。将入库副本重新计算，两边初判、二次核验和配对 JSON 均逐字节相同。[证据摘要](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework/SHA256SUMS)只覆盖本目录。四个专用 Compose 项目均已 down，保留测试卷，未向客户角色授予新权限。

**维持 S4.2，UAT FAIL**。冻结 R1 已复验。其余阻断按下列顺序处理。

1. 问数代理与 QA 需验证跨表分段的来源提示及失败恢复。保留未限定分段的错误和显式限定的正确对照，不能静默推断多表归属。需真实宿主全样本有证据并正确。两批配对额度均已用完，未追加模型请求。
2. 性能组需在固定资源、可对账的运行环境分离单轮关联、拒绝后的合法查询与重试成本，核对最大值附近的请求及事件循环。前述 [UAT-MIP](../../mcp-inquiry-performance/suite.md) 联动是 PR 档诊断，未更新正式基线或授予豁免。
3. 集成与治理组需把剩余 UAT 绑定最终候选。Kimi 六轮仅适用于 C6，旧前台、五分钟过期、崩溃重启等记录未在 C7 全量复验。拆分测试面无 CSV 内容证据，按支持的审计路径核验，不能为测试绕过路由拒绝。外部日志和历史未决交付仍须核账。
4. A 固定后本地 origin/main 前进至 `3da0b0fcc`，没有混入该变化。后续候选合入新主干时重新评估受影响项。此报告未作合入、发布或上线结论。
