# 行级策略自定义 SQL 条件实施计划

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v0.1 |
| 日期 | 2026-12-15 |
| 稳定 ID | REQ-0273 |
| 目标版本 | [v0.44.0 范围单与分支创建计划](../releases/v0.44.0-scope.md) |
| 状态 | S1｜草案，终稿未确权，未获开发授权，未执行 UAT |
| 授权边界 | 已授权提交并推送文档分支。未创建产品分支，未改运行代码 |
| 架构对齐 | AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 · 治理面 §2 · AR-05 |
| 验收 | [Spec](../specs/lucy-20261215-row-policy-sql-conditions-spec.md) SC-01 至 SC-12 · [验收套件](../qa/uat/suites/row-policy-sql-conditions/suite.md) |

## 目标

在一个授权角色内表达渠道排除和账号例外。使用同一组结构完成编辑、影响预览、持久化、按来源投影和强制执行，保留老用户配置及纯 MCP 请求。

## 开工前置

1. 依[开线计划](../releases/v0.44.0-scope.md)在确认后的 0.43 基线上工作。复核当前分支与发布点在行级策略、角色写事务和明细路由上的差异，不能假定 0.42 探查行号仍准确。
2. 终审前逐项裁决首批引擎、分组语法及输入上限、旧版本降级成本。复核总纲漂移、交互六问及四画像的补偿。完成终稿确权并另获开发授权后实施。
3. 确定合并目标 `lucy-v0.44`。在独立功能工作树记录候选 SHA、KTX 版本、授权存储形态和基线。先跑旧写入与合法查询对照。不得在 0.42 维护线实现。

## 实施顺序

| 步骤 | 主要落点（相对 webui） | 交付与退出条件 |
|---|---|---|
| 1. 固定真值 | server/__tests__、src/__tests__ | 用真值表和既有旧配置建立预期，复现旧编译拒绝、排除集求交易反转及 Hive 括号差异。记录旧查询与写入基线 |
| 2. 语法与结构 | server/proxy/row-policy.ts、row-policy-catalog.ts、server/admin/row-policy-templates.ts | 受限解析器、结构验证、规范化及带类型往返。模板和个人限制单独保持旧语法。无用户可写入口。SC-01、02 |
| 3. 合并与执行 | server/proxy/acl.ts、agent-constraints.ts、mcp-proxy.ts、detail-fetch-filters.ts、server/hive/row-policy.ts、ast-check.ts | 修改来源分桶、摘要和交集。确认实际适配器及内部查询清单，先证明完整下推及拒绝，再启用该路径。SC-05 至 08 |
| 4. 授权写与读取 | server/admin/roles.ts、row-policy-routes.ts、row-policy-views.ts、authorization-summary.ts、server/proxy/row-policy-preview.ts | 共享候选转换及权限校验，覆盖确认、写入、重放、读回、复制、撤销、恢复与旧客户端降级保护。同步接口声明及客户端类型。SC-04、09 至 11 |
| 5. 用户入口 | src/components/RoleRowPolicyPanel.tsx、admin/RowPolicyDnfPreview.tsx、角色详情与行权限视图 | 复用单表编辑与服务端预览，逐项核对 E1 至 E27。向导与批量修改不得清除已有 v2。SC-03、04、10 |
| 6. 集成 | 测试台与回归门禁 | 同一候选覆盖新旧策略、升级回退、真实浏览器、API、纯 MCP、适配器实查和 MIP。SC-01 至 12 |

步骤 2 至 4 在同一受控候选中完成。读写、校验、降级保护和所有目标执行路径未齐时，不对外开放 v2 保存。不同分支不得单独上线只放宽解析器的提交。

## 浏览器验证

- 路由：/admin/roles/new、/admin/roles/:roleId、/admin/row-policies
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16、E17、E18、E19、E20、E21、E22、E23、E24、E25、E26、E27
- 证据：未执行

## 验收

- 采用 Docker [lean 档](../qa/uat/scale-baseline.md)，复用已有隔离卷，小批量专用表自建。资源与清理按[夹具](../qa/uat/suites/row-policy-sql-conditions/fixtures.md)。
- Day-0 先在干净写窗实做一次加表或加 MCP 工具并确认保存，核实 KTX MCP 存活。复测 GDT 例外、非例外、额外全行角色及个人收紧，确认原表单可用。随后跑[完整用例](../qa/uat/suites/row-policy-sql-conditions/cases.md)以及 [UAT-MIP pr](../qa/uat/suites/mcp-inquiry-performance/cases.md)。
- 开发和验收都须用真实前台浏览器，记录导航至关键内容可见、应用、预览和保存耗时，API 单列。执行新增单测、现有角色与 Hive 回归、WebUI 类型检查、设计系统检查及仓库文档门禁。缺真实引擎或入参受限记阻塞，禁止以编译结果替代取数。

## 风险与回退

- 丢失 OR 边界、排除项变正向或清空模板会改变授权。引入故意改组、缺条件和过期确认负例，发现不一致暂停该功能合入。
- 写入 v2 前建立可恢复检查点。未写入时可退代码并核对版本。写入后先停止新变更、导出当前授权版本和撤权记录，扫描角色、模板引用、草稿和待重放事务。通过受支持的治理写入将可精确表示的单组正向条件还原到旧格式，逐来源比对效果并核验无 v2 残留。
- 无法无损表示时保持可读取 v2 的版本并修复。若需恢复历史快照，先在隔离环境补齐后续撤权及必要变更，逐一核对授权与合法查询，确认无放宽后才可切回。禁止删条件、默认为全部行或直接覆盖生产授权。
- 编译器升级后重新检查括号、字符传递和引擎实际结果，不降低 Hive 的聚合前证明要求。

## 完成定义

SC-01 至 SC-12 均有与候选一致的证据，测试台登记真实判定，运行与回退风险完成复核。同步 Spec、Plan、索引、需求台和勾连表。分支开线、功能合同收口和整版上线各自独立判定。
