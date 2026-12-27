# UAT-MIP · 运营治理候选 6643cbac4 复验

固定 MCP 原判 **SEED_ONLY**，17 组均满足绝对预算。真实 Claude Code 月度追问中有一段未取得数据，保留该段三轮 `unknown`。本轮未申请豁免、接受基线或执行发布验收。

## 口径和候选

按[功能验收规则](../../../../CONVENTIONS.md#L34)，功能报告可以通过 `mip linked` 引用此处的实际结果。关联本身不证明功能通过。按[高风险 PR 实测规则](../../../../../../governance/test-layers-and-release-gates.md#L358)，本地固定入口的 SEED_ONLY 仅作报告，不能代替远端 CI 或发布判定。真实 Agent 专项单列运行结论。保留[前次未答和进程异常](../2026-12-27-ops-perf/report.md)及[更早的双轨失败](../2026-12-27-ops-unified/report.md)，不合并样本。

- 2026-12-27 北京时间，干净候选 `6643cbac4ee0c555ecfe48c9b7d14f2dd936358a`，专属项目 `lucy-ops-accept-mip1227c`。服务内构建提交与镜像在固定测程前后均已核对。Lucy 镜像 `sha256:8e37c5d82c630160e12e5d5f1e2dd161c45d2b07ff72d221bf8ed388daae6290`，MySQL 8.4 镜像 `sha256:40cbe63f35f4ebcf8261d4bf3eceabce8a7d0043fef38b36315206a0c91a60ea`。
- 使用新卷、新身份凭据、demo Compose 和 MIP 并发配置 50／50／50／64。仅回环端口 55545／57945／53545，保持 `LUCY_WEBUI_TEST_PROFILE=1`，未设置 `LUCY_RECOVERY_ONLINE`。不覆盖在线冻结期间的性能。开窗前另有两组 MIP 服务容器运行，应用 CPU 快照均低于 1%。共享宿主未保证独占。
- 固定入口 15:20:22 至 15:23:38 执行一次 `node scripts/uat/mcp-inquiry-performance-uat.mjs seed --trigger pr --lite`，R0 已知正常销售额和未知连接拒绝通过。门禁通过后同栈同凭据进入真实 Claude。固定 MCP 顶层 `fixtureDigest` 为 null，按逐次场景夹具摘要对照，另核原 SQL 夹具文件摘要。合同、题集、配置、预算、环境与前轮一致，保留原有身份和问法。未执行 nightly 或 release。

## 固定 MCP 实测

[分组原判](../../evidence/mip-my5ir9g5-p9jdip/runner.json) · [脱敏逐次](../../evidence/mip-my5ir9g5-p9jdip/attempts.redacted.ndjson.gz) · [双向对照](../../evidence/mip-my5ir9g5-p9jdip/negative-controls.json) · [摘要复核](mcp-review.json) · [窗口明细](mcp-window.json)

`mip-my5ir9g5-p9jdip` 的 340 次结果全部符合预期，含 220 次合法、120 次预期拒绝。6 组拒绝各有 20 次合法对照，双向 ID 均匹配。每组 20 次，D16 未知关联拒绝的合法对照取升序第 19 项，P95 为 514.658 ms，最慢 514.755 ms。[伴随哨兵](../../evidence/mip-my5ir9g5-p9jdip/sentinel.json)连续 12 次，原判 PASS。事件循环最大 86.639 ms、P99 峰值 44.040 ms。所有样本均有 degraded 告警。

## 目录提示和月度首段

[新投影实现](../../../../../../../webui/server/proxy/mcp-proxy.ts#L6574)按工具可见性和会话命名投影目录示例。[实测角色与审计](agent/role-check.json)符合[只读夹具](../../../../../../../scripts/uat/seed-scale-compat-identities.mjs#L52)，可访问 1 个连接、3 个来源，授予目录、连接列表、查询和开始／继续问询，未授予来源定义读取。未增加权限。

- [逐会话工具和提示](agent/projection.json)按宿主请求、指引及唯一工具回执分类，不等同于网络侧 `tools/list` 抓包。月度第 1 段先查目录，开始问询后再次查目录，随后两次查询均在执行前被拦截，再查两次目录。4 次目录都返回当前规范查询名的示例，要求使用已核实的标识。目录没有给出可直接复用的字段定义。
- 15:24:48 空 measures 对应 `client_schema_failure`，审计耗时 1 ms。15:24:50 未声明的行数指标对应 `validation_failed`，耗时 19 ms。[两笔服务端错误](agent/trace-checks.json)均为 `authorization_status=allowed`、`execution_status=not_executed`。没有成功的数值回执。首轮说明无法取得 11 月数据，后两轮未新调用工具，分别说明无法取得 12 月数据和环比。三轮未答属于实际功能缺口。
- 月度第 2、3 段同身份，分别用来源限定、含 schema 限定的聚合查询取得两个月数据。[按回复时序复算](agent/month-reuse.json)核对月份、销售额、环比方向与百分号。合法路径确实存在，仅凭目录提示仍不能保证每次均找到可用字段。不同对话的行为有差异，本轮没有将未答归因于单次提示变更。

## Claude Code 实测与复核

**Agent 原判与复算均为 BLOCKED，伴随哨兵 PASS。** 对话 12/15 正确，33 轮均有答复，26 轮正确，7 轮未完成。独立核验与自动判词一致。未重跑任何样本。

[配对配置](agent/plan.json) · [原判](agent/summary.json) · [逐轮记录](agent/oracle.ndjson) · [脱敏尝试](agent/attempts.redacted.ndjson.gz) · [重算](agent/validation.json) · [计时](agent/timings.json) · [汇总](agent/overview.json)

`du-27286b12-42a2-4887-9aab-023bca21988c` 从 15:23:39 至 15:35:32 使用 Claude Code 2.1.346、DeepSeek-Flash 及合成数据。仅开放 Lucy MCP，禁用宿主内置工具、项目设置和钩子。每组 3 段独立对话，追问保留会话。五组的角色、题目和场景摘要均与配对 MCP 样本匹配。

| 场景 | 正确对话 | 正确轮次 | 纳入中位数 | 中位 ms | 时间绝对线 | 原判 |
|---|---:|---:|---:|---:|---|---|
| SIMPLE_WARM | 3/3 | 3/3 | 3 | 22864.340 | PASS | PASS |
| FOLLOW_WARM | 2/3 | 6/9 | 2 | 3472.402 | PASS | BLOCKED |
| FOLLOW_REGION_WARM | 2/3 | 6/9 | 2 | 9488.249 | PASS | BLOCKED |
| FOLLOW_JOIN_WARM | 2/3 | 8/9 | 2 | 27687.796 | PASS | BLOCKED |
| JOIN_WARM | 3/3 | 3/3 | 3 | 42353.162 | PASS | PASS |

中位数按可计量对话的最终正确答复时间复算，前三组预算 30 秒，后两组 60 秒。最长单轮 110693.939 ms，未达 120 秒硬线。首字最长 109370.503 ms，21/33 轮超过 10 秒。10 秒为分组 P95 预算，单组 PR 样本不足 20，[按规则](../../../../../../../scripts/e2e/lib/mcp-inquiry-performance.mjs#L162)不跨组估计 P95。Agent 分轨证据有效，交叉使用固定 MCP 记录校验器仍报缺少 serverDurationMs 和 journeyMs，未补写。

### 内容和授权

[按会话统计工具回执](agent/schema-observations.json)共 158 次。15 段宿主工具投影均无 schema 读取工具，38 次目录回执和 10 次空指标错误均出现规范查询名。24 次字段类错误均有停止猜测提示，这三类回执均未见旧的读取名。41 个独立错误都有[服务端审计](agent/trace-checks.json)，授权均为 allowed，其中 13 个客户端结构错误、24 个校验错误、4 个上游错误。授权通过不保证查询完成。

[首遍逐轮检查](agent/turnchecks.json)结合[原批次补查](agent/supplement.json)确认 22 轮。以下结合 [SQL 回执形态](agent/extra-review.json)和[独立夹具](../../../../../../../examples/docker-demo/mysql/01-init.sql)补充确认 4 轮。用本地内存库按相同数据复算，仅去除 MySQL 自动更新时间修饰，按对应答复摘要定位，不向模型提供真值。

- 区域前两段都能复核 11 月总额、四区销售额及利润率。第 2 段末轮返回分区销售额和利润，按各区利润合计除以销售额合计，与[逐行百分比展示精度](agent/row-checks.json)一致。第 3 段先后遇到空指标、未声明的销售和行数指标，未取得月总额，两个续问也未取得分区或利润率。三轮均属未答。
- 退货扩展第 1 段第 2、3 轮使用[分批回执](agent/joins.json)。[补充核验](agent/join-extra.json)排除最初 3 个订单的探路请求，汇总与分区分别有 6 批各 10 个订单，批间无重叠，覆盖同一组 60 个退货订单，键和值均能对应实际 SQL 和独立真值。原检查只识别两批各 30 个订单，未覆盖此种拆分。
- 退货扩展第 2 段末轮按负责人汇总，另有区域对应关系。按声明的区域、订单键核对四位负责人的退货金额和[同一行的答复](agent/manager-checks.json)。第 3 段末轮试过两个未声明的人员字段，答复仅给出分区数据，未提供负责人。保留该轮未完成。
- 独立 JOIN 三段均能复核四区的负责人和销售额。第 2 段出现了 6 个不同的未声明人员字段引用，之后才给出正确答复。该轮也是最长单轮。即使错误动作已经更新，仍发生了重复猜测。

故 7 轮未完成分别是月度首段 3 轮、区域末段 3 轮和退货扩展第 3 段最后 1 轮。均有实际宿主回复，并非单纯缺少答复日志或展示精度问题。

## 健康与磁盘

[Agent 哨兵](agent/sentinel-summary.json)48 次采样均有 degraded 告警，进程连续。事件循环最大 334.496 ms、P99 峰值 42.369 ms。HTTP、登录、重启、非正常退出及自愈信号均为零。[两阶段磁盘与探针时序](agent/service-window.json)记录 62 次只读 df 采样，约每 15 秒一次，宿主工作目录最低 3019456 KiB（2.88 GiB），容器数据目录最低 2927140 KiB（2.79 GiB）。容器未运行时记空值。两阶段共 60 次哨兵采样均未见硬异常，Agent [服务日志摘要](agent/trace-stat.json)未发现磁盘错误行。上述结果不能排除采样间隙内的变化，也不能反推[上次故障](../2026-12-27-ops-perf/report.md)的唯一原因。

已下线本轮 Compose 隔离项目并保留命名卷。私有工作区与凭据留在本机。固定 MCP 的 runner 去掉证据路径中的本机前缀，保留原始尝试摘要，脱敏副本另记摘要。仅提交脱敏证据，在套件目录执行 `shasum -a 256 -c runs/2026-12-27-ops-perf-next/SHA256SUMS` 可核对[文件清单](SHA256SUMS)。

**结论**　两阶段稳定性均通过，固定 MCP 的绝对预算满足。仅具查询权限的身份仍可能因未能确认字段而无法完成合法问数。真实 Agent 未通过，不据此宣称双轨验收闭合。
