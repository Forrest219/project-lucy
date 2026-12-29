# REQ-0252 MCP 目录补修 Plan

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施 Plan / v0.1-draft |
| 稳定 ID | `REQ-0252` |
| 台账号 | 无 |
| 目标版本 | [v0.45.1](../releases/v0.45.1-scope.md) · 仅目录补修 |
| 需求台 | [REQ-0252](../backlog/entries/REQ-0252-mcp-tool-registry-and-compatibility.md) · 沿用 P0 |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [配对 Spec](../specs/lucy-20261229-catalog-filter-and-cursor-spec.md) · [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §2～4 · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §6 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) §4、§6、§8 |
| 架构对齐 | MCP §6.3 · ADJ-004 · ADJ-005 · AR-02 · AR-05 · AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 |
| 状态 | S1｜目录补修草案，待独立终审与终稿确权，未获开发授权 |
| 授权边界 | 2026-12-29 委托人指定三项纳入 v0.45.1，仅编制合同、计划与验收套件。原版授权不沿用，暂不开发或执行 UAT。 |
| 原版基线 | [原 Spec v1.0](../specs/lucy-20261212-mcp-tool-registry-and-compatibility-spec.md) §2.2 · [原 S5 收口记录](../reviews/2026-12-19-tier2-mcp-suite-s5-closure-record.md) · 原跑次结论保留 |
| 验收夹具 | [夹具](../qa/uat/suites/req0252-catalog-filter-and-cursor/fixtures.md) · lean 小批量自建，万表用 target-10k 复用已有卷，先 check |
| 配对 Spec | [目录补修 Spec](../specs/lucy-20261229-catalog-filter-and-cursor-spec.md) |
| 验收 | [目录补修套件](../qa/uat/suites/req0252-catalog-filter-and-cursor/suite.md) · SC-01～12 · NOT RUN |

## 目标

按配对 Spec 的产品取舍补齐 `data_catalog_list` 的声明、授权筛选及连续分页。以同一授权真值证明三个环节同时有效，为 [0357](lucy-20261229-business-source-discovery-plan.md) 提供可复用的页边界。保留旧版合同和历史结论，不把其他差异并入本计划。

## 开工前置

1. 复用[差异复核](../reviews/2026-12-29-req0252-catalog-contract-gap-review.md)与[专题前置](../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#catalog-prereq)。独立终审确认默认范围、页长、关键词匹配、游标生命周期及失效恢复、旧角色资格和可观察错误。评审结论落 docs/reviews/ 并双向回链。
2. 终稿确权后仍须委托人另行授权开发，核对版本线和切版状态。当前没有实现或运行验收授权。不得依赖原版开发授权启动本计划。
3. 获授权后先保存基线原题和合法参数对照。若目标基线已满足某项，只补缺失证据。原词 keyword 的客户端拒绝不能作为合法 query 的回归断言。

## 实施顺序（获授权后）

| 顺序与责任 | 改动边界与先行失败断言 | 对应判据 |
|---|---|---|
| 1 · 代理协议 | 核对 [注册表](../../webui/server/mcp/tool-registry.ts)、[声明投影](../../webui/server/mcp/tool-profile.ts)和[工具构造](../../webui/server/proxy/mcp-proxy.ts)。用真实 tools/list 声明校验候选请求，覆盖连接别名锁和控制键冲突。放宽声明不能单独交付 | SC-01～03、08 |
| 2 · 目录与授权 | 以 [ACL](../../webui/server/proxy/acl.ts) 为可见性依据，对照同名跨连接、不可见、描述截断前命中、关闭缓存及空集。统一在描述分配前过滤，避免先截页再过滤。发现权不派生读权或查数权 | SC-02、04～05、08～09 |
| 3 · 分页与缓存 | 核对[目录缓存](../../webui/server/proxy/catalog-cache.ts)的快照、调用主体和权限生效代次。先验证真实续页、重放、失效和撤权，再实现最小改动。复用既有容量与发送屏障。不得把请求原文和游标写入日志，不按页复制整库快照 | SC-06～09、11 |
| 4 · 回归与交接 | 回归空参目录、旧客户端、指定来源直查和原始 Comate 任务。保留 [030-023](../specs/lucy-20261107-catalog-business-semantics-spec.md) 空参顺序。把匹配集及逐页证据交给 0357，不预改其展示顺序 | SC-01、10～12 |

## 验收

- 代码生效后首轮 Day-0 约 5～10 分钟，走真实声明、相斥词、两页、限权与直查。首败留证。通过后再跑全套与万表臂。按[用例](../qa/uat/suites/req0252-catalog-filter-and-cursor/cases.md)逐条对齐提交、身份、快照、页标识、审计及预期差集。
- 由于涉及共享目录缓存、权限和跨请求续页，登记 `mip linked`。按[专项 MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md)完成受影响的目录／发现、查询与续查对照。原有暂停安排仍有效，缺强制实测须保留阻断，不可仅凭局部单测放行。
- 测试人员分别核对协议可提交、实际结果与宿主可见性。历史跑次、离线函数、其他身份或 0357 的演示不得代替本套件。

## 完成定义

三项均有独立判据和同链实测。SC-01～12 无未闭合阻断，提交覆盖矩阵、差异归因、恢复证据与 MIP 引用，更新新套件跑次、测试台、开发台和需求台。解除下游前置须复核[专题 V0](../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#catalog-prereq)，不能替 0357 判通过。历史 S5 及原套件记录不改写。

## 风险与回退

出现授权泄露、游标串页、冷暖不一致、静默回全量、预算放大或合法主路径受阻时停止交接。按同一变更单元回退声明、执行及分页，失效不兼容的缓存和游标，复测空参、旧名、单源直查与拒绝。回退后恢复“前置未满足”结论，保留失败记录。
