# REQ-0375 独立 CR 与证据签署

2027-01-01 · Codex · [B0](b0.md) → [验收](report.md) · 结论 **PASS**，未发现阻断 v0.6 功能出口的缺陷。

## 复现与改动

Claude Code 使用 DeepSeek-Flash。仅变更 webui/server/ops/authoring-engine.ts 与同目录 __tests__/authoring-engine.test.ts。以原请求作对照，未改提示、权限或发布链路。

1. host/confirm-ok1 中 Claude 两次把完整比率和“退款率分母为实收分汇总”一并传入。原实现把说明另建指标并报缺分母。firstdenom 的两组请求各自仅去掉说明即 ready。uat15 和 uat16 的 finaldenom 逐条原样重放均 ready，删除说明结果相同，真正占位均报 MISSING_DENOMINATOR_DEFINITION。复核 extractMetricSpecs 将说明延迟到识别完声明后绑定，compileMetrics 核对公式分母列，未匹配、占位或冲突均不能凭说明取得通过。
2. c15/blind15 原样误报 MISSING_FIELD，且把粒度后面的票号释义派生为求和。去掉 definition 后通过，替换为矛盾的退款合计又错误放行。c16/blindcontrol 三次依次 ready、ready、needs_input。复核 definitionClauseSubject、分子括号与减法优先级、货币单位和公式去重。原测试要求同一业务名的异式同时存在，本次改为保留显式原式、阻断矛盾声明，符合 SC-03。反转分子分母、附加系数、不同来源分别验证，异名对照保留。不承诺任意 SQL 语义等价。
3. 仅材料编译路径改变。未改作者制品、授权、事务、工作池、投影、控制通道、终态和审计接口。独立运行相关 Vitest 19 文件 231/231、webui typecheck 均通过。uat15 过渡结果 225/225。两个阶段生产文件及测试文件字节均与对应镜像构建输入核对。

## 复用与边界

[checks](checks.json) 中 reuse 以原身份和 profile 在 uat16 重放 27 个会话的 33 次准备，不重放提交。27 次 ready 仍 ready，四次缺项转 ready（A+ 一次、原分母两次、票据一次），两次真正缺分母仍补问。A+ 和取消各有中间候选变化，原会话实际用于预览的末次公式均保持。无预置的两次 B 探针只有行数，不计通过。按原读回字节预置后逐字核对，另开两个真实会话通过。两端先试新增被同名保护拦截，自动转原件复核，未向用户索要材料。Claude 首次还把含“100 得元”的说明报为缺分母，同一次会话自动恢复，保留该提示局限，未把首次 create 计作成功。

签署复用 [B0 原清单](b0.md) 中与材料编译无关的已通过断言，以及 uat13、15 的实际事务、取消、编辑、原题与拒绝恢复。uat16 重新验证两类缺陷、盲测、B 和性能。B3 并发原判要求顶层 isError，复核实际 operation_state=failed、逐项 persisted=false、effect_phase=none、原件外改明示、数据库一次失败。清理时回写备份后哈希吻合，仅作为夹具恢复证明。客户端需检查操作终态。

预检审计复核见 authoring-prepare.ts 1951、2218、2346 与 ops-batch.ts 507。制品预检失败没有调度步骤，直接预览显式回落 v1。历史四个未关联回执与本次 extra/new1 两个均不得计作作者执行。stage/warm、warm2 为观察钩子启动失败，零检查，不计通过。逐条核对本轮带请求号的其余回执均能关联，所有 passed 步骤检查数大于零。旧审计写失败、缺行时 v2 拒绝仍有效。按实际执行步骤判定，无缺证自动成功。
