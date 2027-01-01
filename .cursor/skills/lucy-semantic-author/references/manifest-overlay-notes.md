# Manifest / Overlay 补充笔记

## 比率与校验列

| 模式 | 处理 |
|---|---|
| 行级已存比率 | Manifest 标注为校验列；overlay measure 用 `sum(a)/sum(b)` |
| 行级重复的日级总量 | 聚合用 `max` 而非 `sum`（须在中文 description 警告） |
| 展示百分比 | 存储用小数；说明「展示时 *100」 |

## JOIN KEY 常见形态

日表互相关联优先：

```text
date + platform + country_region
```

若国家英文双写，描述中要求优先 `country_abbr`。

## JOIN relationship（KTX 硬枚举）

仅允许：`many_to_one` | `one_to_many` | `one_to_one`。

**禁止** `many_to_many`。两张科目级明细事实表按 `fiscal_year + fiscal_quarter`（或 `report_period`）对齐时：

- Manifest **不要**写 `joins`
- 在表级 `descriptions` 写清对齐键
- 跨表公式放 Wiki（分表取 measure 再组合）

交付前跑 `scripts/lint-semantic-yaml.py`（见 [schema-lint-rules.md](schema-lint-rules.md)）。

## 描述写作示例（中文）

```yaml
descriptions:
  db: |
    新增用户数-墨迹/服务器口径，单位：人。
    业务别名：新增-服务器。通常 >= new_user_af_cnt（AF 为归因子集）。
  ai: 服务器/墨迹口径新增人数。别名：新增-服务器。通常大于等于 AF 新增。
```

错误示例（禁止）：

```yaml
ai: Server-side new users. Usually greater than AF count.
```

## Manifest 模板示例

目标文件名：`<schema>.yaml`（上传后落到 `semantic-layer/<connection>/_schema/`）。

```yaml
tables:
  <source_name>:
    table: <schema>.<physical_table>
    columns:
      - name: <col>
        type: time|string|number|boolean
        pk: true          # 若主键
        nullable: false   # 若非空
        descriptions:
          db: <中文：单位、口径、别名、陷阱>
          ai: <中文：给 Agent 的短说明，可含关键词>
    descriptions:
      db: <中文：表角色、grain、关联键>
      ai: <中文>
    joins:
      - to: <other_source>
        "on": <等值条件>
        relationship: many_to_one   # 仅 many_to_one / one_to_many / one_to_one
        source: formal
```

## 默认行数度量 `row_count` 示例（REQ-0232）

```yaml
measures:
  - name: row_count
    expr: count(1)
    description: "行数：表记录数（count(1)），不是业务对象去重数；分区表必须带分区过滤。"
```

## 上下文容量基线（与 WebUI 导入同口径）

- 统一估算公式：`estTokens = ceil(UTF-8 字节 / 3)`，与 WebUI 及 `webui/config/context-capacity.json` 同源。
- 建议单文件 `≤ 4,000 estTokens`（约 12 KB UTF-8）；超过 `4,000` 触发 `CAPACITY_ADVISE` 提示拆分（保留核心列与口径摘要，长篇业务细则拆入关联 Wiki）。
- 风险红线 `> 16,000 estTokens`（约 48 KB UTF-8）触发 `CAPACITY_CLIFF_RISK`：实测部分主流 Agent 客户端在约 5 万字符处截断单次 MCP 工具回包，超此线在纯 MCP 环境下极易消费失效。
