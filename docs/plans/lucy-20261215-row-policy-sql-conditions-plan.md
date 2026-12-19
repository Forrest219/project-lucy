# 行级策略自定义 SQL 条件实施计划

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v0.5 |
| 日期 | 2026-12-16 |
| 稳定 ID | REQ-0273 |
| 目标版本 | [v0.43.0 范围单](../releases/v0.43.0-scope.md)（原排期 v0.44.0，已随 PR #123 提前合入） |
| 状态 | S5｜功能合同已收口（2026-12-17 复验 PASS WITH FINDINGS；见 [runs/2026-12-17-33bf71ab](../qa/uat/suites/row-policy-sql-conditions/runs/2026-12-17-33bf71ab/report.md) · [首轮底账 BLOCKED](../qa/uat/suites/row-policy-sql-conditions/runs/2026-12-16-80f2c892/report.md)）；≠ 可上线；≠ 发布取证 |
| 授权边界 | 已获开发授权，在独立功能工作树 feat/req0273-row-policy-sql 实施 |
| 架构对齐 | AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 · 治理面 §2 · AR-05 |
| 验收 | [Spec](../specs/lucy-20261215-row-policy-sql-conditions-spec.md) SC-01 至 SC-18 · [验收套件](../qa/uat/suites/row-policy-sql-conditions/suite.md) |

## 目标

在一个授权角色内表达渠道排除和账号例外。使用同一组结构完成编辑、影响预览、持久化、按来源投影和强制执行，保留老用户配置及纯 MCP 请求。v0.2 按 Codex 独立复核补齐六项合同：确认并发绑定、跨工具同来源行域合并、诊断脱敏、类型与排序规则权威元数据、持久配置加载与旧版本接管、撤权提交后的失败与重放语义。

## 开工前置

1. 按[主干规范](../governance/DEVELOPMENT.md#trunk-and-release)与[范围单](../releases/v0.44.0-scope.md)从最新 `origin/main` 开单任务短分支，PR 回 `main`；不在旧 `lucy-v0.42`／`lucy-v0.43` 或产品线分支实现。已核对旧线 `ef611447`→`06fc4297` 的 `proxy/mcp-proxy.ts` 有 787 行新增／512 行删除；开线时复核最新 `origin/main` 与旧线在行级策略、角色写事务、确认协议和明细路由上的差异并留记录，不能假定 0.42 探查行号仍准确。
2. 委托人已于 2026-12-16 裁决首批引擎（MySQL＋Hive）、受限 OR-of-AND 语法与输入硬上限、受控旧版（`v0.42.x`/`v0.43.x`）三步降级维护写窗与摘要链、检查点起止水位与断档阻断合同、Explain 脱敏白名单兼容骨架、以及连接 schema 权威元数据边界，并完成交互六问 Q1–Q6 全部通过；v0.5 已于 2026-12-16 经 Codex 独立终审 `PASS_TO_S2` 确权，待另获开发授权后实施。
3. 确定 PR 目标为 `main`。在独立功能工作树（拟 `feat/req0273-row-policy-sql`）记录候选 SHA、KTX 版本、授权存储形态、`permission_model_version` 与 `row_policy.version` 基线。先跑旧写入与合法查询对照。日常功能 PR 不改产品版本；`0.44.0` 版本投影与台账由独立版本提交和发布授权处理。
4. 终审闭合情况：v0.5 已在 2026-12-16 Codex 独立终审中闭合全部阻断项（F1–F6 / SC-12 至 SC-18）并获 `PASS_TO_S2`；进入实施仍须另获委托人开发授权。

## 实施顺序

| 步骤 | 主要落点（相对 webui） | 交付与退出条件 |
|---|---|---|
| 1. 固定真值 | server/__tests__、src/__tests__ | 用真值表和既有旧配置建立预期，复现旧编译拒绝、排除集求交易反转及 Hive 括号差异；复现旧表单对未修改条件的字符串化／trim、旧小数与混合类型列表、Explain 强制条件载荷、确认四路径、同来源跨工具合并和撤权重放基线；记录旧查询与写入基线（仅覆盖旧版可执行对照，新语法边界编译执行在步骤 6 验收） |
| 2. 语法与结构 | server/proxy/row-policy.ts、row-policy-catalog.ts、row-policy-types.ts、server/admin/row-policy-templates.ts | 受限解析器、稳定拒绝码、标识符与数值／布尔／字符串词法、规范形排序去重、结构验证及带类型无损往返；不能无损表示时禁用切换。接入带版本的列类型与比较元数据校验，模板和个人限制单独保持旧语法。无用户可写入口。SC-01、02、16 |
| 3. 合并与执行 | server/proxy/acl.ts、agent-constraints.ts、mcp-proxy.ts、detail-fetch-filters.ts、server/hive/row-policy.ts、ast-check.ts | 修改来源分桶、摘要、跨工具同来源并集和交集；确认实际适配器及内部查询清单与元数据来源，先证明完整下推、脱敏和拒绝，再启用该路径。Explain、错误、报告、重试回执与审计按白名单脱敏，治理侧保持编辑可见并说明旧客户端兼容。SC-05 至 08、14 至 16 |
| 4. 授权写与读取 | server/admin/roles.ts、row-policy-routes.ts、row-policy-preview.ts、row-policy-confirmation.ts、row-policy-views.ts、authorization-summary.ts、server/proxy/identity.ts | 共享候选转换及权限校验，覆盖确认四路径（硬绑定／受影响范围绑定／无关漂移／严格重算）、写入、重放、读回、复制、撤销、恢复与旧客户端降级保护。持久配置加载、导入、恢复与运行期重验统一 fail-closed；明确 v2 与 `permission_model_version` 关系及降级前兼容检查入口；实现撤权提交后失败与重放语义。同步接口声明及客户端类型。SC-04、09 至 11、13、17、18 |
| 5. 用户入口 | src/components/RoleRowPolicyPanel.tsx、admin/RowPolicyDnfPreview.tsx、角色详情与行权限视图 | 复用单表编辑、三模式预览与稳定拒因映射，逐项核对 E1 至 E27。未修改条件不做字符串化／trim，向导与批量修改不得清除已有 v2。按术语标准更新文案与测试断言。SC-03、04、10 |
| 6. 集成 | 测试台与回归门禁 | 同一候选覆盖新旧策略、升级回退、真实浏览器、API、纯 MCP、适配器实查、确认真值、跨工具来源矩阵、脱敏与恢复重放、MySQL／Hive 输入硬上限边界与超限（含 4 MiB 编译输出超限 fail-closed）及 `UAT-MIP pr` 绝对上限与中位数判定。SC-01 至 18 |

步骤 2 至 4 在同一受控候选中完成。读写、校验、脱敏、确认并发绑定、降级保护和所有目标执行路径未齐时，不对外开放 v2 保存。不同分支不得单独上线只放宽解析器的提交。

## 浏览器验证

- 路由：/admin/roles/new、/admin/roles/:roleId、/admin/row-policies
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16、E17、E18、E19、E20、E21、E22、E23、E24、E25、E26、E27
- 证据：未执行

## 验收

- 采用 Docker [lean 档](../qa/uat/scale-baseline.md)，复用已有隔离卷，小批量专用表自建。资源与清理按[夹具](../qa/uat/suites/row-policy-sql-conditions/fixtures.md)。
- Day-0 先在干净写窗实做一次加表或加 MCP 工具并确认保存，核实 KTX MCP 存活。复测 GDT 例外、非例外、额外全行角色及个人收紧，确认原表单可用。随后跑[完整用例](../qa/uat/suites/row-policy-sql-conditions/cases.md)以及 [UAT-MIP pr](../qa/uat/suites/mcp-inquiry-performance/cases.md)。
- 开发和验收都须用真实前台浏览器，记录导航至关键内容可见、应用、预览和保存耗时，API 单列。执行新增单测、现有角色与 Hive 回归、WebUI 类型检查、设计系统检查及仓库文档门禁。缺真实引擎或入参受限记阻塞，禁止以编译结果替代取数。
- 实施时同步 `webui/docs/00-product-terminology-standard.md`（Row Policy／Equals-In／Row Policy Editor／Row Policy View 行及登记流程，将操作符范围由仅 `eq|in` 更新为含 `not_in` 与「不属于」），并在关键文案测试断言。

## 风险与回退

- 丢失 OR 边界、排除项变正向或清空模板会改变授权。引入故意改组、缺条件和过期确认负例，发现不一致暂停该功能合入。
- 确认并发必须成对验证：无关角色或全局版本漂移成功，受影响来源的参与角色、个人限制、模板、目标角色、复制源或元数据变化必须拒绝；proof、无 proof、快速确认、严格重算四路径不得有更宽松者。
- 跨工具同来源合并必须验证工具／角色顺序无关与全行吸收顺序，防止按工具各自计算；Explain／错误／报告／审计泄露策略值或条件原文时暂停合入。
- 写入 v2 前建立可恢复检查点（持久化授权快照、`checkpoint_seq`、`checkpoint_log_hash` 与快照 SHA-256），此后每次授权持久提交在同一持久事务原子推进结束水位 `latest_committed_seq` 与链哈希 `latest_log_hash` 并写入含 `canonical_replay_payload` 的链式日志。受控降级仅覆盖 `v0.42.x`/`v0.43.x`：先进入降级维护写窗冻结常规治理写入并记录 `pre_digest`（`expected_digest_0`），运行兼容检查入口扫描全部 v2；可无损转换者按预期摘要链逐笔串行转换（首笔绑定 `pre_digest`，第 `i` 笔先预推 `expected_digest_i` 并以原子 CAS 校验 `expected_digest_{i-1}`，严禁事后读取当前态作 `expected_post_digest`），维持冻结写窗复扫确认 0 残留且当前摘要严格等于 `expected_post_digest` 后方可切换旧版。
- 无法无损表示时保持可读取 v2 的版本并修复，检查入口返回非零并阻断受控降级。若需恢复历史检查点，先读取可信结束水位 `(target_end_seq, target_end_hash)` 并校验 `checkpoint_seq < seq <= target_end_seq` 区间连续性与哈希链——中间断档、尾部截断、哈希校验失败或 `canonical_replay_payload` 不足均阻断自动切回；完整性通过后在隔离环境按 `seq` 升序幂等重放后续撤权。正式切回前必须先冻结授权写入并原子核验当前水位零增量（若预演后新增提交，须先在冻结写窗内补齐增量校验与重放），逐一核对授权与未受影响合法查询，确认无放宽后才可切回。禁止删条件、默认为全部行或直接覆盖生产授权。
- 编译器升级或列类型／排序规则元数据代次变化后重新检查括号、字符传递、提前剪枝禁用条件、确认摘要和引擎实际结果，不降低 Hive 的聚合前证明要求。
- 撤权持久提交后的运行确认超时、发布失败或恢复进度不得退回旧宽权限；同操作 ID 重放不得重复执行，恢复时旧缓存、报告与挂起请求按当前权威重验。

## 完成定义

SC-01 至 SC-18 均有与候选一致的证据，测试台登记真实判定，运行与回退风险完成复核。同步 Spec、Plan、索引、需求台和勾连表。按主干规范完成 PR、四项严格必检与 `ci-required` 核对。主干开线、功能合同收口和整版上线各自独立判定。

## 本版修订

| 版本 | 日期 | 变化 |
|---|---|---|
| v0.1 | 2026-12-15 | 初始实施计划 |
| v0.2 | 2026-12-15 | 按 Codex 独立复核补齐 F1–F6 落点、M1–M3 修订、术语标准同步与降级检查入口；验收扩至 SC-01 至 SC-18 |
| v0.2-main | 2026-12-16 | 按 REQ-0275 主干规范迁移至 `origin/main` 基线：目标分支改为 main 单任务短分支 + PR，补充四项必检与版本提交独立要求；功能合同内容不变 |
| v0.3 | 2026-12-16 | 按 Codex 终审 4 项阻断意见与委托人 6 项业务裁决同步修订：受控旧版清单（`v0.42.x`/`v0.43.x`）与三步停写降级规程、检查点 `checkpoint_seq` 水位与断档阻断合同、Explain 脱敏白名单兼容骨架、输入硬上限核算定值 |
| v0.4 | 2026-12-16 | 按 Codex 二次终审 3 项意见严密化：降级维护写窗与 `pre_digest`/`expected_base_digest`/`expected_post_digest` 乐观锁防并发漂移、检查点结束水位与链式可重放日志四类阻断、Plan 步骤 1 与 SQL-12 对齐 MySQL／Hive 边界实库回归与 `UAT-MIP pr` 判定门槛 |
| v0.5 | 2026-12-16 | 按 Codex 三次终审 4 项阻断与 Plan 建议闭合：降级首笔绑定 `pre_digest` 与逐笔预推预期摘要链（严禁事后采当前态）、切回前冻结写窗与水位零增量原子同步、移除未强制假设的上界宣称并补齐编译输出超 4 MiB fail-closed 兜底、对齐 `UAT-MIP pr` 绝对上限与中位数口径、将新语法边界实测从步骤 1 归位至步骤 6 |
| v0.5-s5 | 2026-12-17 | 按终候选 `33bf71ab` 复验判定 PASS WITH FINDINGS 收口 S5（功能合同；≠ 可上线）；Finding 见[收口记录](../reviews/2026-12-17-req0273-s5-closure-record.md) |
