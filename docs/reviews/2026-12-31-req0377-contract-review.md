# REQ-0377 独立终审记录 · 2026-12-31

## 结论

初审 v0.1 **REJECT**。独立复审 v0.9 **PASS**，四组问题已闭合，文档阻断项 0。v1.0 按复审意见补充两项夹具说明并同步确权状态。[需求](../backlog/entries/REQ-0377-query-compile.md) · [Spec](../specs/lucy-20261231-query-compile-spec.md) · [Plan](../plans/lucy-20261231-query-compile-plan.md) · [套件](../qa/uat/suites/query-compile/suite.md) · [用例](../qa/uat/suites/query-compile/cases.md) · [夹具](../qa/uat/suites/query-compile/fixtures.md)。

委托人批准纳入 [v0.46.0 非核心](../backlog/README.md#req0377-scope)。S2 仅表示合同冻结。开发、开线、客户实测和发布均未授权。UAT NOT RUN，MIP 未评。

## 审阅基线与限制

独立审阅人是本次单独委派的只读评审 Agent，未参与文档修改。主审负责交叉核对源码、修订和同步台账，评审人对修订稿再次独立判定。GitHub main 与本工作树基线同为 `20502561ca089bd4636e59930395f98b0dfdd939`。按 Spec、Plan、suite、cases、fixtures 排列的短 Git 内容指纹如下，可用 git hash-object 核对留存的终稿。前两轮为本次工作中记录的草稿指纹，非提交号。

| 轮次 | Spec | Plan | suite | cases | fixtures |
|---|---|---|---|---|---|
| v0.1 | ca65f2ed3 | 8a4d985e4 | fdbd5f436 | 8797f64fb | 7dae7fa67 |
| v0.9 | 85d3a2ed7 | d63bbda9c | 4fdc7b7d2 | b42a1a2f9 | 77344d8e0 |
| v1.0 | 21a53d0da | 52619b915 | bdfa8a25d | d4ebee5ac | 4f3f69575 |

## 发现列表与复审裁定

| 编号 | 基线事实与原稿问题 | 修订、证伪条件与复审结论 |
|---|---|---|
| F1 | [acl.ts:2904–2910](../../webui/server/proxy/acl.ts#L2904-L2910) 拒绝通配 Role。实际通配展开在[无角色旧 Agent](../../webui/server/proxy/acl.ts#L3290-L3304)。原夹具无法建成 | W 换成旧 Agent，N 换成合法元数据角色。明确 direct call、发现及工具预设不得继承权限。QC-03、12 出现自动授权即失败。闭合 |
| F2 | [权限总纲 §4.2](../design/design-2026-12-12-permission-authorization-architecture-spec.md#42-授权分支与行域的既有代数)及 [acl.ts:3390–3445](../../webui/server/proxy/acl.ts#L3390-L3445) 按来源合成行域。[编译桥](../../webui/server/hive/compile-bridge.ts#L575-L586)移除 forced_filters。原稿未给出可判定的披露依据 | 完整元组后取同源 OR 再与个人限制 AND。显式确认绑定有效版本和披露内容，最终 SQL 独立核验。QC-02、03、06、07 若漏谓词、擅自改行域或旧确认可重用即失败。闭合 |
| F3 | [入口解析](../../webui/server/proxy/mcp-proxy.ts#L9684) 已会折叠重复键，[参数捕获与二次记录](../../webui/server/proxy/mcp-proxy.ts#L9770-L9799) 早于响应。只清理响应不够 | 原始报文校验、首次捕获即最小化、接纳与交付分离、[发送屏障](../../webui/server/proxy/authorization-barrier.ts#L258-L270)及最终版本复核。QC-05、07、08、11 任一迟发或原文泄漏即失败。闭合 |
| F4 | 跨表及合法模板、明细对照缺少真值。[RoleToolGrants.tsx:101–122](../../webui/src/components/RoleToolGrants.tsx#L101-L122) 的选满判断和批量写入使用整个候选集 | 补返回表指标、T/F/H、反序对照、可见列和强制同身份 canonical 与 legacy 对比。E1～10 与 QC-09 核对批量选择、版本确认、只读和并发。QC-03、10 任一合法路径被误拒即失败。闭合 |

## 交互与兼容性

独立交互设计复审通过。原角色创建和编辑页内完成单选、披露确认和撤销，无导航变化。前台浏览器、管理 API 及纯 MCP 各自留证，不可互代。复审后仅细化 QC-10 使用 C/B 及夹具的可见列说明，不变更授权语义。保留旧查询和 Hive 诊断既有行为，不承诺查询权等于完全不可见 SQL。

## 未发现问题与补充验证

本次范围内未发现仍需阻止设计冻结的事项。支持范围仅为 MySQL 8.4 单表直接 SUM。能推翻交付结论的证据包括实际业务 SQL 出站、外部结果不等价、合法路径失效和披露越界。客户目标方言、可用容量及运行行为未经验证。开发前核实数据所有者和管理授权边界，实施时按 T1～T5 逐项出证。

## 文档校验记录

在独立工作树按需检出静态校验依赖。初次缺少 server/index.ts、access.yaml.example 和 Helm 等版本投影输入，补齐后复跑。Spec、Plan 分别以 `node scripts/lint-spec-docs.mjs --file` 严检通过。`npm run lint:spec-suite`、`npm run lint:inventory-stage`、`npm run lint:version` 和 `git diff --check` 通过。241 行勾连无违规，213 行套件的 strict 违规 0，保留 36 条 legacy 告警及 6 条基线内历史记录。产品版本保持 0.45.1。另核对 12 对验收编号、10 个交互元素和 5 份终稿指纹。上述结果仅为文档及静态检查。
