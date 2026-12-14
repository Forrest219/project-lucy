# 原始明细来源路由修复实施 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 | 功能实施 Plan |
| 版本 | v1.2 / 2026-12-12 |
| 状态 | S5｜PASS WITH GAP。Q08／Q13／FE-09 真实 MCP 保留重复与 NULL；API-15 35 列保留字明细可执行；API-20 16 列明细与取全首页取得；4 来源、四视图发布与完整取全为 gap。收口记录见 [2026-12-13-req0255-0256-s5-closure-record.md](../reviews/2026-12-13-req0255-0256-s5-closure-record.md)。 |
| 需求／Spec | REQ-0255 · [Spec](../specs/lucy-20261212-plain-detail-source-routing-spec.md) |
| 总 Plan | [分区明细三线优化](lucy-20261212-partition-detail-three-track-remediation-plan.md) |
| 授权边界 | 委托人 2026-12-12 授权三线并行实施；本条经本会话 Codex 统筹终审后实施。仅 Lucy 路由及定向工程验证；续轮按委托人继续优化授权推进，镜像／本地环境／整批 UAT 由统筹串行管理，不写客户生效配置。 |
| 验收 | [三线联合套件](../qa/uat/suites/partition-detail-three-track/suite.md)内 REQ-0255 SC-01–07 **PASS WITH GAP**；[2026-12-13 S5 重建跑次](../qa/uat/suites/partition-detail-three-track/runs/2026-12-13-s5-rebuild/report.md)；[原 Hive 历史](../qa/uat/suites/hive-partition-upgrade/suite.md)结果保留。 |

## 目标

让已发布、获授权的同 Catalog 跨 schema 和显式原生 Doris 普通明细，复用现有受控 AST 读取路径，保留原始重复／NULL 并正确引用合法字段，不改变聚合及其他引擎的支持范围。续轮让已满足既有固定读资格的 external Catalog 取全支持同 Catalog 跨默认 schema；不扩取全状态机、支持引擎或资产资格。

## 开工前置

需求登记、Spec 终审及用户三线授权由统筹核对；读取失败证据、治理及四画像，确认产品文件独占范围。发布、ACL、行策略、租约和凭据路径约束是不可删除的前置条件。以已提交 `5b6d0237` 为症状基线，不覆盖原失败。

## 实施

1. 复核并冻结原生 Doris 与外部 Catalog 兼容的路由表；先确认来源、启用集合和真实引擎边界，再改运行代码。
2. 抽取可单测的来源路由，接入 `readPublishedDorisDetail`，复用已有 AST／标识符引用／强制谓词／租约读取器。避免修改公共目录解析器和取全状态机，控制变更面。
3. 续轮经统筹审阅 GO 后，仅在 `detail-fetch-source.ts` 复用已验证来源路由，要求 external Catalog、精确已启用物理源和 canonical schema 一致；保留原固定读资格与安全链。仅在解析器 physical_source_invalid 或已证明的完整身份 2↔3 段 source_not_enabled 表示假阴性时，保留旧默认 schema 的合法 Unicode／一层完整反引号及完整 Catalog 身份兼容；两段只补已验证 Catalog，三段必须同 Catalog，逐段精确匹配 enabled 源。不能绕过真实未启用／跨 Catalog／引擎协议拒绝，不作短表名匹配，也不扩到这类兼容来源的跨 schema。新增独立取全路由回归，覆盖 SC-07 的同 schema／跨 schema 正控及来源、资格、授权失效负控。
4. 增加来源路由正负例，以及编译＋读取回归；定向验证 Q08／Q13／FE-09／API-15 对应触发条件。运行相关现有测试与类型检查，记录实际结果及失败。
5. 由统筹复核 diff、测试和共享文件归属；本阶段不构建／升级 Lucy 镜像，不运行整套 UAT，不写客户生效配置，不把工程检查标为功能收口。
6. 三线就绪后，按总 Plan 统一镜像升级；先 Day-0 核心失败探针，再跑原 47＋20，并补适用性能／故障臂。

最低充分档 lean，复用 named volume；工程测试不启 Docker，后续会话显式 Compose 项目并 down 保卷。产品文件由产品 Agent 独占；`package.json`、总账、测试注册与公共索引由统筹维护。

## 验收与完成定义

本阶段交付可复核实现、定向测试结果和类型检查，不把它们标为 SC 运行验收 PASS 或 S5。最终功能出口仍需新候选真实纯 MCP／独立数据库对账及有效拒绝对照，按 Spec SC-01–07 判断；发布另外消费原 checklist，任一未通过项须保留。

## 风险与回退

原生引擎识别过宽会误接管普通 MySQL，跨 Catalog 解析过宽会越过连接范围，故采用显式引擎／旧 Catalog 兼容二分与精确来源启用检查。接管后失败不退回分组成功；不接管复杂语义仍保留原规划。出现回归时撤回本次 Lucy 模块与调用改动，保留既有源配置和数据卷，不以改默认库或删除用户字段规避。未验证来源、镜像和真实 UAT 如实登记，不推断已恢复。

## 浏览器验证

不适用：本条不改变 WebUI 页面、路由、导航或交互元素；纯 MCP 来源路由按 SC-01–07 验证。后续若扩大 WebUI 可见范围，先修订交互合同并执行前台浏览器与独立计时。

## 续轮验证记录

首轮 134 项及其回执保持历史原样。SC-07 已经本会话 Codex 统筹终审 GO 并完成最小实现；以[续轮独立回执](../reviews/evidence/2026-12-12-three-track-remediation/product-sc07-validation.json)记录新增定向测试与类型检查，不覆盖首轮证据，也不借 UT 主张 API-20 或六项取全已经通过。新增独占范围为 `detail-fetch-source.ts`、其新路由回归及本配对 Spec／Plan，公共 resolver、状态机、共享台账由原负责人维护。

最后完整身份兼容轮已由统筹审阅 GO，条件是直接证明旧同默认 schema 路径原可用；[独立回执](../reviews/evidence/2026-12-12-three-track-remediation/product-sc07-canonical-validation.json)保留旧 guard 模拟及前后负控；本轮 90 项定向回归与完整 WebUI 类型检查通过。SC-07 首版 75 项与首轮 134 项回执不覆盖，不将工程兼容回归当作真实 UAT 通过。
