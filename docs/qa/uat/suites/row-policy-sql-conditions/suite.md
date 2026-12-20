# UAT-SUITE-ROW-POLICY-SQL-CONDITIONS — 行级策略自定义 SQL 条件

[REQ-0273](../../../../backlog/entries/REQ-0273-row-policy-sql-conditions.md) · [Spec](../../../../specs/lucy-20261215-row-policy-sql-conditions-spec.md) · [Plan](../../../../plans/lucy-20261215-row-policy-sql-conditions-plan.md) · [测试台](../../INDEX.md)

终稿已确权（S2），开发授权已获。测试台最近跑次 **[PASS WITH FINDINGS](runs/2026-12-17-33bf71ab/report.md)**（S5｜功能合同已收口；首轮 [BLOCKED](runs/2026-12-16-80f2c892/report.md) 底账保留；≠ 可上线；≠ 发布取证）。目标 v0.43.0（原排期 v0.44.0，已随 PR #123 提前合入）。覆盖 WebUI、API 和纯 MCP。执行前记录候选 SHA、工作树、版本、KTX 版本、引擎、策略版本和夹具摘要。遵循[验收约定](../../CONVENTIONS.md)。

## 执行顺序

1. R0 按[夹具](fixtures.md)检查 Docker lean、角色基线、引擎可用性和独立真值。准备跨连接／Schema 同名来源隔离与同连接重名冲突场景，准备跨工具来源矩阵、边界表和旧配置样本。记录旧版配置、旧用户合法查询及旧 Explain 载荷基线。
2. 在干净写窗完成加表保存、KTX MCP 存活和例外账号正反验证。先看最小路径，再跑[逐项用例](cases.md)。
3. 真实前台覆盖新建、详情和行权限视图。同步收集 API 证据。独立用纯 MCP 身份核对 MySQL、Hive、内部授权查询与重试。执行确认四路径与相关／无关变化配对用例、跨工具同来源顺序矩阵、脱敏检查与元数据漂移拒绝。执行 [UAT-MIP pr](../mcp-inquiry-performance/cases.md) 并与同环境基线比较。
4. 最后进行持久配置加载／导入／恢复拒绝验证、撤权提交后失败与重放、回退、恢复和清理。新跑次写到本目录 `runs/<日期-候选>/report.md`，回链测试台。当前不创建占位通过报告。

## 判定

逐项给出结果、证据路径和缺口。浏览器证据含 E1–E27，页面与 API 耗时分列。性能证据须链接实际 UAT-MIP 跑次。缺必需环境记 BLOCKED，未运行记 NOT RUN。越权一行、条件丢失、合法例外误拒、分组回写改变、未修改值被 trim／字符串化、旧版本接管不可转换 v2 或解释／审计泄露策略值、确认在相关依赖变化后仍成功、撤权提交后旧宽权限仍返回数据或重复执行均判 FAIL。只编译、模拟适配器、SQLite 逻辑探查不能替代任一承诺引擎的实际执行。未通过的必做项不能用另一引擎的通过结果覆盖。SQL-13 至 18 的配对正反证据须分别保存。
