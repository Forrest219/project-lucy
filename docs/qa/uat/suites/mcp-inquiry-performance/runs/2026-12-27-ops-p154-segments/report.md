# UAT-MIP · P1-54 同角色分段指引复验

## 范围与复现条件

2026-12-27 北京时间，本地 PR lite 一次，使用明确授权的隔离只读角色。保留前次 `04569b393` 实测及更早首次校准阻断，证据提交 `cb445f6c04a2a34587308cbefcd0cdbeff4239dd`。分窗对照，未合并样本或调整断言。该材料用于[功能套件引用](../../../../CONVENTIONS.md#L34)，与[风险 PR 实测](../../../../../../governance/test-layers-and-release-gates.md#L358)分列。未运行远端 CI、nightly 或 release，不改变既有基线和任何功能阶段。

- 干净候选 `0f8b9238dff19638133eb717fe65e457ffc19e39`，Lucy 镜像 `project-lucy:ir174-p154-0f8b9238d`，ID `sha256:cab444143f4428202b323a71d5ce2afa0b7a5b52774d9379d425b30ee7e54629`。MySQL 8.4 镜像 `sha256:40cbe63f35f4ebcf8261d4bf3eceabce8a7d0043fef38b36315206a0c91a60ea`。客户端、容器标签、服务内构建提交和实际镜像均复核。
- 16:59:19 启动项目 `lucy-ops-accept-mip1227f`。新卷、回环端口 55545／57945／53545。采用 demo Compose 和 MIP 容量配置 50／50／50／64，保留 `LUCY_WEBUI_TEST_PROFILE=1`，未开启在线冻结。16:59:49 开始 `node scripts/uat/mcp-inquiry-performance-uat.mjs seed --trigger pr --lite`，显式指定项目和仓外 0600 凭证文件，R0 已知正常销售额及未知连接拒绝均通过。
- 显式启用非默认夹具 `UAT_COMPAT_P154_READONLY=1`。为 [P1-54 题库](../../../../../../../scripts/e2e/contracts/mcp-upgrade-journeys.yaml)的只读身份使用 `uat_compat_p154_readonly` 和既有 `demo_readonly`。另保留 `uat_compat_demo_readonly` 和原五工具角色 `uat_compat_readonly_mysql` 作为权限对照。两者只覆盖 demo-mysql 的三张 Superstore 表，本轮随机凭证互不相同。seed 补充指纹 `sha256:b19cddc6c0e71591e6f40a5227dc1f6902bc6049260eae5064f85dbe02e57f6e` 单列，不替代题库配置指纹。

## 固定 MCP

16:59:49–17:04:51，[mip-my5mbacx-bci1nh](../../evidence/mip-my5mbacx-bci1nh/runner.json) 原判 **SEED_ONLY**，缺少已接受的比较基线。340/340 符合预期，220 次允许、120 次拒绝，[120 对合法反向样本](../../evidence/mip-my5mbacx-bci1nh/negative-controls.json)双向匹配。17 组各 20 次，绝对预算全部 PASS。[哨兵](../../evidence/mip-my5mbacx-bci1nh/sentinel.json)连续 19 点 PASS，均见 degraded，事件循环最大值 210.895 ms，观测 P99 峰值 64.061 ms。

[独立复算](agent/independent-budgets.json)逐组按[原始预算](../../../../../../../scripts/e2e/lib/mcp-inquiry-performance.mjs#L76)检查 warm、single 的实测值。初始化 P50 各组最高 53.452 ms，最大单次 336.076 ms，均在 200 和 30,000 ms 预算内。拒绝耗时 P95 各组最高 190.099 ms，预算 500 ms。允许组旅程 P95 最高 3,094.696 ms，首个正确结果 P95 最高 1,414.814 ms，最大单次首个正确结果 1,696.339 ms，单轮最长 3,600.857 ms。简单与复杂组分别按各自预算复核，均无超线。[D16 未知关联拒绝配对合法查询](mcp-window.json)首个正确结果 P95 1,160.696 ms，最大 1,203.068 ms，P95 预算 5,000 ms。组内不足 100 次，初始化、拒绝 P99 不作正式判定。

## Claude Code

[执行计划](agent/plan.json)使用 Claude Code 2.1.346 和 DeepSeek-Flash，限定为该栈的 MCP 与合成题。保留[原判](agent/summary.json)、[逐轮判据](agent/oracle.ndjson)、[校验结果](agent/validation.json)和[时长](agent/timings.json)。[独立内容复核](agent/reviewed-turns.json)按答案摘要匹配会话，按调用编号核对工具回执，用候选 demo 初始化 SQL 在独立内存数据库复算真值。[预算复算](agent/independent-budgets.json)保留原始合格样本中位数，另列独立确认完整会话的描述性中位数，两列均取最后一轮的原始答复耗时。独立统计不覆盖判分器结论。

17:04:53–17:10:53，[du-0eaddd50-c913-4052-b330-2c7829909fa1](agent/overview.json) 五组均 PASS，整体原判和复算为 **SEED_ONLY**。15/15 个会话、33/33 轮原判正确。无超时、宿主失败、模型切换和会话断裂。Agent schema 校验通过。额外套用固定 MCP 校验器提示缺少 serverDurationMs、journeyMs，未补造这两个字段。

| 场景 | 正确会话 | 正确轮次 | 原计时与独立中位数（ms） | 预算（ms） | 最慢单轮（ms） |
|---|---:|---:|---:|---:|---:|
| 简单 | 3/3 | 3/3 | 8,447 | 30,000 | 8,612 |
| 月度追问 | 3/3 | 9/9 | 4,178 | 30,000 | 10,261 |
| 区域追问 | 3/3 | 9/9 | 6,636 | 30,000 | 9,431 |
| 关联追问 | 3/3 | 9/9 | 18,157 | 60,000 | 31,480 |
| 关联 | 3/3 | 3/3 | 13,931 | 60,000 | 21,029 |

每组 3 个会话，按 [PR 口径](../../../../../../../scripts/e2e/lib/mcp-inquiry-performance.mjs#L357)判中位数，所有轮次均在 120 秒硬限内。首字最大 28,333 ms。逐轮 9/33 次超过 10 秒，其中 6 次在关联追问，3 次在独立关联题。按[判定器实际取样](../../../../../../../scripts/e2e/lib/mcp-inquiry-performance-agent.mjs#L1982)每会话仅取第一轮，则为 3/15 次，均在独立关联题。每组样本不足 20 次，首字和最终答复均不能给出正式 P95 结论，未跨组合并计算。

### 回执与内容复核

- [逐轮初检](agent/turnchecks.json)直接核实 30/33。简单题的去重订单数和销售额与独立 SQL 匹配。月度追问核实[按下单日期过滤、前后月实收及有符号环比](agent/month-reuse.json)，包括本会话复用先前月份回执的情形。区域追问核实当月四区销售额，并按各区总利润除以总销售额逐行复核[百分号、数值和展示精度](agent/row-checks.json)。
- 另外 3 轮均是关联追问末轮。初检要求区域、姓名和金额同一行，遇到分开展示无法直接核实。[三条会话](agent/joins.json)均先按订单号关联退货，最后一轮继续保留该键并按区域关联人员。依据[四名独立负责人和区域的一一关系](agent/linked-rows.json)，将同一会话回执与答案中的负责人及退货销售额逐项配对，均与独立 SQL 一致。独立核验共 33/33，初检记录保留。
- [独立关联题](agent/join-receipts.json)第 1、3 个会话均观察到声明的区域键 SQL 关联，第 2 个会话使用两张聚合结果的区域键匹配，未见跨表 SQL。四区名称、负责人及销售额均与独立 SQL 相符。
- [96 次工具回执](agent/schema-observations.json)中有 4 次中间错误。[按提示分类](agent/error-classes.json)，关联追问第 3 个会话首轮一次未指明来源，两个度量和分段都传入短名，收到改用授权来源指引后，约 2 秒内同时补齐度量和分段前缀并成功。未取得该次拒绝的可关联追踪编号。独立关联题第 3 个会话有 3 次人员表零度量的明细请求，均因[明细定义或执行代次不可证](../../../../../../../webui/server/proxy/mcp-proxy.ts#L3465)受拒，[审计](agent/trace-checks.json)显示授权允许、未执行、上游失败。最后改用双维度双指标聚合，返回四行并完成作答。明细拒绝的深层原因仍未确认。

### 同角色对照

[配对核对](agent/pair-check.json)确认两轮角色绑定、角色指纹及补充指纹一致，客户端、模型、题目、夹具、配置、预算、环境和判定脚本不变。每轮均使用本轮候选的固定 MCP 和 Claude。各组同题同档匹配无差异。[宿主工具结构](agent/host-descriptions.json)显示，前轮 15 份规范查询描述均未见 `source.segment`，本轮 15/15 有[完整名说明](../../../../../../../webui/server/mcp/tool-profile.ts#L161)。[目录](agent/projection.json)15/15 指向规范定义读取工具，24 次读取定义均成功。

前轮宿主 55 次裸分段错误，本轮 1 次伴随无来源错误。本轮其余 40 次传完整分段均成功。[宿主 53 次查询](agent/query-windows.json)与[服务 49 次 sl_query](agent/service-segments.json)按分段形态和 45 ms 容差核对，服务调用全部唯一匹配并成功，前轮服务窗口内的 50 次分段格式错误此次未出现。时间窗关联不等于共享追踪编号。本轮未触发独立的「仅分段缺少来源」错误提示，不能据此单独验明该提示。两轮的宿主负载和 Agent 具体调用路径不同，不作单因素归因。

17:10:54–59 在性能采样完成后执行[权限对照](agent/permissions.json)，61/61 项通过。规范名和传统名各建独立会话。P1-54 各可见 10、13 个工具，目录分别提示 `data_schema_get`、`lucy_read_source`，三表定义可读。原查询身份各可见 4、5 个工具，目录不提示读取工具，三表定义直调均拒绝。两者均无控制面入口，跨连接读取定义和查询均受拒，前后 8 次合法查询均匹配。6 次可追踪越界调用审计为 denied、not_executed、policy_denied。其余仅记录实际回执。

### 稳定性与存档

[Agent 哨兵](agent/sentinel-summary.json)连续 24 点 PASS，均见 degraded，事件循环最大值 100.073 ms，观测 P99 峰值 49.185 ms。HTTP、登录、重启、连续性异常均 0。[同窗 47 次采样](agent/service-window.json)宿主、卷可用空间最低约 11.81、11.11 GiB，10 核宿主 1 分钟负载 8.67–14.94，启动前同机有其他项目负载。本次未重现上轮事件循环超限，保留上轮失败。不能排除采样间隔内的短暂变化。

本轮已对专属项目执行 Compose down 并保留卷。[固定入口校验](mcp-review.json)记录私有原件与脱敏文件摘要，runner 仅移除本地绝对路径前缀。保留[固定入口脱敏观测](../../evidence/mip-my5mbacx-bci1nh/attempts.redacted.ndjson.gz)、[Agent 脱敏观测](agent/attempts.redacted.ndjson.gz)及[校验清单](SHA256SUMS)，清单以本套件目录为基准。未提交凭证、宿主原始会话、SQL 结果行或完整答案。
