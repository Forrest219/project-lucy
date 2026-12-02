# REQ-0148 语义正式发布后问数面装载新口径

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池条目 |
| 稳定 ID | `REQ-0148` |
| 类型 | 事故修复 |
| 优先级 | P1（不入既有核心分母） |
| 目标版本 | — |
| 授权边界 | 功能合同已收口（2026-12-02）。阶段以 Spec 头部为准（S5）。本条收口不表示可上线。 |

## 来源与背景

2026-12-01 在 ksc 实例上，语义源正式发布回执已经是 `published` 且 `activationStatus=confirmed`，治理面读到新度量，MCP 问数面仍在跑发布前的编译语义，且没有告警。发布号 `rel_20261201_030944_097_2a0b6159`。操作者是 operator 管理员，手动重载执行层返回 `403 OWNER_REQUIRED`。

Spec 191 §1.1 把语义层写成实时读盘、内容资产不需要重载。P1-69 把「上传 Manifest 自动重启 KTX」写成本轮不新增。这次实测打的是正式发布终态，不是草稿上传。

错题 [2026-12-01 lean 漏测](../../lessons/2026-12-01-lean-uat-missed-scale-process-stall.md) 要求：主路径上会牵动执行层重载的修复，不得用 lean 小样本收口。

## 期望方向

- 正式发布在索引与 field-exposure 激活成功后，由系统自动重载一次执行层。确认看内部读回的度量定义（名字、表达式、过滤、聚合），定义必须写在独立源文件里。只写在 Schema Manifest 条目里的度量不得确认。失败期间，这次定义有变的源不返回旧编译。
- `activationStatus` 继续只表示索引与 field-exposure 代次。问数面另用 `semanticExecutionStatus`。未确认前，界面不得把「已生效」说成问数面已经换口径。
- 重载复用 Spec 191 通道和 P1-69 的排空与 60 秒截止。失败不回滚已发布 YAML。
- 全局重载接口仍只有所有者可调用。发布失败后的重试只针对这一条 release，发布管理员可以发起。
- 验收必须在 `target-3m` 大容量池上，用至少三个不同角色、三枚不同 Token 的 Agent 评测。lean 通过不计。

## 边界与关联

- 不改 Spec 191 的连接写路径出口，不改 P1-15 已收口范围。
- 不改 L25-15 的 `activationStatus` 与恢复日志。
- 不改 REQ-0133 策略快照指纹。
- 不改 KTX 编译规则，不在发布时自动展开独立源文件。Schema Manifest 条目内度量进不了问数编译，另记 [REQ-0149](REQ-0149-manifest-measures-execution-boundary.md)。
- 不处理 `rel_20261201_041956_406_bf17834a` 那种底稿取错造成的描述回退。
- 不把草稿校验、普通上传或目录刷新变成自动重启。
- 验证对齐本机 Docker `target-3m`。客户现场拓扑与 Helm 交付不在本条。
- 导航信息架构不改。
- [常青需求池](../README.md)
- [Spec](../../specs/lucy-20261201-semantic-publish-execution-reload-spec.md)（**S5**｜v0.7）· [Plan](../../plans/lucy-20261201-semantic-publish-execution-reload-plan.md) · [UAT](../../qa/uat/suites/semantic-publish-execution-reload/suite.md)（**PASS**）· [收口](../../reviews/2026-12-02-req0148-s5-closure-record.md)
