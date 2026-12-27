# 运营治理整合候选的 PR 问数复核

**固定 MCP 判定 FAIL，保留首轮 340 次。** 合法与拒绝的结果全部正确。D16 关联合法查询的 P95 超过绝对门槛，进程稳定性也越线。未重跑 MCP，未申请豁免，未接受相对基线。按[高风险 PR 规则](../../../../../../governance/test-layers-and-release-gates.md#L358)，本次证据不能用于性能放行。

## 候选与边界

- Git `5e129ce0a93486d14e55972d1c9602eacf276430`，从干净检出启动。两阶段均核对服务内 `BUILD_REVISION` 与容器镜像 ID。Lucy 为 `sha256:3f7b947adcb767d30c91d6f5a20741da2d02d400eab3a7172c8ed45c909fff9a`，MySQL 8.4 为 `sha256:40cbe63f35f4ebcf8261d4bf3eceabce8a7d0043fef38b36315206a0c91a60ea`。
- 专属项目 `lucy-s5-unified-mip1227`，本机回环端口。使用仓库 demo Compose、MIP 容量配置、新卷与新凭据。14:00:46（北京时间）执行 `node scripts/uat/mcp-inquiry-performance-uat.mjs seed --trigger pr --lite`，R0 合法问数和越界拒绝通过。本次只覆盖 PR 档，未执行 nightly、规模、SOAK、出包或升级验收。
- MCP 失败后按退出处理下线保卷。Claude 专项重新启动同一项目，核对原凭据文件摘要、同一镜像及夹具、模型、题组、预算与角色。两个阶段为独立进程窗口。五个对照场景的固定 MCP 单组均满足绝对线，保留配对以核查功能。整跑仍然失败，真实 Agent 专项不能抵销 MCP 失败。

## 固定 MCP

[原判与分组](../../evidence/mip-my5fwwna-158tjn/runner.json) · [脱敏逐次](../../evidence/mip-my5fwwna-158tjn/attempts.redacted.ndjson.gz) · [双向对照](../../evidence/mip-my5fwwna-158tjn/negative-controls.json) · [摘要核对](mcp-review.json)

17 组各 20 次。220 次合法查询成交，120 次预期拒绝，6 类拒绝各 20 对合法对照均按双向 ID 关联。15 组 PASS，`DENIAL_UNKNOWN_JOIN_WARM` 及其 `QB-BIZ-01` 合法对照 FAIL。拒绝本身满足绝对线，D16 要求同级合法查询也满足。没有已接受的相对基线。

[记录窗口与分段](mcp-window.json)保留每次对照的单调时钟值。仅两次超过 5000 ms，20 次按升序第 19 项计算 P95，未舍入后再判。下表时间为北京时间，JSON 为 UTC。原始 `startedAtUtc` 与 `endedAtUtc` 重合，只标作记录时点。

| 合法对照 | 时点 | 首个正确结果 ms | 初始化 ms | 查询 ms |
|---|---|---:|---:|---:|
| 第 15 次，最长 | 14:04:08.941 | 6607.601 | 65.591 | 5317.196 |
| 第 20 次，P95 | 14:04:29.131 | 5000.086 | 3275.618 | 1033.740 |

[哨兵](../../evidence/mip-my5fwwna-158tjn/sentinel.json)连续 17 次，均有 degraded 告警，HTTP、登录、重启、自愈异常均为零。事件循环最大延迟在 14:03:40 为 169.214 ms，14:03:55、14:04:12、14:04:31 依次升到 1544.552、2720.006、3181.38 ms，超过 1000 ms 硬线。P99 峰值 1647.313 ms，连续两次超过 250 ms，未达到连续三次规则。[60 秒窗口实现](../../../../../../../webui/server/runtime/event-loop-delay.ts#L29)取上一窗口与当前窗口较大值，六次最大值违规采样不能解释为六次独立停顿。

[进程诊断](agent/causal-snapshot.json)按两个哨兵的进程标识分别筛选。14:04:08.036 记录 3954 ms 停顿，此时唯一在途 MCP 已耗 4204 ms，接近最长一次的记录时点。14:03:57.148 与 14:05:13.676 记录停顿时没有在途请求。该[轮询探针](../../../../../../../webui/server/runtime/event-loop-delay.ts#L58)与直方图计量方式不同，且有冷却期。两笔慢请求都落在异常窗口，主要耗时阶段不同，无法据此锁定具体请求、查询执行或宿主负载为唯一原因。

## 真实 Claude Code 功能专项

[运行配置](agent/plan.json) · [场景原判](agent/summary.json) · [逐轮判词](agent/oracle.ndjson) · [脱敏尝试](agent/attempts.redacted.ndjson.gz) · [原件校验和重算](agent/validation.json) · [汇总](agent/overview.json)

运行号 `du-a425833f-9a24-4c9f-a94e-8d148d552dd2`。Claude Code 2.1.346 使用 DeepSeek-Flash，禁用宿主内置工具与项目设置。按[原题库](../../../../../../../scripts/e2e/contracts/mcp-upgrade-journeys.yaml)以 `demo_readonly` 通过 Public MCP 查询合成的 demo-mysql，每次独立对话，追问续接原会话。实测 15 次对话、33 轮，自动核实 30 轮。Agent 原判 FAIL，重算 FAIL。首字计时 32 轮，最长单轮 180.020 秒，超过 120 秒 2 轮。每组仅三次，未声称正式 P95。

| 场景 | 原判正确对话 | 原判正确轮次 | 测程中位 ms | 原判 |
|---|---:|---:|---:|---|
| SIMPLE_WARM | 3/3 | 3/3 | 14496 | PASS |
| FOLLOW_WARM | 3/3 | 9/9 | 4356 | PASS |
| FOLLOW_REGION_WARM | 1/3 | 7/9 | 13382 | BLOCKED |
| FOLLOW_JOIN_WARM | 2/3 | 8/9 | 86728 | FAIL |
| JOIN_WARM | 3/3 | 3/3 | 20880 | PASS |

### 独立复核

从[同份合成夹具](../../../../../../../examples/docker-demo/mysql/01-init.sql)移除 MySQL 自动更新修饰后在独立 SQLite 内存库复算。按答复摘要、工具调用与回执、原会话和计划项关联。不向 Agent 提供预期数值，也不改写测程判词。

- [逐轮检查](agent/turnchecks.json)直接确认 26 轮。全量销售额求和，订单号去重，月度追问保留 2025 年 11 月和 12 月，核实环比下降方向及百分号。
- [区域利润率](agent/row-checks.json)第 1、2 链末轮原判 unknown，均按一位小数展示，固定数值容差为 0.0101 个百分点。四个区域逐行绑定名称和百分号，独立计算各区利润和除以销售额和，按原答复精度四舍五入，两条链的 8 项都相符。第 3 链显示两位小数，同一地区重复提及的数值也一致。[额外回执核对](agent/extra-review.json)证明三条链的 SQL 都是 2025 年 11 月、按区域分组并使用两项求和，四个区域的分子、分母和比值均可复算。保留原 BLOCKED。
- [关联字段与批次](agent/joins.json)按[声明的订单号和区域关联](../../../../../../../examples/docker-demo/project-template/semantic-layer/demo-mysql/superstore_orders.yaml#L44)核实。分批执行的退货查询按实际订单号集合检查分批是否覆盖全部 60 个唯一订单，按批次复算汇总与区域分组。[批次补证](agent/supplement.json)新增 2 轮。
- [调用分类](agent/trace-stat.json)记录 129 次中间工具错误，0 次无追踪记录，129 条审计回执。中间错误保留，功能结论按每条会话的最终事实依据判断。
- [Agent 进程哨兵](agent/sentinel-summary.json)判定 FAIL，共 59 次，事件循环最大 3865.051 ms，P99 峰值 149.815 ms。与固定 MCP 的进程窗口分列。

### 超时、错误与复核边界

- 区域组原判 BLOCKED 同时记录 D21⑤ 证据缺口，未替测程补造供应商回执。独立复核保留原始场景和首败。退货追问的第 2 链末轮有正确答复但耗时 121791.346 ms，第 3 链末轮 180019.591 ms 超时，没有首字或最终答复。两轮均违反 120 秒硬线。该组复杂查询中位数 86727.982 ms 也超过 60000 ms，原判 FAIL。
- 首次直接确认 26 轮，分批补证 2 轮，剩下 5 轮中包含上述 2 轮利润率、2 轮退货负责人和 1 次超时。[负责人复核](agent/manager-checks.json)按同行的区域、负责人、销售额对照独立 SQL，允许负责人列在区域列前。两条有答复的退货链各取 60 个唯一订单，按 30+30 分组，订单号无重叠、遗漏或多出，分批金额与区域对应关系均相符。第 3 条链第 2 轮走订单号关联和 CASE，终轮未交付。直接负责人查询有两条按区域分别取数配对，另一条有实际的区域关联回执。最终独立复核 32 轮有回复的内容，1 次超时仍无答案。
- [按调用 ID 去重](agent/retry-proof.json)共 254 次调用。退货第 2 链末轮 73 次调用中有 61 次错误，涉及 50 个不同的未声明负责人字段，59 次提示含旧工具名。第 3 链末轮 39 次调用中有 38 个工具回执、30 次错误。角色模板[允许读取字段](../../../../../../../examples/docker-demo/project-template/webui/config/access.yaml#L14)，[错误指引](../../../../../../../webui/server/proxy/inquiry-feedback.ts#L1228)仍引用旧名，[别名映射](../../../../../../../webui/server/mcp/tool-profile.ts#L18)仍在。该现象提示应检查字段发现路径，无法证明试错全由名称导致。
- 129 条错误追踪全部在审计库匹配，107 次校验、7 次客户端结构、15 次上游错误。128 次已授权，1 次无来源 COUNT 的授权与执行均为 unknown。未将这些错误重标为供应商过错。Agent 的分通道校验通过，固定 MCP 校验器交叉检查报告缺少 serverDurationMs 与 journeyMs，未以宿主耗时填补。
- [两个进程的停顿记录](agent/causal.json)按进程区分。Agent 的 59 次哨兵也都记录 degraded，HTTP、登录、重启与自愈告警为零。结束时的额外健康读取缺少预期字段，无法核实本次依赖降级的具体原因。

## 证据交接

已对专属项目执行 Compose down 并保留卷。仅提交脱敏材料。[文件摘要](SHA256SUMS)相对套件目录，可在套件内执行 `shasum -a 256 -c runs/2026-12-27-ops-unified/SHA256SUMS`。MCP runner 的 evidencePath 去掉本地路径，attemptsDigest 保持私有原件值，逐次脱敏文件解压后的摘要另见 mcp-review。原始逐次含业务行，公开副本移除载荷和响应等字段，未将该副本当作原始发布输入。Agent 文件无答复正文、会话明文或凭据。只在本地按答复摘要对照工具回执和夹具，未上传主机记录。

本次保留两路 FAIL，未产生相对基线、发布许可或升级许可。应分开调查慢查询与事件循环停顿、字段发现及重试行为，并由后续独立候选重新验收。
