# UAT-MIP · P1-54 只读角色校准与查询权限负控

## 验收范围

本地运行经明确批准的 P1-54 隔离夹具校准。实测保留 [P1-54 题库](../../../../../../../scripts/e2e/contracts/mcp-upgrade-journeys.yaml)、原 PR 预算、题量、受控 Claude Code 版本及模型，另外记录两种角色的实际工具授权。**本次显式启用了非默认夹具**。本报告可用于[功能验收的 mip linked 关联](../../../../CONVENTIONS.md#L34)，不替代各功能套件自身的验收。[风险 PR 门禁](../../../../../../governance/test-layers-and-release-gates.md#L358)对固定入口实测作单独判定。本轮没有运行远端 CI、nightly 或 release，未更改已接受基线或申请豁免。

### 保留校验阻断

[首窗记录](preflight-blocked.json)对应 `9f9e95c4b6e59561c1194c37f9e6589cfd8512eb`，项目 `lucy-ops-accept-mip1227d`。16:33:17 开始的 seed 在写入新身份前报 `P1-54 source profile or demo role drift`。该窗口 **BLOCKED**，R0 未执行，固定 MCP 与 Agent 均零样本。已下线保卷，后续使用全新项目。

题库与配置合同指纹匹配。只提取临时 YAML 的目标角色段对照，发现 [demo 启动脚本](../../../../../../../scripts/runtime/docker-entrypoint.sh#L343)在模板 10 个工具之前依序加入 `lucy_skill_search` 和 `lucy_skill_read`。两者分别是 [Skill 检索和读取的既有别名](../../../../../../../webui/server/mcp/tool-registry.ts#L350)，移除这两个前缀后角色整体与模板完全一致。新候选的[校验器](../../../../../../../scripts/uat/lib/p154-readonly.mjs)只接受原模板或此前缀加原模板，另以实际工具列表计算补充指纹。

### 新候选与身份

- 2026-12-27，北京时间。干净提交 `04569b3934c3003c3e5d0aa537e11756fa38b556`，Lucy 镜像 `sha256:16746430c5c33ff1cf09fc6d46940f69e9c197bfc8186e08c93ca5af21325dc5`，MySQL 8.4 镜像 `sha256:40cbe63f35f4ebcf8261d4bf3eceabce8a7d0043fef38b36315206a0c91a60ea`。独立 Compose 项目 `lucy-ops-accept-mip1227e`、新卷、专属回环端口 55545／57945／53545，服务构建提交与运行镜像均按原值复核。
- 采用 demo Compose 和 MIP 容量配置 50／50／50／64，保留 `LUCY_WEBUI_TEST_PROFILE=1`，未开启在线冻结。16:35:41 开始一次 `node scripts/uat/mcp-inquiry-performance-uat.mjs seed --trigger pr --lite`，显式设置项目名、`UAT_COMPAT_P154_READONLY=1` 与仓外权限 0600 的令牌文件。12 个测试身份与 12 个夹具角色校验合格。R0 已知正常销售额与未知连接拒绝均通过。
- 题库中的只读用户绑定到 `uat_compat_p154_readonly`，角色为已有的 `demo_readonly`。原来的 `uat_compat_demo_readonly` 保留在 `uat_compat_readonly_mysql`，工具仍为原五项。两者只覆盖 demo-mysql 的三张 Superstore 表，凭据独立生成。各自的权限核验不进入性能样本。
- 本轮补充指纹 `sha256:b19cddc6c0e71591e6f40a5227dc1f6902bc6049260eae5064f85dbe02e57f6e` 与题库原配置指纹分列。保留[上次仅具查询权限的实际未答](../2026-12-27-ops-perf-next/report.md)、[重启异常](../2026-12-27-ops-perf/report.md)及[更早的性能失败](../2026-12-27-ops-unified/report.md)。候选和实际角色均发生变化，不合并样本，不作单因素归因。

## 实测结论

固定入口 340/340 符合预期，状态 **SEED_ONLY**。Claude 原判 **BLOCKED**，稳定性单独 **FAIL**。同一候选上，校准后的身份能按权限读取来源定义，但普通销售额和月度追问仍出现未答。未将此跑次登记为双轨 PASS。

### 固定 MCP 与身份对照

- 16:35:41–16:39:21 运行 [mip-my5lg2g2-it2p31](../../evidence/mip-my5lg2g2-it2p31/runner.json)。17 组各 20 次，220 次允许、120 次拒绝，[120 对合法反向样本](../../evidence/mip-my5lg2g2-it2p31/negative-controls.json)逐一双向匹配。没有已接受基线。[D16 的未知关联拒绝配对合法查询](mcp-window.json)首个正确结果 P95 为 714.500 ms，最大 718.137 ms，P95 预算 5,000 ms。[哨兵](../../evidence/mip-my5lg2g2-it2p31/sentinel.json)连续 14 点 PASS，均见 degraded，事件循环最大值 90.046 ms，观测 P99 峰值 50.987 ms。
- [身份与候选对账](agent/pair-check.json)核对服务端、客户端、固定入口与 Agent 用同一提交和镜像。相对前轮，题集、合同、夹具、预算、配置、环境指纹以及运行与校验脚本保持一致。单列非默认角色差异。未复用前轮凭证。
- 16:49:21–30 在双轨结束后执行[真实权限对照](agent/permissions.json)，61/61 项通过。规范名和传统名各建独立会话。P1-54 各可见 10 和 13 个工具，目录按会话分别指向 `data_schema_get` 与 `lucy_read_source`，三表定义可读。原查询角色各可见 4 和 5 个工具，目录不提示读取工具，三表定义直调均拒绝。两身份均看不到控制面，跨连接读定义与查数均拒绝，前后合法销售额查询 8/8 匹配。6 次有追踪编号的越界调用审计均为 denied、not_executed、policy_denied。其余仅记录实收拒绝，不推定存在服务审计。卷内实际绑定重算与 seed 补充指纹相符。

### Claude Code 真 Agent

16:39:23–16:49:19，同栈同身份运行 [du-f6f28f2f-ec6e-450c-8581-e9b31224744d](agent/overview.json)。[计划与模型](agent/plan.json)为 Claude Code 2.1.346、DeepSeek-Flash，严格限定该栈的 MCP 和合成题。15 个会话，33 轮均接通并收到文字回复，宿主失败 0。原判正确 7/15 个会话、19/33 轮，14 轮 unknown。[五组均因证据不足被阻断](agent/summary.json)，保留 D21⑤ 原因。[校验与复算](agent/validation.json)一致。Agent schema 通过，额外套用固定 MCP 校验器提示缺少 serverDurationMs 和 journeyMs，不补造字段。

| 场景 | 可计时会话 | 原正确轮次 | 合格样本中位数 / 预算（ms） | 最慢单轮（ms） |
|---|---:|---:|---:|---:|
| 简单 | 2/3 | 2/3 | 8,100 / 30,000 | 12,746 |
| 月度追问 | 0/3 | 0/9 | 未评 / 30,000 | 16,021 |
| 区域追问 | 2/3 | 8/9 | 8,111 / 30,000 | 40,193 |
| 关联追问 | 1/3 | 7/9 | 17,984 / 60,000 | 35,560 |
| 关联 | 2/3 | 2/3 | 36,214 / 60,000 | 39,250 |

[时长明细](agent/timings.json)按原始合格样本计算中位数。四组中位数在预算内，月度追问无合格样本。无单轮超过 120 秒。首字 33 个观测中 17 个超过 10 秒，最大 38,332 ms。每组仅 3 个计划样本，不作正式 Agent P95 判定。

### 对账与失败定位

按答案摘要从同次会话关联调用与结果，使用候选的 demo 初始化 SQL 在独立内存数据库复算。保留[原判](agent/oracle.ndjson)、[逐轮核对](agent/turnchecks.json)和补充证据，未重问或覆盖判词。

1. [工具投影](agent/projection.json)与[回执次序](agent/schema-observations.json)显示 15 次目录均提示规范读取工具，24 次定义调用成功。15 次定义列出分段短名，未出现完整来源加分段名。187 个工具回执中 62 个错误。[按提示分类](agent/error-classes.json)有 50 次失败原因未确认、7 次明细定义或代次不可证、4 次改用授权来源、1 次请求条件不完整。[审计](agent/trace-checks.json)匹配 58 个追踪摘要，57 次 upstream_failed、1 次 client_schema_failure。
2. [宿主查询窗口](agent/query-windows.json)记录 125 次查询，55 次传裸分段均失败，16 次传完整分段均成功。[服务日志](agent/service-segments.json)仅取 Agent 窗口内 113 次 sl_query，63 次无错、50 次明确报 `Query-time segment 'active_rows' must be a dotted 'source.segment_name' reference.`。用分段形态和 45 ms 容差，111 次能在宿主窗口内唯一匹配，包括全部 50 次分段错误，其宿主提示均为原样重试。匹配依赖时间窗，不推断其余未匹配调用。简单第 2 个会话与月度追问全 9 轮共有 21 次此类回执、10 轮实质未答。
3. 区域追问第 2 个会话末轮按百分数显示 1 位小数。[复核四行](agent/row-checks.json)的标签、百分号与总利润除以总销售额，四舍五入均匹配。关联追问第 1、3 个会话末轮将四名负责人的区域和金额分开展示。[按同一负责人或区域配对](agent/linked-rows.json)均与回执、独立 SQL 匹配，已观察订单号与区域两条声明关联键。以上 3 轮内容可核实，原判仍为 unknown。
4. [独立关联题](agent/join-receipts.json)第 2 个会话的负责人聚合传裸分段失败，随后仅得到订单汇总和分区销售额，5 次负责人明细读取被拒，未答全。第 3 个会话另有 2 次同类拒绝，之后按声明区域键双维度双指标聚合，负责人及金额四行相符。第 1 个会话使用两份聚合按区域匹配，未见跨表 SQL。这 7 次拒绝均为人员表零度量、1–3 个维度的请求，对应[明细定义或执行代次不可证明](../../../../../../../webui/server/proxy/mcp-proxy.ts#L3465)，不据此推断原因或放宽明细权限。

### 稳定性与存档

[Agent 哨兵](agent/sentinel-summary.json)连续 40 点均见 degraded，HTTP、登录、重启和连续性异常均 0，P99 峰值 54.952 ms。16:44:25–16:45:55 的 7 个滚动观测均为 1,191.182 ms，超过 1,000 ms，不能视为七次独立卡顿。[同进程诊断](agent/causal.json)在 16:44:13 记录一次 1,095 ms 停顿，有两个在途请求。10 核宿主[同期负载与磁盘](agent/service-window.json)共 56 次取样，1 分钟负载范围 8.56–18.96，16:44:26 为 16.05，其他项目亦有运行负载。宿主和卷可用空间最低约 6.09 和 5.18 GiB。上述观测仅供时间对照，未确定唯一原因，也未豁免失败。

已对当次项目执行 Compose down 并保留卷。[固定入口核验](mcp-review.json)记录私有原件与脱敏派生摘要，runner 仅去除本地绝对路径前缀。公开保留[固定入口脱敏观测](../../evidence/mip-my5lg2g2-it2p31/attempts.redacted.ndjson.gz)、[Agent 脱敏观测](agent/attempts.redacted.ndjson.gz)及[文件校验清单](SHA256SUMS)。清单以本套件目录为基准。未提交凭证、宿主原始会话、SQL 结果行或完整答案。
