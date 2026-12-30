# UAT 用例 — `UAT-SUITE-REQ0282-READ-SOURCE-ALIAS`

| 用例 | 合同 | 输入（均带 `connectionId: "demo-mysql"`） | 期望 | 证据 |
|---|---|---|---|---|
| R0 | 环境 | `initialize` + `tools/list` | 200；`lucy_read_source.inputSchema.properties.nameKind.enum === ["source","table"]` | `evidence.json` `R0-*` |
| SC-08-semantic | SC-02 | `sourceName: "superstore_orders"` | `isError !== true`；返回标准语义源结构 | `SC-08-semantic` |
| SC-08-physical | SC-02 | `sourceName: "dataforai.superstore_orders"` | 同上（物理表名解析为同一语义源） | `SC-08-physical` |
| SC-08-conn-source | SC-02 | `sourceName: "demo-mysql.superstore_orders"` | 同上（`conn.source` 不被前置原参数 ACL 误拒） | `SC-08-conn-source` |
| SC-08-namekind-source | SC-03 | `nameKind: "source"` + `sourceName: "superstore_orders"` | 同上；`nameKind` 不透传上游 | `SC-08-namekind-source` |
| SC-08-namekind-table | SC-03 | `nameKind: "table"` + 物理表名 | 同上 | `SC-08-namekind-table` |
| SC-08-identical | SC-02/03 | 上述五种写法 | 五个响应体逐字节一致（唯一 `uniqueBodies === 1`） | `SC-08-identical` |
| SC-08-unknown | SC-04 | `sourceName: "dataforai.not_published"` | `isError: true`，`reason === "source_not_found"`，不泄露名称 | `SC-08-unknown` |
| SC-08-unknown-category | SC-04 | 同上 | `data.feedback.category === "input"` | `SC-08-unknown-category` |
| SC-08-schema-miss | SC-03 | `schema: "ops"` + `sourceName: "superstore_orders"` | 统一不可区分拒绝 `source_not_found`（不混入歧义列表） | `SC-08-schema-miss` |
| SC-08-bad-namekind | SC-05 | `nameKind: "physical"` | `isError: true`，`data.reason === "invalid_arguments"`，零上游执行 | `SC-08-bad-namekind` |
| SC-08-conflict | SC-05 | `sourceName` 与 `table` 归一化后冲突 | 同上（`conflicting_source_aliases` → `invalid_arguments`） | `SC-08-conflict` |
| SC-07-lucy-query | SC-07 | `lucy_query` 聚合 `total_sales` | 200 且非错误（零退化） | `SC-07-lucy-query` |

<a id="upgrade-0451"></a>

## v0.45.1 · LUCY-044 · SRC-10～12

前置与来源见[套件](suite.md)和[本次夹具](fixtures.md#upgrade-0451)。第一项重放原任务，后续各项验证边界和恢复。

| 用例 | 合同 | 输入与步骤 | 必须断言与留证 |
|---|---|---|---|
| SRC-10 | SC-10 | 逐身份初始化两种 Profile，交换工具顺序。以严格 JSON Schema 校验目录命中的 connectionId、sourceName 后真实调用，不补隐藏参数 | 规范名仅一项，必填和输出与实际处理器一致，旧名五种写法保真。仅 entities 不能读源，无伪造 results。记录输入输出校验结果和授权过滤后的定义摘要。 |
| SRC-11 | SC-11 | 四种能力组合逐项尝试默认调用、显式 freshness_only、其他 view、冲突别名及实体工具单授权 | 逐格核对可发现性、必填项与实际处理器计数。合法调用只派发到一个处理器，未授权与非法参数零派发，既有实体旧名授权能力仍可用。 |
| SRC-12 | SC-12 | 列表后撤权、排队期间撤权、同名源换代、旧会话再次调用，重新授权后以原身份重读 | 无旧定义、隐藏字段或样本泄露。原角色恢复后读源成功；切换前后按 SC-09 对比投影与审计，热缓存不得跨授权复用。 |
