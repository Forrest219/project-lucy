# REQ-0207 · C8–C9 跨表分段与问数回归

[Spec](../../../../../specs/lucy-20261227-api-source-mcp-spec.md) · [Plan](../../../../../plans/lucy-20261227-api-source-mcp-plan.md) · [套件](../suite.md) · [首轮](2026-12-27-codex-integration.md) · [C6–C7](2026-12-27-codex-rework.md)

**S4.2 · UAT FAIL**。C9 的 15 个真实宿主会话最终答案均有独立旁证。审计仍有 13 次查询拒绝、14 次查询错误，详见[逐次核账](#真实宿主最终答案与逐次失败)。

本次继续验证 0.45 上游只读 API 直连和既有数据库问数并存。时刻采用 2026-12-27 UTC。用独立工作树和隔离合成实例。仅用于功能验收，未申请出包或客户发布。

## 基线与修复

| 角色 | 运行提交 | 本机镜像 ID |
|---|---|---|
| A8，开始时的 origin/main | `3da0b0fcc69c52afbb03e3a228ca68fefe77d051` | `sha256:0777f8223e77d628ad1fbbb503d1fbc795deb05f7fb3ebeb2f7135843c9d4538` |
| C8，合入 A8 后修复 | `9be3846e0e97fe4fc5e24a26a13b4b75a7cf07f8` | `sha256:16c6e35470d7b00f9be84241b9b4009156b1beea6aea8d56854ed4efee579654` |
| C9，补齐前置错误指引 | `4fd02befa1fc6204fbef10249528ca705ace93c4` | `sha256:d86eec8073752f77fc1db8a6c044fe3f06ddf90d0e67d18678d97ae2f12749d6` |

原上轮基线 eb00bfe3b 至 A8 共 22 个提交。合入时保留两个项目各自的 Plan 索引。修复只影响默认 canonical 数据库查询。具备查定义能力时，初始化提示先查来源和声明关联，工具参数说明要求完整分段名。经过鉴权、歧义检查及原有单源补全后，仍无法确定归属的裸分段在默认护栏下返回 invalid_arguments、unqualified_segment 和 fix_input，明确未执行且不应按原样重试。不回显参数，不猜测归属，不移除筛选。关闭护栏、legacy、API 查询和 KTX 保持原流程。

[参数形状复核](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/scripts/uat/api-source-mcp/mip-segment-path.mjs)只按已绑定会话统计 query 调用与错误，每轮另记裸分段失败后是否有带来源的成功查询。成功返回与查询及最终答案正确性分别检查。首次真实回环发现拒绝原因在标准化时丢失具体后缀，已修复并补测可见反馈、参数不回显与权限优先。保留 C7 失败样本。未改题、角色范围、冻结判据或预算。

## MIP 设计

保留 `mip linked` 高风险 PR 档，使用独立项目 lucy0207-mip、同机同配额、独立测试卷。先跑原低权 legacy 纯 MCP 17 组各 20 次，再按[正向夹具](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/scripts/uat/api-source-mcp/mip-schema-fixture.md)只向新增合成身份授予原三表定义读取。低权读定义拒绝、越界拒绝和两个身份的合法查询恢复均为真实宿主采样前置条件。所有模型调用限定在本轮单独授权的合成样本数内，未使用客户身份。真实问数采用固定的 Claude Code 服务及 DeepSeek-Flash，每侧 5 个场景各 3 个会话和原 33 轮。版本级并发、长链、持续运行、正式基线及发布判定另计。

### 计时怎样对账

[逐阶段分析](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/scripts/uat/api-source-mcp/mip-stage-tail.md)保留同一秩样本各自的查询 RTT、其他请求与旅程间隙。对同一组按 20 次中第 19 名的实际组成比较。拒绝使用服务拒绝响应指标，合法对照另算。旧组只有客户端时间，不能反推出服务阶段。保留 C7 [首轮](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/0207-c7-first.json)、[确认](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/0207-c7-confirm.json)、[反序](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/0207-c7-reverse.json)复算。确认轮单轮关联的 194.289 ms 增量由查询 +267.344 ms 与非查询 −73.055 ms 组成。合法业务对照的 124.351 ms 增量由查询 +61.297 ms 与非查询 +63.054 ms 组成。

1. 原始测程的 [requestId](../../../../../../scripts/e2e/lib/mcp-compatibility-client.mjs#L251) 在收到响应后本地生成，无法当成上行的 RPC 编号。新跑次在普通业务流量介入前，用[只读脚本](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/scripts/uat/api-source-mcp/mip-server-timing.cjs)提取该隔离栈的阶段耗时。按线上 RPC 序号摘要、次序和请求时间窗双向核对，不收录原始参数、用户、SQL 或响应。根计时可以包含写出后的收尾，不能将 RTT 减去审计根时长解释为网络耗时。
2. [转发逻辑](../../../../../../webui/server/proxy/mcp-proxy.ts#L1023)在收到响应头后继续读响应体。upstream_call 仅计至响应头。[完整往返计时](../../../../../../webui/server/proxy/timeout-diagnostics.ts#L1729)计到读完正文。总时长和入口耗时的计时起点不同，不直接相减。使用同一 trace 下的阶段偏移刻画派发前及回包阶段。
3. 通过 Compose 输出管道[只提取](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/scripts/uat/api-source-mcp/mip-ktx-times.mjs)成功 sl_query 的 tool.end 时间和时长。严格匹配每次派发到开始序列化的窗口，无法匹配则保留缺证。KTX 处理时长包含编译、执行等内部工作，无法单独识别 MySQL 扫描、排队、传输或调度。原始全量日志未写入仓库。


### 真实宿主与分段恢复

主干和 C8 使用同一夹具指纹 `sha256:ed9c95a66361dca011cbf6bfc5d6dbfac3b039c94271877596309e6532dd37d1`。分别通过[主干边界](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/boundary9a.json)、[候选边界](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/boundary9b.json)，实库七项聚合核验一致。主干仍有两个目录旧名告警，C8 无。主干[参数对照](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/join9a.json)的裸分段和仅补全指标均失败，未获明确纠正原因。[C8 对照](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/join9b.json)两者均明确返回 invalid_arguments，裸分段提示如何修复，原会话仅改分段限定名后结果及排序与独立真值一致。五种带分段组合均通过 activeCorrect，冻结模板两边均正确。

| 宿主样本 | A8 | C8 |
|---|---:|---:|
| 会话 / 轮次 | 15 / 33 | 15 / 33 |
| MCP 调用数 | 132 | 116 |
| 查询报错 / 查询次数 | 35 / 83 | 21 / 65 |
| 其他工具报错 | 0 | 6 |
| 裸分段报错 / 调用 | 22 / 24 | 14 / 14 |
| 同轮裸分段被拒后，后续带来源查询成功的轮次 | 14 | 14 |
| 最长单轮（秒） | 42.38 | 38.57 |
| 单轮关联旅程中位数（秒） | 23.26 | 15.82 |
| 关联追问旅程中位数（秒） | 44.99 | 69.52 |

[配对明细](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/agent-pair.json)含失败尝试。单轮关联中位数下降不能解释为性能改善。C8 有一例未能查询。原始宿主 [A8](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/agent8a.jsonl)、[C8](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/agent8b.jsonl)均为 BLOCKED，独立初判均为 FAIL。真实会话原文只在本机读取。两侧初判、活动行条件聚合及等价证明均核对会话和原始摘要，未重写原判。每个场景仅 3 例，未取得正式相对基线或完整的最终正确答复耗时。

- [A8 活动行核对](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/agent8a-active-segment.json)后剩 3 项。[追加核验](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/agent8a-equivalence.json)核实两个有序双月结果的销售额、去重订单数及一个完整区域与负责人对照表，逐行与原有业务判据及声明查询匹配。旁证合计支持 15/15。
- [C8 活动行核对](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/agent8b-active-segment.json)后旁证支持 12/15。普通追问第 3 例首轮一次按月返回全年，包含正确的两个月数据。后两轮没有再查，未补足逐轮查询证据。单轮关联第 2 例在 08:56:46–52 有六次连接错误，七次调用只有目录和定义，没有发起业务查询。另一个独立栈同窗出现约 20 秒超时和连续失败，两个服务容器均未重启，不能据此确定断连根因。
- 单轮关联第 3 例虽算对数值，两次成功查询各自只使用单表，缺少题目要求的声明关联。两次输入拒绝先于 C8 分段检查，涉及未限定字段与无来源 COUNT。后一条建议使用旧名，未提示跨表时保留单次声明查询。这一新发现进入 C9。两次单表查询不计作关联通过。

### C8 直接接入与恢复

[普通首轮](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/ordinary/journey.jsonl)有三个断言未通过。原卷无会话测试身份有连续预算使用历史。随后独立请求收到[预算停止并续查](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/ordinary/budget-diagnostic.jsonl)，两步零发。首轮未保存完整信封，不能逐次追认原因。[全量复查](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/ordinary/journey-retry.jsonl)九组通过，双域 28 次请求中仅 8 次合法业务出站。兼容初次在默认握手后超时，[原件](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/ordinary/compatibility-1798361776265.json)保留。[原样重跑](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/ordinary/compatibility-1798361872996.json)覆盖两种协议和旁路拒绝。普通身份不能证明冻结工具集合，独立[冻结 R1](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/ordinary/frozen-r1-1798361693286.json)两个会话各 19/19、冻结 7/7，临时绑定和预算已恢复。

- [Kimi CLI 2.11.0](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/ordinary/kimi-journey.jsonl)首问、拒月汇总、修正、更新四轮 15445、9122、12025、8339 ms，业务出站 1、0、1、1。默认模型未提供指纹。纯 MCP [预算](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/ordinary/budget.jsonl)60 次成功，停止与显式续查零发后恢复。[Kimi 预算](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/ordinary/kimi-budget.jsonl)预填 60 次，停止 18729 ms 零发，续查 8053 ms 仅发 1 次。
- [普通负载](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/ordinary/load-all-1798361892465.json)30/30。[审计对照](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/ordinary/audit-load-ordinary-1798361975922.json)53 个追踪号、71 次发送全部对齐。
- [普通与拆分恢复](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-c8-recovery/README.md)涵盖真实五分钟失效、试查与发布中断、撤权、重启、原话留痕、关闭后不复活。最终 36/36 运行确认，18/18 保护释放。拆分导出路由仍为 503。同卷保持权限一致切普通后，三个 CSV 分别按追踪号、问询关联键与调用 ID 匹配拆分时的查询，敏感标记零命中。两条被中断的交付仍保留未决状态，不做业务重放。

### C8 首轮性能异常

[A8 与 C8](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/control.json)均 340/340 正确，绝对判定器仅报 SEED_ONLY。A8 稳定性通过，事件循环峰值 128.844 ms。**C8 伴随哨兵 FAIL**，峰值 1710.227 ms，超过 1000 ms。22 个采样点中 16 个超过阈值。[采集逻辑](../../../../../../webui/server/runtime/event-loop-delay.ts)保留当前及上一窗口的较大值，不能当成 16 次独立停顿。11/17 组 P95 同时增加超过 20% 和 50 ms。保留整轮失败，不以业务样本正确覆盖。

[严格关联](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/0207-c8-strict.json)未通过。[部分关联诊断](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/0207-c8-partial.json)未放宽 100 ms 界。A8 全部 460 条查询对账。C8 客户端和服务端可关联 452/460，超界的 7 次转发和 1 次拒绝不参与跨端归因。两边的服务端到 KTX 均独立匹配 360/360，C8 客户端到 KTX 全链路可对齐 353 次。以下两项第 19 名均有全链路证据。

| P95 所在样本，C8 减 A8，毫秒 | 整体差 | 非查询差 | 查询 RTT 差 | 其中 KTX 处理差 |
|---|---:|---:|---:|---:|
| 单轮关联 | +355.304 | +96.401 | +258.903 | +223.533 |
| 运维身份拒绝后的合法业务查询 | +770.619 | +636.576 | +134.043 | +91.822 |

单轮关联的主要增量在 KTX 处理。合法业务对照的主要增量分散在初始化、工具列表、目录和开启问题。全部转发的 KTX 处理 P50／P95 从 340.030／602.89 ms 升至 541.835／1010.696 ms。C8 上游往返减处理时间的 P50／P95 仅 2.078／6.155 ms。冻结客户端使用 legacy，本轮两处分段改动只在 canonical 生效。不能据此排除候选的间接负载影响。两轮之间没有调整 CPU、并发阈值或 KTX。在 08:49 左右观察到其他容器合计占用约 607% CPU，采样在首次压测结束后，不能还原当时的占用。故新增独立反序对照并同步采集匿名资源汇总，不干预其他项目。

### C8 反序重测

[主干与候选两次各组对照](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/control-table.md)。使用原镜像、原题和同样的项目配置，分别新建隔离卷，先跑 C8R 后跑 A8R，各 340/340。反序哨兵均通过，C8R 峰值 161.874 ms，A8R 为 111.411 ms。原始异常未撤销。

[反序明细](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/control-reverse.json)中 11 个场景仍触发相对退化预警，与首轮重叠 7 组，包括三种追问、单轮关联、只读运维拒绝和两个合法对照。[分解](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/detail-reverse.json)严格全量关联仍被拒绝，按部分模式只使用能唯一关联的记录。A8R 为 460/460，C8R 为 458/460，服务端至 KTX 两边均 360/360。单轮关联 P95 增加 232.466 ms，其中查询 RTT 增加 168.914 ms，同秩 KTX 处理增加 105.541 ms。运维身份拒绝后的合法业务对照增加 302.324 ms，查询和其余环节分别增加 162.131、140.193 ms。原 100 ms 时差界保留。

每约 20 秒记录一次匿名 Docker CPU 汇总，100% 表示占用一核。包括启动时段在内，非本项目容器 CPU 占用在 [C8R](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/br8-host.tsv) 19 次观察中位 454.79%，在 [A8R](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/ar8-host.tsv) 14 次中位 330.46%。共享机存在资源竞争，观测不足以定位单次尖峰的根因，未扣减耗时或认作已获豁免。

[中断交付核账表](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-c8-recovery/reconciliation.md)另按三个时窗独立对账，客户端观察与服务端持久态分列。

## C9 验证

[修复](../../../../../../webui/server/proxy/inquiry-feedback.ts)覆盖来源不明及无来源 COUNT 的前置错误。canonical 只建议当前可用的工具，无相应工具时给中性说明。初始化明确跨表按定义使用一次声明关联，保留原过滤和排序。C8 至 C9 没有变更鉴权、兼容协议、预算、KTX 或 WebUI。

采样前以同一身份合同核对[夹具](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/fixture10b.json)、[定义与拒绝边界](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/boundary10b.json)、[七项实库真值](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/mysql9b.json)。[十组输入](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/join10b.json)中裸分段、缺来源和无来源 COUNT 逐项都得到纠正提示，原会话恢复。只改指标仍拒绝。带来源的五种变体按 activeCorrect 通过，冻结模板正确。未将错误查询从分母删除。

### 纯 MCP 与尾延时

C9 跑次 `mip-my5mrikr-24t2y4` 共 340/340 正确，2240 次 MCP 调用。哨兵通过，事件循环峰值 241.959 ms。绝对检查仅为 SEED_ONLY。[阶段核对](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/detail-c9.json)对齐 460/460 条查询及 360/360 条转发。相对最近一次同主干镜像 A8R，KTX 处理 P50／P95 从 377.305／539.997 降至 334.763／444.978 ms。

| 组别，P95 差值（ms） | [A8→C9](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/control-a8-c9.json) | [A8→A8R](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/main-repeat.json) | [A8R→C9](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/control-c9.json) |
|---|---:|---:|---:|
| FOLLOW_REGION_WARM | +346.098 | +351.504 | −5.406 |
| FOLLOW_JOIN_WARM | +377.288 | +514.302 | −137.014 |
| JOIN_WARM | +133.454 | +303.381 | −169.927 |
| 同时超过 20% 和 50 ms | 3/17 | 3/17 | 0/17 |

最初主干与候选间的三项告警在同一主干镜像复跑时也全部出现，且幅度更大。相邻对照有 14 组更快，最大增量 80.98 ms（15.49%）来自未知关联拒绝后的合法对照。仅取哨兵运行时窗，非本项目容器合计 CPU 中位数在 C8R、A8R、[C9](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/b9-host.tsv) 分别为 437.785%、320.145%、137.745%（14、10、8 次）。没有证据把三项差异归为 C9 引入的持续退化，也不能由此证明优化。C8R 不能充当 C9 的反序，未使用存量豁免。

### 真实宿主、最终答案与逐次失败

复用 A8 的 15 个会话。C9 仅追加经授权的 15 个会话，09:16:48–09:23:29，固定 Claude Code 2.1.346 和 DeepSeek-Flash，33 轮。保留[原始 BLOCKED](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/agent9b.jsonl)、[初判 FAIL](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/agent9b-initial-replay.json)、[活动行核对](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/agent9b-active-segment.json)、[双月复核](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/agent9b-calendar-change.json)。普通追问第 3 例在表格中直接写了两个年月，没有“环比”或“上月”字样。独立核实两次查询、两个月销售额、带符号差额和降幅，并用反向、错月、错金额等负控检查[复核脚本](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/scripts/uat/api-source-mcp/mip-agent-calendar-change.mjs)。两类补充证据按初判摘要和样本编号对齐后支持 15/15，包括单轮关联及关联追问各 3 例。保留计算边界，未改原题、宿主判定或阈值。

[配对统计](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/agent-pair-c9.json)的旅程中位数包含从失败中恢复的时间。每组三条，单位秒，四舍五入至毫秒。末轮答复时间直接取各次 milestones 末项 finalAnswerMs 的中位数，包含当轮失败尝试。两列均未替换原件中不可用的 finalCorrectAnswerMs。

| 场景 | A8 全程 | C9 全程 | A8 末轮答复 | C9 末轮答复 |
|---|---:|---:|---:|---:|
| 简单 | 9.084 | 8.716 | 8.541 | 8.184 |
| 普通追问 | 29.770 | 25.300 | 6.099 | 7.278 |
| 区域追问 | 27.554 | 23.116 | 7.077 | 6.267 |
| 关联追问 | 44.988 | 49.630 | 13.377 | 14.848 |
| 单轮关联 | 23.264 | 19.477 | 22.710 | 18.902 |

关联追问全程增加约 4.64 秒（10.3%）。没有场景的中位数同时增加超过 20% 和 2 秒。C9 最长单轮 33.87 秒，无 120 秒超限。主干至候选，MCP 调用 132→118，查询 83→71，报错 35→27。缺少正式基线、环境指纹全量核实及正确结果里程碑，正式相对判定仍为 BLOCKED，不计算正式 Agent P95。

**SC-15 仍阻断。** [分段路径](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/segment9b.json)显示，C9 每个会话都曾提交一次裸分段，15 次均失败且同轮改用限定名后成功。该事实不能解释为 15 次均因分段本身被拒。按独立项目、串行时间窗、每轮初始化和第几次查询，将[只读审计](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/audit-b9-agent.json)与[宿主顺序](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/agent9b-audit-link.json)核对。全部 33 轮、118 个工具调用计数、71 次查询的成败次序一致。另有初始化、发现与连接收尾，未混入查询。缺少共同追踪号，不能据时窗认定每一笔的底层错误成因。核账时 Docker 卷清单未见 A8 原卷，未用 A8R 替代。

| 宿主发出的分段 | 成功 | denied | error |
|---|---:|---:|---:|
| 未限定 | 0 | 13 | 2 |
| 全限定 | 41 | 0 | 5 |
| 未使用 | 3 | 0 | 7 |

14 次 error 中，单轮关联占 8 次、关联追问占 4 次、普通追问占 2 次。单轮关联第 1 例 8 次查询含 6 次 error，其中 4 次指标含括号表达式、2 次未提交指标。全部 14 次按同一形状统计分别为 8 次含括号、3 次未提交指标、3 次其他具名指标。该分类仅供定位，不能推定是表达式或缺指标导致错误。按 [MIP D3、D21](../../../../../specs/lucy-20261123-mcp-inquiry-performance-baseline-spec.md#L136) 保留 Lucy 侧失败，未转记供应商异常，未因宿主最后答对而放行。[提取器](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip/reconcile-agent.cjs)仅在隔离卷按原跑次 UTC 起止只读访问审计，输出工具、时间、状态和时长。复验时从仓库根运行下列命令，原始会话只留本机。

```sh
D=docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/mip
node "$D/verify-agent.mjs" "$D/agent9b.jsonl" "$D/agent9b-progress.txt" | cmp - "$D/agent9b-audit-link.json"
```

## C9 直连 UAT

普通项目 lucy0207 复用预算卷，拆分项目 lucy0207splitc9 和恢复项目 lucy0207recheckc9 使用独立卷。业务负载限制 2 CPU、4 GiB。以下和上文专项共同对应 [16 项用例](../cases.md)。旧证据只在原版本下成立。

| SC | 实测与限制 |
|---|---|
| 01–03 | [C9 治理与恢复](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-c9-recovery/README.md)核对普通与拆分导入、六类拒绝、正式凭据 401 与测试身份 200、非法目标与重定向下一跳零发、同基版冲突、同键重放与跨登录回执。实际等待 301956 ms 后证明失效，旧版未切换。 |
| 04–05 | [普通首轮](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/c9/journey.jsonl)双域第 11 次未取得预期结果。[东区探针](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/c9/budget-diagnostic.jsonl)当时成功。[复查](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/c9/journey-retry.jsonl)双域和错误形态两项失败。随后[两个身份](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/c9/budget-alias.jsonl)均明确预算停止，显式续查零发。没有首败完整信封，无法逐一追认原因。[再次执行](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/c9/journey-resumed.jsonl)九组通过，双域 28 次仅 8 次正控出站。另有[拆分范围](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-c9-split/report.md) 128 项 16 页 17/17，发现零发。[选择过期](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-c9-recovery/scope-expiry.json)两种会话与 A/B 双区 26/26，过期后零发，新选择恢复。 |
| 06–08 | 两种模式均观察 V1→V2，配置版本不变。单据合法、跨区、未知三臂，六项不可映射请求零发。恢复组普通栈有[30 项结构与水位对照](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-c9-recovery/ordinary.jsonl)。主动破坏最终投影和拆分完整结构矩阵见 [C6](2026-12-27-codex-rework.md)，未重新注入。 |
| 09、15 | 下列负载记录含普通首败、复验及拆分全量。MIP 独立判定见上。 |
| 10 | [五种在途撤权](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-c9-recovery/revocation.jsonl)均仅发 1 次，无受保护行，同名重建不复活。各字段及分支在准入、两页间、写出前三处的 30 组停点见 C6，未于 C9 全部重跑。 |
| 11 | [Kimi CLI 2.11.0 四轮](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/c9/kimi-journey.jsonl)首问、月汇总拒绝、改问与上游更新，14796、7753、10254、6775 ms，实际出站 1、0、1、1。[纯 MCP](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/c9/budget.jsonl)交替实查 60 次后停止，显式续查零发后恢复。[Kimi 两轮](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/c9/kimi-budget.jsonl)在预填 60 次的同一后端会话中，停止 13292 ms 无外发，续查 8882 ms 仅 1 次业务发送。使用本地临时别名，默认模型未报告指纹。 |
| 12 | [中断核账](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-c9-recovery/reconciliation.json)中 95 客户端断连、98 客户端已收，服务端仍为 intent 和 prepared，未自动重发。[导出](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-c9-recovery/offline-export.jsonl)在拆分测试面三路 503，同卷切普通后均 200，各对上原查询。原话开关各扫描 983 文件，未发现凭据、隐藏值或游标标记。未接外部采集器。 |
| 13 | 前台三档桌面 E1–E18、截图、动作与 API 分列计时见[前台原件](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/browser/index.md)和[C5 联验](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/browser-c5-sc13/index.md)。本次返工未改该界面，未重新录制 C9。 |
| 14 | [兼容](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/c9/compatibility-1798363403001.json)默认与 legacy 47 项通过，普通身份的冻结先决项仍为 BLOCKED。[独立 R1](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/c9/frozen-r1-1798363347543.json)两个独立会话各 19/19、冻结 7/7，已恢复配置。 |
| 16 | [首次试查](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-c9-recovery/first-attempt.json)在 Web 已就绪后收到 503，随后 Docker 状态仍为 starting，原因未定。待健康后原配置[重试](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-c9-recovery/shutdown.jsonl)通过，开关三态旧库合法查询与拒绝有效，重开后需显式重授。36/36 确认、18/18 保护释放。旧版本真实升级和降级阻断沿用[历史对照](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-recheck/README.md)。 |

### 负载与取消

1. 普通[首轮](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/c9/load-all-1798363442811.json)前九项通过，其后连续五次 1069 字节无业务结果且零出站。[独立确认](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/c9/budget-load.jsonl)该身份预算耗尽，显式续查无外发。未修改预算或清卷。
2. [全量重跑](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/c9/load-all-1798363498085.json)29/30。混跑数据库 1798 ms，第九人 62 ms 被拒。第一个正常请求在第 2003 ms 完成，取消断开在第 2017 ms，先看到七个在途时还没有断开事件，未验证补位。[单项复验](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/c9/load-mixed-1798363584889.json)混跑数据库 2388 ms，超过两秒的重叠窗口，未到取消步骤。[累计审计](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/c9/audit-load-ordinary-1798363594781.json)68/68。
3. 并行拆分压测结束后，同一镜像与原时限[再验](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/c9/load-mixed-1798363767124.json)两项均通过。SQLite 独立 570 ms，混跑 510 ms，无权拒绝 40 ms，管理读取 27 ms。第九人 105 ms 被拒，取消至释放 21 ms，补位 95 ms，其余 7 个仍在途。[一次采样](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/c9/mixed-usage.txt)其他容器 CPU 合计 145.92%，无法由此确定前两次失败根因。普通[累计回执](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/c9/audit-load-ordinary-1798363797928.json)78/78，106 次发送，未给取消的无追踪号请求虚构回执。
4. [拆分](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-c9-split/report.md)30/30，53/53 个追踪号共 71 次实际发送匹配。混跑第九人 12 ms 被拒，取消至释放 44 ms，补位 60 ms，原有 7 个仍在途。

## 结论与待办

**维持 S4.2，UAT FAIL。** 跨表声明关联与失败恢复都有成功实测。宿主仍有失败调用，MIP 的 D21 要求未满足。保留普通栈混跑的时序风险及历史未决交付。C9 与 A8R 无新增纯 MCP 双阈值告警，不能抵消真实调用失败。未合入、出包或发布。

- 代理与问数组优先复现单轮关联首例及关联追问第 1、2 例。按每次调用把分段、指标、关联及过滤形状与受控错误码对应，区分准入拒绝与执行失败，保留显式来源、鉴权和声明关联。当前同一模型授权已耗尽，未自动发起下一批。
- 性能与 QA 组在隔离资源下按同一判据复验普通满载窗口和真实双测程，保留逐调用关联与首个正确结果计时。最终候选还需对照上表历史项，尤其是投影及撤权停点、前台、旧库升级。不可通过放宽时限、静默拼表或改角色来清零错误。
- C9 定向验证初次有一例冷启动超时，原时限复查通过。扩大到 28 文件首轮 370/376，六例握手回退期望遗漏新增数据库指引。更新能力限制下的逐字预期，保留超时、容量、异常和低权断言，复验 376/376、类型检查通过。[Node 435/435](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/c9/controls.tap)。本次合成问数共 45 个 Claude Code 会话（A8、C8、C9 各 15），Kimi CLI 共 12 轮（C8、C9 各 6）。全部专用项目均已 down，保留命名卷，未操作客户身份。
- 冻结后本地 origin/main 前进至 `07e78da14`，已包含版本与构建身份等变化，未混入运行候选。再次集成时须核对受影响路径。[文件摘要](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments/SHA256SUMS)仅覆盖本报告同名子目录。
