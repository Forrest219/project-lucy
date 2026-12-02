# UAT-UMG 用例

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-UMG 用例 |
| 文档类型 | Test Report |
| 版本 | v0.1 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Grok |

## UAT-UMG-01 全覆盖放行与部分授权主路径

1. 使用一份没有 `dataforai.kx_` 前缀、也没有对应物理表的实例。
2. 全覆盖角色（连接覆盖全部已启用数据连接，`lucy-ops` 不计入分母，行范围为全部，字段暴露可用）调用 `dictionary_search`。
3. 只授权其中一张表的角色调用 `dictionary_search`，再调用已授权来源的 `lucy_read_source`。

通过：全覆盖角色被放行；部分角色的全域工具返回 `unscoped_metadata_requires_full_inventory`，已授权来源的 `lucy_read_source` 被放行。用户可见文案含「全局元数据搜索当前不可用」和「不影响已授权数据源查询」。

## UAT-UMG-02 收紧底线

1. 角色连接少一个已启用数据连接，即使表选择为全部。
2. 角色对任一已授权来源带行级范围。
3. 字段暴露处于停用。

通过：三种情况下 `tools/list` 不含 `dictionary_search` / `discover_data`，调用返回同一拒绝码。

## UAT-UMG-03 角色列表

1. 打开 WebUI 角色列表。
2. 记录浏览器可交互时间和角色列表 API 时间，二者分列。
3. 当 `ktx.yaml` 缺少某演示模板声明的具体连接时，该模板不出现；连接为 `*` 的 `lucy_admin` 仍出现；同名 YAML 角色仍出现。

通过：列表与上述三条一致。本套件尚未开跑，结果是 NOT RUN。
