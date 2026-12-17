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
