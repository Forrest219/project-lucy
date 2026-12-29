# REQ-0252 MCP 目录补修 Plan

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施 Plan / v1.0 |
| 稳定 ID | `REQ-0252` |
| 台账号 | 无 |
| 目标版本 | [v0.45.1](../releases/v0.45.1-scope.md) · 仅目录补修 |
| 需求台 | [REQ-0252](../backlog/entries/REQ-0252-mcp-tool-registry-and-compatibility.md) · 沿用 P0 |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [配对 Spec](../specs/lucy-20261229-catalog-filter-and-cursor-spec.md) · [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §2～4 · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §6 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) §4、§6、§8 |
| 架构对齐 | MCP §6.3 · ADJ-004 · ADJ-005 · AR-02 · AR-05 · AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 |
| 状态 | S4.1｜UAT 进行中，首败已复测，必测项部分阻塞 |
| 独立终审 | [目录补修终审与阻断项复核](../reviews/2026-12-29-req0252-catalog-v0451-s2-independent-review.md) · 2026-12-29 |
| 授权边界 | 2026-12-29 委托人授权启动 v0.45.1 第一批 REQ-0252，仅限目录参数声明、授权筛选及游标分页。原 S5 及历史验收记录保持不变。同日追加授权推进至 S4，限本项运行验收、合同内整改及复验，不含其他需求或发布。 |
| 原版基线 | [原 Spec v1.0](../specs/lucy-20261212-mcp-tool-registry-and-compatibility-spec.md) §2.2 · [原 S5 收口记录](../reviews/2026-12-19-tier2-mcp-suite-s5-closure-record.md) · 原跑次结论保留 |
| 验收夹具 | [夹具](../qa/uat/suites/req0252-catalog-filter-and-cursor/fixtures.md) · lean 小批量自建，万表用 target-10k 复用已有卷，先 check |
| 配对 Spec | [目录补修 Spec](../specs/lucy-20261229-catalog-filter-and-cursor-spec.md) |
| 验收 | [目录补修套件](../qa/uat/suites/req0252-catalog-filter-and-cursor/suite.md) · SC-01～12 · BLOCKED · [第一批跑次](../qa/uat/suites/req0252-catalog-filter-and-cursor/runs/2026-12-29-codex-batch1-s4.md) · [V0 复验](../qa/uat/suites/req0252-catalog-filter-and-cursor/runs/2026-12-29-codex-v0-recheck.md) · [边界补测](../qa/uat/suites/req0252-catalog-filter-and-cursor/runs/2026-12-29-codex-boundary.md) · [交接复核](../reviews/2026-12-29-req0252-v0-independent-review.md) |

## 目标

按配对 Spec 的产品取舍补齐 `data_catalog_list` 的声明、授权筛选及连续分页。以同一授权真值证明三个环节同时有效，为 [0357](lucy-20261229-business-source-discovery-plan.md) 提供可复用的页边界。保留旧版合同和历史结论，不把其他差异并入本计划。

## 开工前置

1. 复用[差异复核](../reviews/2026-12-29-req0252-catalog-contract-gap-review.md)与[专题前置](../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#catalog-prereq)。按本次终审冻结的范围、页长、关键词匹配、游标失效恢复、旧角色资格及拒绝顺序复核目标基线。
2. v0.45.1 已开线。本次目录补修开发授权已获得，运行验收已获授权。不得沿用原版授权扩大范围。
3. 获授权后先保存基线原题和合法参数对照。若目标基线已满足某项，只补缺失证据。原词 keyword 的客户端拒绝不能作为合法 query 的回归断言。

## 实施顺序（第一批）

| 顺序与责任 | 改动边界与先行失败断言 | 对应判据 |
|---|---|---|
| 1 · 代理协议 | 核对 [注册表](../../webui/server/mcp/tool-registry.ts)、[声明投影](../../webui/server/mcp/tool-profile.ts)和[工具构造](../../webui/server/proxy/mcp-proxy.ts)。用真实 tools/list 声明校验候选请求，覆盖连接别名锁和控制键冲突。放宽声明不能单独交付 | SC-01～03、08 |
| 2 · 目录与授权 | 以 [ACL](../../webui/server/proxy/acl.ts) 为可见性依据，对照同名跨连接、不可见、描述截断前命中、关闭缓存及空集。统一在描述分配前过滤，避免先截页再过滤。发现权不派生读权或查数权 | SC-02、04～05、08～09 |
| 3 · 分页与缓存 | 核对[目录缓存](../../webui/server/proxy/catalog-cache.ts)的快照、调用主体和权限生效代次。先验证真实续页、重放、失效和撤权，再实现最小改动。复用既有容量与发送屏障。不得把请求原文和游标写入日志，不按页复制整库快照 | SC-06～09、11 |
| 4 · 回归与交接 | 回归空参目录、旧客户端、指定来源直查和原始 Comate 任务。保留 [030-023](../specs/lucy-20261107-catalog-business-semantics-spec.md) 空参顺序。把匹配集及逐页证据交给 0357，不预改其展示顺序 | SC-01、10～12 |

## 实施可行性与约束

- **分支授权（SC-02、08、09）。** 现有 effectivePermissions 汇总了工具与来源，不能由汇总值反推角色关系。在 [ACL 编译](../../webui/server/proxy/acl.ts)仍能识别各角色的 metaTools、来源选择及连接时，提取同分支可发现范围，随已提交的策略代次读取。裁剪后按完整标识合并，保留个人限制、禁用和就绪判定。旧式单一授权按原边界处理，不改查数的行域合成。禁止每次请求重编策略或按角色复制全部描述。
- **分派（SC-01～03、06～08）。** 在 [代理](../../webui/server/proxy/mcp-proxy.ts)对照实际授权解析视图，再做参数诊断，覆盖翻译层提前拒绝的路径。connectionList 是独立分支，在可见列表上限定连接、匹配标识、排序、取页，同页生成 connections 与 items，不调用来源构建。来源路径同时覆盖 cachedLucyCatalog、关缓存及 kxCatalog，合法旧入口保留。读资格与查资格各自判定。
- **匹配和交接（SC-04～06、10、12）。** 复用[可信绑定判定](../../webui/server/proxy/source-descriptions.ts)，在 assembleSourceEntry 消耗预算前取可见描述。将规范条件传到实际构建，缓存命中和未命中使用同一分页语义。仅为本页重建示例与建议。先固化页边界，再按默认顺序分配描述，给 0357 留出页内分配位置，不新增对外字段传送完整定义。
- **续页与失效（SC-06～09、11）。** 两视图复用游标校验。采用有界服务端不透明引用，记录主体、权限代次、视图与条件摘要、页长、目录版本、下一位置和到期时刻，不保存整页。固定有效期内重放不推进位置。进入验收前登记期限、容量与可达实例范围。过期、淘汰、重启丢失或代次不符按合同拒绝并允许从首页恢复。正常路由必须能连续取页，不能假定每次命中同一进程。页缓存仅复用授权内成员及展示数据，按请求签发续页值，关闭结果缓存时续页仍可用。失效校验和发送前复核包含定义、授权及连接就绪变化。复核失败不回填旧结果。
- **双路径负验（SC-01、03、08）。** 严格客户端先验声明，协议测试客户端单独送达负例。按请求标识核对本地拒绝、网关拒绝及合法纠正，后者必须回到严格客户端。详见[测试顺序](../qa/uat/suites/req0252-catalog-filter-and-cursor/suite.md)。

## S3 实现记录

[游标存储](../../webui/server/proxy/catalog-page.ts)使用项目目录下的 `.ktx-ui/catalog-pages.sqlite`。每个续页值自签发起有效 5 分钟，最多保留 4096 条，超限按写入顺序淘汰。只保存随机引用、绑定摘要、下一位置和到期时间。定向请求重建授权页，关闭目录结果缓存仍可续页。存储不可用时返回读取失败。

共享该文件、具备相同授权和目录代次、排序环境一致的实例可复用引用。不同文件或代次不一致时须从首页恢复。多实例实际路由、万表开销、撤权时序和严格客户端仍待专项验收。

## 验收

- 代码生效后首轮 Day-0 约 5～10 分钟，走真实声明、相斥词、两页、限权与直查。首败留证。通过后再跑全套与万表臂。按[用例](../qa/uat/suites/req0252-catalog-filter-and-cursor/cases.md)逐条对齐提交、身份、快照、页标识、审计及预期差集。
- 由于涉及共享目录缓存、权限和跨请求续页，登记 `mip linked`。按[专项 MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md)完成受影响的目录／发现、查询与续查对照。原有暂停安排仍有效，缺强制实测须保留阻断，不可仅凭局部单测放行。
- 测试人员分别核对协议可提交、实际结果与宿主可见性。历史跑次、离线函数、其他身份或 0357 的演示不得代替本套件。

## 完成定义

三项均有独立判据和同链实测。SC-01～12 无未闭合阻断，提交覆盖矩阵、差异归因、恢复证据与 MIP 引用，更新新套件跑次、测试台、开发台和需求台。解除下游前置须复核[专题 V0](../design/design-2026-12-29-agent-inquiry-discovery-and-evidence.md#catalog-prereq)，不能替 0357 判通过。历史 S5 及原套件记录不改写。

## 风险与回退

出现授权泄露、游标串页、冷暖不一致、静默回全量、预算放大或合法主路径受阻时停止交接。按同一变更单元回退声明、执行及分页，失效不兼容的缓存和游标，复测空参、旧名、单源直查与拒绝。回退后恢复“前置未满足”结论，保留失败记录。
