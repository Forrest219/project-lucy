---
name: lucy-semantic-author
description: >-
  Generates Lucy semantic-layer YAML (schema Manifest + source overlays) from a
  database connection for WebUI upload. Use when the user asks to 生成语义 YAML、
  schema manifest、overlay、semantic-layer 配置, or draft upload files from DB
  tables for Lucy Publish Workbench. 存量表仅生成受限增量预览。
metadata:
  authoring_revision: "20261229.7"
  lucy_target: "instance-verification-required"
  runtime_compatibility: "pending-verification"
---

# Lucy 语义配置作者

**先判断是否已有定义。** 已有表按[存量维护](../lucy-semantic-reviewer/references/maintenance.md)处理。保留原有 Manifest 和 overlay 组合方式，既有薄 overlay 不补 table、物理列或默认度量，不重写关联。只核对指定说明的增量。下文完整上传要求适用于新建候选。

从数据库连接生成可上传的语义资产：`_schema/<schema>.yaml` + `<source>.yaml`。

同一业务词涉及多个已确认来源时，先在 Manifest 的 tables.<来源>.descriptions.db 写「共同词｜用途。」，同用途用同一短语，不同用途明确区别。未确认关系留待核。保留单源详细定义和字段中的单位、粒度、版本、时效与限制。只写在 Wiki、AI 描述或字段上无法保证目录命中。按[独立目录规则](../lucy-semantic-reviewer/SKILL.md)复验。

涉及金额、比率或折数时，分别注明量纲、基数、可否反推及换算方向。区分按比例支付与按比例减免。物理字段名不能单独证明折扣含义。

多对象任务按来源分别写清可筛选的主体标识、显示名、编码、型号及区域版本的区别。标明同名是否唯一、简称可否定位、何时需要映射。无名称列时不得拿名称填编码列。将原值和单位、快照与有效标志的参照日、日期边界、日内时段及缺值含义写在对应定义中。无依据的时区、跨日、空值含义和换算保留待核，不从样本外推。

## 中文硬性要求（本 Skill 强制）

完整规范：[chinese-copy-rules.md](references/chinese-copy-rules.md)

生成前必须遵守：

1. `descriptions.db` / `descriptions.ai` **用中文**写业务含义、单位、口径、陷阱。
2. `measures[].description` / `segments[].description` **用中文**。
3. 文件头注释中的业务说明 **用中文**。
4. 仅保留必要英文关键词：字段名、表名、`DAU`/`AF`/`USD`/`sum(...)`、枚举值如 `iphone`。
5. 产出后跑中文自检：若某 `ai:`/`description` 整句英文 → 必须改成中文后再交付。

## 契约硬性要求（本 Skill 强制 — 防上传低级错误）

完整规范：[schema-lint-rules.md](references/schema-lint-rules.md)

生成与交付前必须遵守：

1. `joins[].relationship` **只能**是 `many_to_one` | `one_to_many` | `one_to_one`。
2. **禁止** `many_to_many`（及 ORM/中文别名）。事实表仅按期间对齐时 **不要写 joins**，对齐键写进中文描述 + Wiki。
3. WebUI 上传的 `<source>.yaml` **必须**有 `table:`，且含全部物理列（有 `table:` 时 KTX 当 standalone，不与 Manifest 合并）。禁止「有 table: 但只有计算列」。
4. 列 `type` 只能是 `string` | `number` | `time` | `boolean`。
5. 写出 YAML 后 **必须**跑 lint（见下方交付门禁）；失败则改完再交付，不得跳过。

## 输入

- connection（DBeaver MCP 或等价）
- schema + tables
- 可选：业务问答样例 / Owner 口径（用于别名与勾稽）
- output_dir

## 工作流

```text
- [ ] 读中文规范 + schema-lint-rules
- [ ] 确认所选表的物理身份（已明确表名时无需遍历全 schema）
- [ ] information_schema 列类型 / COMMENT / PRI
- [ ] 抽样：日期范围、关键枚举（platform 等）、行数
- [ ] 区分来源 grain、真实物理主键和取全游标资格；以结构和已确认口径起草，不从样本拼造唯一键
- [ ] 判 JOIN：仅事实→维 / 维→事实 / 1:1 才写 joins；事实↔事实期间对齐不写 joins
- [ ] 写 Manifest：tables + columns + descriptions(中文) +（合法）joins
- [ ] 写必要 source 字段及已确认业务定义；grain 未确认时可省略并保留 WARN／待确认，不为消除 WARN 拼字段
- [ ] 每个 overlay 声明 `row_count` 度量（见下文「默认行数度量」）
- [ ] 中文自检
- [ ] 跑 scripts/lint-semantic-yaml.py（必须通过）
```

涉及 Hive／Doris 分区明细、NULL、重复或取全时，按需读 [分区明细合同](references/partition-detail-contract.md)。普通单表语义生成不要求先建设 Wiki、业务 Skill、Eval 全套资产。输出已有工程的最小维护候选时用 `--mode project`；首次上传用默认 `--mode upload`，两种模式不能混淆。

## Manifest 规则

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
    # joins 可选。relationship 仅 many_to_one|one_to_many|one_to_one
    # 禁止 many_to_many。事实↔事实仅期间对齐 → 省略 joins，描述写清对齐键。
    joins:
      - to: <other_source>
        "on": <等值条件>
        relationship: many_to_one   # 或 one_to_many / one_to_one
        source: formal
```

新上传 Manifest 的顶层／tables 节点不写 `grain`、`measures`、`segments`，派生列 `expr`／`role` 只放业务 overlay。`--mode project` 对历史混放仅报告待审，不据此倒推旧配置发布曾失败，也不自动迁移。

类型映射：`date/datetime/timestamp`→`time`；`varchar/text`→`string`；数值→`number`。

### JOIN 快速决策

| 场景 | 动作 |
|---|---|
| 事实 → 维度（FK） | `relationship: many_to_one` |
| 维度 → 事实 | `relationship: one_to_many` |
| 真一对一 | `relationship: one_to_one` |
| 两张明细事实表按 `fiscal_year`/`date` 对齐做杜邦等 | **不写 joins**；描述 + Wiki 写对齐键与公式 |

## Overlay / Source 规则（WebUI 上传包）

- `name` 与文件名一致（可与物理表同名）。
- **必须**有 `table: schema.table`（WebUI 分类器要求；缺则 `OVERLAY_MISSING_TABLE`）。
- 有 `table:` 时文件是 KTX **standalone**：必须自带 **全部物理列**及已确认的业务定义；未知业务 grain 可省略并保留 WARN，不能为消除告警编造键。measures／segments 按已确认需要编写，可选计算列须带 `expr`。
- 不要只写计算列却带 `table:`——发布时会报 `grain column(s) absent from physical table`。
- **预计算比率列**（行级 CAC、留存率、人均）禁止 `AVG`；measure 用 `sum/sum` 重算，并在中文 description 写明。
- 用户同义词写入中文描述（例：用户说 iOS → 过滤 `iphone`；新增-服务器 → `new_user_moji_cnt`）。
- 日期：写清业务时区；**不要把样本日期写死为唯一口径**。
- 跨表指标：单表算不清的，在表/字段中文描述里写清对齐键与公式，供 Wiki/Eval 引用。

### 默认行数度量 `row_count`（REQ-0232）

每个新生成的独立 source 文件声明一条行数度量，供问数方计记录数。它是聚合入口，不能推导为明细查询必须传度量；明细、预览与取全按当前实际可见工具和回执分别处理：

```yaml
measures:
  - name: row_count
    expr: count(1)
    description: "行数：表记录数（count(1)），不是业务对象去重数；分区表必须带分区过滤。"
```

- 名称固定 `row_count`；`expr` 固定 `count(1)`；描述以「行数：」开头，写明这是记录数而非业务对象去重数。
- 分区表（Hive／Doris 外表等）描述必须提醒带分区过滤，避免全表扫描。
- 若同名度量或同名列 `row_count` 已存在：不新增，在 README 列出冲突表（lint 对已有同名列放行）。
- 只用于新生成的文件；不批量改写已发布的 source（改度量会触发发布后的执行视图重载与回读）。
- 其他度量（金额、人数等）仍按业务口径另写，`row_count` 不替代它们。

## 从业务问题反查描述

- 在表级 descriptions.db 首句写出适用问题、粒度和不可证明的结论。短描述优先保留选源差异。不能假设长说明一定进入目录预览。
- 字段说明应解释对象与用途，不能只复述名称或让读者另找“统一契约”。区分渠道、供应商、内部标识与展示名。遇到同名多码、多个版本或快照错位，列出可核实的映射依据和未核项。
- 写清原单位、空值、换算和时间窗。比例、折数和百分数分别说明，业务规则未定时不按数值范围猜测。合同、报价、生效和结算区分用途，不固定全局优先级。
- 从业务方提供的独立定义准备[审查依据](../lucy-semantic-reviewer/SKILL.md)。示例字段和规则不得跨业务套用。关键项缺证时只产出标明待确认的草稿。
- 声明粒度须能解释一行代表什么。不得为消除警告填写全部字段，也不输出空 grain 数组。关联依据不足时不写 joins。

## 口径与勾稽（有业务材料时）

从问答样例/Owner 说明抽取并写入中文描述：

- 单位（人 vs 次 vs 美元 vs 比率）
- 双口径字段（如服务器 vs AF）及不等式关系
- 时间语义（cohort 日 vs 观察日）
- 聚合陷阱（跨端 sum 去重风险）
- 脏数规则（如留存率 >1、留存人数 > DAU）

无业务材料时：基于 COMMENT + 抽样保守起草，并在 README 列出「待 Owner 确认」项（中文）。

## 输出

```text
<output_dir>/
  <schema>.yaml
  <source>.yaml          # 每表一个
```

模板细节见 [manifest-overlay-notes.md](references/manifest-overlay-notes.md)。

## 交付门禁（未通过不得声称完成）

在仓库根或任意 cwd 执行（路径按本 Skill 所在位置解析）：

```bash
python3 <本 Skill 目录>/scripts/lint-semantic-yaml.py <output_dir>
```

- 退出码 `0`：仅静态检查通过；物理依据、业务确认、正式发布／执行代及原身份查询分别验收。缺证据保留待确认，不宣称客户已可用。
- 退出码非 `0`：按报错修改 YAML，**禁止**带着非法 `relationship` 交付。
- 有 Lucy 工程根且 connection 已就绪时，再跑 `ktx sl validate <source> --connection-id <conn>` 作增强校验。

另用[独立审查器](../lucy-semantic-reviewer/SKILL.md)检查释义与关键依据，结构通过不能抵消业务冲突。

命令按本 Skill 实际所在目录解析，不依赖调用 cwd；可选 `--physical-manifest <file.json> --connection-id <id> --json` 对照已提供的物理材料并给覆盖报告。没有契约或契约状态 unknown 时只报告 WARN／unknown，不从静态结果证明真实分区、唯一键或完整取全。物理契约格式见分区明细合同。
