# REQ-0363 语义资产完整性、逐源装载与故障恢复 Plan

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施 Plan / v1.0 |
| 稳定 ID | `REQ-0363` · LUCY-057 |
| 台账号 | 无 |
| 目标版本 | v0.45.1 |
| 需求台 | [事故修复 P0](../backlog/entries/REQ-0363-semantic-source-recovery.md) · [本版追加范围](../backlog/entries/REQ-0363-semantic-source-recovery.md#lucy-057) · 不入既有核心分母 |
| 验收夹具 | [lean](../qa/uat/suites/req0363-semantic-source-recovery/fixtures.md) · 复用已有具名卷，小批量自建隔离数据，专项沿用原档 |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [配对 Spec](../specs/lucy-20261229-semantic-source-recovery-spec.md) · [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §2–5 · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §6 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) · [治理面](../roadmap/lucy-20261209-governance-plane-unified-architecture.md) §2 · [设计系统](../../webui/docs/design-system/README.md) |
| 架构对齐 | MCP §6.3 · AUTH-06 · AUTH-08 · 治理面 §2 · AR-02 · AR-03 · AR-04 · AR-05 · AR-06 |
| 设计章节 | [11 表格](../../webui/docs/design-system/11-components-data-grid.md) · [16 状态](../../webui/docs/design-system/16-patterns-states.md) |
| 状态 | S4.1｜隔离候选已交付，恢复联验 BLOCKED |
| 独立终审 | [终审与复核](../reviews/2026-12-29-req0363-s2-independent-review.md) · 2026-12-29 · 阻断项已闭合 |
| 授权边界 | 2026-12-29 委托人确认 v0.45.1 范围并要求完成独立终审。同日正式授权 S3 开发、全套验收与修复。未授权现场写入、出包或发布。 |
| 配对 Spec | [功能合同](../specs/lucy-20261229-semantic-source-recovery-spec.md) |
| 验收 | [测试套件](../qa/uat/suites/req0363-semantic-source-recovery/suite.md) · SC-01～SC-12 · [BLOCKED](../qa/uat/suites/req0363-semantic-source-recovery/runs/2026-12-30-codex-round2.md) |

## 目标

继承[配对 Spec 的产品取舍](../specs/lucy-20261229-semantic-source-recovery-spec.md#产品取舍)。让一次同步中的单源读回错误可定位、可隔离、可恢复。消费方不改原查询，治理方有正常授权下的修复路径。一个 REQ 单独验收，原六项保持各自出口。

## 开工前置

1. 以 main 上的 v0.45.1 为目标，方案基于 6ea011815。复核并行目录发现、读源和发布协调改动，核对实际候选的 KTX 版本。现场归档 0.44.2 只作事故参照。
2. 设计依据见[独立复核及隔离对照](../reviews/2026-12-29-req0363-s2-independent-review.md)。表键变化的实际写入口待证，按全部写入口对照。S3 首先用实际候选验证 D1～D3 的执行目录切换、读取与编译一致、限源可用、撤权与重启安全。实验只证明设计有可用的输入与检查点。若不能建立上述不变量，停在保护态，退回修订及独立复核，禁止交付不完整分支。
3. 独立终审对照架构框架、0148 保护粒度变更、状态文件兼容、交互六问及回退路径，结论落 reviews 并回链双文档。终审结论已归档。已获开发授权，从最新 origin/main 开独立工作树，PR 回 main。运行验收和发布按各自授权办理。

## 实施顺序与责任

| 顺序 | 责任与落点 | 交付与停止条件 |
|---|---|---|
| 1 复现 | 语义与测试维护者，semantic-execution-defs、semantic-layer、semantic-overlay-lifecycle | 先留失败样本。比较仅改表键、遗留业务文件、有效删除和孤儿删除。区分共同重载失败与单源读回失败。SC-01、06、07 |
| 2 写入保护 | 语义维护者，semantic-assets、semantic-layer、批量和治理写入适配层 | 做入口清单，统一计算拟提交依附关系与反向差异，锁内再核。新增冲突零写入，修复和无关发布通过。SC-02、03 |
| 2a 隔离装载 | 运行时维护者，启动脚本、监督进程、发布镜像与内容块读取 | 按 D3 物化当前提交并核对真实执行目录，验证配置根独立与重合两种布局。保留原非语义资源及权限约束。不得让准备区或重启同步改写当前执行树。SC-05、08、10 |
| 3 持久确认 | 发布维护者，index、semantic-execution-defs、settle、stale-store | 保存待确认和移除集合，沿用协调器和重载预算。逐项记录结果。先启用保守读取，再启用有证据的局部放行。SC-04～07、10 |
| 4 运行裁决 | 问数维护者，publish-authority、detail-grain、read-source-resolution、ACL 与明细缓存 | 共同前提和授权优先。限源判断贯穿读源、聚合与明细。授权和状态无法分辨时保守拒绝，不返回隐藏来源。SC-01、04、05、09、10 |
| 5 修复操作 | 运维维护者，semantic-execution-recover、status 及既有发布记录 | 按当前生效目标归组重验，显式删除走原确认，验证通过后刷新状态。按 D4 为只有问数异常的记录保留只读详情，复用状态和表格规范。SC-08～11 |
| 6 联验 | 测试与版本负责人 | 在集成候选跑原用户路径、故障分支、同卷升级和专项性能，联验原有发现、读源、查询；任一必做失败保留首败，回对应责任项。SC-01～12 |

步骤 2 可先审，步骤 2a～5 作为相互依赖的行为整体验证。不可单独上线放宽门禁的中间提交。D3 涉及运行时启动和多进程协调，按实际差异增加启动、重载和升级门禁，不新增外部命令。保持 REQ-0343 的连接编译边界，遇整连接失败单列结果。

## 验收

- Day-0 优先用 5～10 分钟验证旧门禁升级、局部失败、读源和原查询、删除恢复及越权拒绝。在干净写窗完成一笔加表并确认授权保存，核对进程连续性和写后可用。随后执行全套和[专项 MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md)。
- [测试台](../qa/uat/INDEX.md)分别登记 MCP、API、真实前台浏览器及专项证据。记录导航到主内容可用、操作到结果可见、API 耗时和 MCP 耗时。原请求与改参请求分列。发布候选另做同卷升级和回退演练。
- 代码验收按差异做单元、真实进程、类型、设计系统及治理检查。核对四项必检和 ci-required 的选中项。免检不计实测。运行证据不复用文档检查。

## 浏览器验证

- 路由：/publish/history
- 视口：1440×900
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9
- 证据：[前台浏览器与 API 分列计时](../qa/uat/suites/req0363-semantic-source-recovery/runs/2026-12-29-codex-recovery.md)

## 风险与回退

| 风险 | 控制与决策 |
|---|---|
| 旧版状态缺证据或新记录旧版看不懂 | 采用可选、带版本的扩展，旧读者仍能看到失败及保守门禁。升级前在隔离卷保留配置、发布基线、门禁、操作日志与版本的一致快照。降级前冻结写入，确认旧版能安全读取；有新写入时先对账，不跨代拼接或直接覆盖。 |
| 运行时旧编译被放行、撤权失效、错误扩散、恢复反复失败 | 停止放量，保存现场和首败，按原失败集合恢复保守保护。若需回退，在授权维护窗恢复已验证的版本及匹配状态，再验允许、拒绝、读源、明细、聚合和重启。禁止把强制清除当作回退。 |
| 多个请求重放整批，拖长重载窗 | 去重、冷却、并发互斥、总截止时间，记录读回次数、排队、超时和重载次数。超时项待验，专项出现新增退化即阻断。 |
| 升级时仍有存量孤儿 | 只读列出疑似对象，区分独立源、缺依附、无法读取。五项历史疑似由治理方逐项比对正式定义，所有迁移和删除另走授权。升级不批量改配置。 |

## 完成定义

功能合同、产品侧 UAT、版本取证分别判定。所有必做有同条件正反结果、无未解释的旧口径或权限回退，专项合格并可追溯，才能提交产品侧收口。发布候选须另有版本负责人核对实际提交与镜像、原六项、升级和回退结果。P0 必做项未过时建议暂停该候选升级。没有发布、部署或客户现场写入授权。
