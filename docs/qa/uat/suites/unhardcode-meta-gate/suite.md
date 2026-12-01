# UAT-SUITE-UNHARDCODE-META-GATE 去除敏感表硬编码与全域元数据门禁

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-UNHARDCODE-META-GATE` |
| 文档版本 | v0.1 |
| 总账 | REQ-0142 |
| 关联 | [Spec](../../../../specs/lucy-20261201-unhardcode-sensitive-tables-and-unscoped-meta-gate-spec.md) |
| 环境 | 本机 demo Docker **lean**、真实前台 Chrome、纯 MCP |
| 测试台 | [INDEX](../../INDEX.md)。UMG-01／02／03 PASS。≠ 可上线 |
| 剧本 | [cases.md](cases.md) · [fixtures.md](fixtures.md) |

## 必做用例

| 用例 | 所需证据 |
|---|---|
| UAT-UMG-01 | 无历史前缀的全覆盖角色可调用全域元数据工具；部分授权角色仍被拒绝，且 `lucy_read_source` 可用（SC-01、SC-07） |
| UAT-UMG-02 | 连接未覆盖、行级范围或字段暴露停用时，全域工具不可见且调用被拒绝（SC-10） |
| UAT-UMG-03 | 前台角色列表隐藏连接不存在的演示模板；模板定义文件不改；浏览器计时与 API 分列（SC-13） |

## MCP 性能勾连

本套件验证授权门禁与角色列表，不问询时延。`suite-faces.json` 对 MIP 记 `exempt`。正式 PASS 需挂运行证据。
