# 语义正式发布后问数面装载新口径 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | 语义正式发布后问数面装载新口径 Plan |
| 文档类型 | Plan |
| 版本 | v0.7 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Grok 4.7 |
| 委托人 | xingchen |
| 基于材料 | [Spec](../specs/lucy-20261201-semantic-publish-execution-reload-spec.md) v0.7；[收口](../reviews/2026-12-02-req0148-s5-closure-record.md) |
| 适用范围 | 功能合同已收口。实施顺序 1–6 完成。≠ 可上线 |
| 输出位置 | docs/plans/lucy-20261201-semantic-publish-execution-reload-plan.md |
| 稳定 ID | REQ-0148 |
| 状态 | S5.func｜v0.7。功能合同已收口（[2026-12-02 收口记录](../reviews/2026-12-02-req0148-s5-closure-record.md)）。实施顺序 1–6 完成；测试台现值 **BLOCKED**（2026-12-02 改判取证缺口，target-3m 原判定 PASS 保留为历史记录；补证复测见 [处置单 §5](../roadmap/lucy-20261206-stalled-intermediate-stage-triage.md)）。≠ 可上线 |
| 授权边界 | 配对 Spec 为 S5。收口后运行代码改动须新授权；本条收口不表示可上线 |

## 目标

正式发布在索引确认之后，自动重载一次执行层，并用内部读回证明独立源文件里的度量定义已经装载。只写在 Schema Manifest 条目里的度量不得确认。失败期间，改过的源不返回旧编译。回执和现有发布页面把索引与问数面分成两件事实。验收只在 `target-3m` 上，用三个角色、三枚 Token 评测。

## 开工前置

- 委托人完成终稿确权，并另发开发授权。两件都未发生之前，停止在本条下改运行代码。
- 准备隔离的 `target-3m` 栈：开跑前检查退出码 0，容器限制为 2 核 / 2Gi。lean 不作为本条环境。
- 从该池已有角色里选定宽角色、窄角色、对照角色，各发一枚 Token。禁止为了好测而换成三用户小 ACL。
- 宽角色用种子里的 `wideRoleId`，窄角色用 `smallRoleId`。被改源用 `t_00021`，未改源用 `t_00001`，反例源用 `t_00022`。没有现成 Agent 时，只给这些既有角色补发 Token，不改表范围，不新建角色。第三枚对照 Token 选不中则整套 `BLOCKED`。
- 被改源的新度量写入独立源文件。反例源只改 Schema Manifest 条目。未改源不写。发布后要能恢复这些 YAML。

## 实施顺序

授权之后才执行。顺序服务于验收，不在本草案里改代码。

1. 给 release 记录增加 `semanticExecutionStatus`。旧记录读作 `unknown`。正式发布在现有 `activationStatus=confirmed` 写入之后把问数面置为 `unconfirmed`，不改确认索引的条件。
2. 确认集按单源度量定义计算，含名字、表达式、过滤和聚合。不用 `changedSources` 整表名单。重载窗从进程重启一直握到内部读回结束，不在现行重载函数返回时放开。预算沿用 P1-69：排空最多 20 秒，整次最多 60 秒。读回不占那 20 秒连接核验，用内部凭据，不走发布者 Token。定义一致且写在独立源文件里才写 `confirmed`，并解除这些源的拦截。60 秒用尽或定义对不上时，先落盘 `failed`、对改过的源武装 `SEMANTIC_EXECUTION_STALE`，再放开未改源。不回滚 YAML。release 记下 `reloadRequestId` 和窗的起止。拦截按每个源最近一次正式发布判定。
3. 终态审计的新摘要带上问数面状态。状态轮询返回该字段和截断标记。
4. 发布工作台最近发布、中栏索引步骤、收尾句和发布记录页都去掉单独的「已生效」。索引已确认只写「索引已生效」。两枚状态使用与 `/admin/agents` 相同的 `StatusPill`。SPX-04 看见该组件之后，Q5 才改为通过。纯描述超过 32 个时显示截断句。不新增导航项。有定义或描述变化的「同步索引并生效」，以及恢复走到索引确认，都进入第 2 步的装载。没有这些变化的重建不重载。
5. 增加只针对一条 `failed` release 的重试。不是 `failed` 返回 `409`。冷却 60 秒未满返回 `429`。在途返回 `already_running` 且不第二次停止。只改 Schema Manifest 的重试保持 `failed`。全局重载路由继续要求所有者。
6. 按 SPX-R0 至 SPX-07 在 `target-3m` 取证。低于该档的结果作废。SPX-01 发布独立源文件。SPX-07 只改 Schema Manifest，不得记成已装载。

## 验收

对照 Spec SC-01 至 SC-07 与 [UAT-SUITE-SEMANTIC-PUBLISH-EXECUTION](../qa/uat/suites/semantic-publish-execution-reload/suite.md)。浏览器耗时与接口耗时分列。确认证据来自内部读回的度量定义。三角色问数证据来自三枚不同 Token 的 MCP，而不是治理面 GET。本 Plan 不改判历史 UAT。

## 浏览器验证

- 路由：/publish/workbench、/publish/history
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14
- 证据：未执行

## 完成定义

Spec 仍为功能合同。SC-01 至 SC-07 都有 `target-3m` 跑次。SPX-01 覆盖新度量和同名改过滤，并同时覆盖三个角色。SPX-02 至少命中一次对得上 `reloadRequestId` 的 503。SPX-05 证明护栏内的重试、失败期间不返回旧数，以及全局重载仍是 403。SPX-07 证明只改 Schema Manifest 的重试到不了已装载。完成定义不等于可上线，也不等于改写 Spec 191 的连接写路径，也不等于 REQ-0149 已经立项实施。

## 风险

- 把连接级 `verified` 当成度量已装载，会在 `ktx.yaml` 没变时误报确认。读回必须看度量定义，不能只看名字。描述已经更新，也不能把只写在 Schema Manifest 里的度量确认成已装载。
- 用 `changedSources` 的整表名单做确认集，会把一份 Schema Manifest 里没改定义的表全部读回。确认集按单源定义差异算。
- 发布锁若握满 60 秒，会挡住下一次发布。装载放在索引确认之后，失败只留下问数面失败，不把索引打回未确认。
- 大容量池上重载会碰到大量在途问数。窗口内必须是可重试拒绝，不能靠事后重试成功把窗外汇报的 503 洗成通过。
- 只用一个管理员 Token 轮流换角色，验不到授权边界。三枚 Token 缺一则整次失败。
