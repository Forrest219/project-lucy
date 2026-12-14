# 0.42 客户 Skill 与语义配置规范探查

日期：2026-12-12。来源：委托人补充“除了产品能力之外，还需要用户的语义配置符合规范”，要求在验证过程中探查现有 Skill，为客户更新与 0.42 匹配的一批 Skill。

**结论：应按“产品能力＋规范语义配置＋匹配的作者／问数指导”联合验收。现有作者 Skill 需要更新，尚不能证明已匹配 0.42。** 本次完成只读探查和现有静态校验器的小夹具试验，没有修改 Skill、产品代码或客户生效配置，没有发布客户包，也没有执行新一轮运行 UAT。

[前轮运行报告](../qa/uat/suites/hive-partition-upgrade/runs/2026-12-12-v042-three-batch/report.md)的 FAIL 保留。规范配置是使用前提之一；本轮已证实的重复行丢失、保留字错误仍需按产品合同解决。不能因作者指导有缺口，将全部失败追溯为客户配置错误。

## 已找到的资产

| 资产 | 实际位置／职责 | 当前结论 |
|---|---|---|
| 仓库作者源 | [.cursor/skills 索引](../../.cursor/skills/README.md)：config-package、semantic-author、wiki-author、eval-author | 给有文件读写能力的编码 Agent 生成配置；不是自动被 Lucy 问数加载的业务 Skill |
| 问数业务 Skill | 根 `skills/`；通过主 `/mcp` 的 `lucy_skill_search`／`lucy_skill_read` 读取已发布且获授权对象 | 与本地作者目录分开；不依赖 KTX 自动加载或旧 `/mcp/skills` passthrough，见[治理](../governance/DEVELOPMENT.md#L815) |
| 归档作者包样本 | `WIP@坚果云/存档/202808-lucy-test/skills/`，5 入口／23 文件；额外有 semantic-layer 和全包校验脚本 | 自称面向客户的样本，根 README 明确所在工程用于本地测试；未证明实际交付日期、客户持有版本或 0.42 兼容，目录名不是交付时间证据 |
| 语义评估素材 | `lucy-uat-mj/30-semantics/` | 有逐表 Before／未应用候选 After、DDL、范围画像和负责人记录；不少改配后测试仍 NOT RUN，历史导出不能当作今天生效配置 |
| 既有升级设计 | [REQ-0180](../backlog/entries/REQ-0180-customer-authoring-skills.md)、[Spec](../specs/lucy-20261203-customer-authoring-skills-spec.md)、[REQ-0181](../backlog/entries/REQ-0181-authoring-skills-extended-compatibility.md) | 当前 Spec S0，0.45 P1-B 是文档优化；不等于已交付 0.42 作者包，也不自动调入整套未来范围 |

两套四个重名作者均有字节差异，不能简单认定仓库版本更新。归档版本为 config-package v0.2、semantic-author v0.3、wiki-author v0.2、eval-author v0.2、semantic-layer v0.3，未见 `authoring-kit.json`。资产路径、版本和哈希见[清单](evidence/2026-12-12-v042-customer-skill-audit/asset-inventory.json)。REQ-0180 的历史包缺口现在可补充为“发现样本待认证”，不能自动关闭迁移兼容缺口。

## 0.42 更新需要覆盖的差距

| 主题 | 探查发现 | 拟更新要求／责任 |
|---|---|---|
| 来源粒度与主键 | [semantic-author](../../.cursor/skills/lucy-semantic-author/SKILL.md#L52)仍写“推断 grain（主键）”；[术语标准](../../webui/docs/00-product-terminology-standard.md#L870)区分二者 | 根据物理结构和业务确认声明来源粒度；真实 PRIMARY、候选唯一键、grain 分列。小样本不能证明全范围唯一，不造键、不删 NULL／重复，不把全部列机械填作 grain |
| 结构与业务扩展 | [治理](../governance/DEVELOPMENT.md#L695)区分 Manifest 与 overlay；作者另有带 table 的 standalone 上传模式 | 明确输出模式，保留全部物理列、类型、nullable、列序、物理分区证据；派生列和业务扩展按实际加载合同落位。不能把日期字段名称当作物理分区证明 |
| 分区业务语义 | 两套作者缺完整 Hive／ORC 分区明细链；仓库仅提醒带分区过滤 | 记录物理分区键、值格式、时间语义／时区、已知覆盖与空桶、刷新状态；业务确认与未知分列。`partitionKey` 等运维配置字段不可擅自塞进语义 YAML |
| 明细、预览、聚合 | [row_count 指导](../../.cursor/skills/lucy-semantic-author/SKILL.md#L111)仍以“至少有一个度量”为由；[fallback 指导](../../webui/config/data-qa-instructions.md#L99)仍将 grain＋技术 COUNT 描述为保持行粒度 | 区分物理明细、粒度投影、业务聚合；row_count 保留为记录数入口，不能要求用户取明细时主动加 COUNT／MAX。以 [REQ-0244](../specs/lucy-20261211-hezhou-detail-gap-closure-spec.md#L25) 的重复保留合同核对运行说明；本次未改运行时指导 |
| 取全资格 | 两套作者均无固定视图、文件证明及完整取全协议说明 | 引用[固定取全 Runbook](../runbooks/frozen-detail-config.md)，由运维提供并验证只读视图、HMS 位置、文件／快照 SHA 和来源绑定。语义 grain 不代替资格，静态声明 immutable 不构成证明 |
| 取全用法 | 原来源六类任务 unsupported，控制配置则全部完成 | 能力以 tools/list 为准；`lucy_fetch_detail` 按 resumeToken／batchId 续取与重放，仅 complete=true 称取完。unsupported 时预览仍可用，但原取全目标未完成；1000／10000 是身份预览围栏，不是累计取全上限 |
| 无业务唯一键／NULL | 归档作者已比仓库更明确区分真实 PRIMARY 与 overlay grain，但仍缺现行 ORC 资格链 | 已验证非空唯一键走 keyset；无业务唯一键只在已验证 ORC 固定视图上使用 frozen_ordinal，内部序号不是业务主键。隐藏排序列、类型、两级分区限制如实披露 |
| 字段与恢复 | 三段式字段并非当前执行合同；发布、凭据和连接对象恢复是不同阶段 | 从可读 source 取得字段，按正式建议纠正引用；保留原拒绝与替代结果。按 recovery 的 owner／action／phase／executionStatus 处理，不反复盲重试、改过滤或 reindex，不由作者 Skill 自动扩权 |
| Wiki／业务 Skill 权限 | [Wiki 作者](../../.cursor/skills/lucy-wiki-author/SKILL.md#L47)只有 visibility／sl_refs | Wiki 的 allowed_roles 与业务 Skill 的 roles_allowed 分开，发布状态和 Role 工具通道同时验；引用来源不自动授予权限，不代客户确认全角色可见 |
| Eval 与工具名 | [Eval 模板](../../.cursor/skills/lucy-eval-author/references/case-template.md#L40)仍要求 sl_query | 冻结真实 Lucy tools/list 和完整调用名，使用当前主面；同步核对 Eval 导入 schema 与 runner，不能只替换字符串便称兼容。增加重复、NULL、空集、双身份限额、取全终态与合法路径对照 |
| 包版本和出口 | 归档与维护源不同，无统一兼容证明；[作者出口](../../.cursor/skills/lucy-semantic-author/SKILL.md#L158)把 lint 0 写成可交付 | 单列作者包版本、文件摘要、Lucy 产品版本／候选摘要、宿主、依赖和精确工具映射。静态通过、成功发布、运行生效、原身份完成任务分别给结果 |

普通单表简单问题只需要必要语义资产，不应强制每张表先建齐 Wiki、业务 Skill 和 Eval 才能查询。作者包可提供完整能力；问数侧仅在任务需要规程时检索业务 Skill，避免增加所有问数的前置调用。

## 现有静态校验器的实际试验

运行当前 `lint-semantic-yaml.py`，使用 6 个自造名称的最小 YAML，无业务行、无凭据。输入和 stdout／exit code 全部保存在[静态试验](evidence/2026-12-12-v042-customer-skill-audit/static-lint-probe.json)，脚本未修改。

| 输入 | 退出码 | 解释 |
|---|---:|---|
| 合法形状正控 | 0 | 有限语法通过，不证明真实 DDL／发布／数据正确 |
| grain 引用不存在列 | 1 | 现有列引用检查有效 |
| 无 grain | 0 | 脚本不要求该字段；是否适合具体明细任务须另验，不能据此将所有无 grain 来源判非法 |
| 声明分区用途但没有物理分区证明 | 0 | 静态脚本不证明分区事实；字段名 dt 也不是证明 |
| row_count 使用 count(payload) | 0 | 脚本比作者要求的固定 count(1) 更宽；该表达式可能排除 NULL，不能默认当作记录数 |
| join 指向本包未提供目标 | 0 | 只通过枚举／非空检查；跨文件引用闭合仍需上下文验证 |

这是校验器覆盖探针，不是产品运行 UAT，也不是“6 个配置有 5 个可交付”。唯一性、非空、物理完整性、文件不变性与权限都不能靠这类 lint 单独证明。

## 拟采用的联合复验

固定本轮确认的候选摘要，复用数据卷；独立取同范围数据库真值，保留原材料与原失败。前轮环境已 down，本次未重启。

| 对照 | 配置 | 作者／问数 Skill | 要回答的问题 |
|---|---|---|---|
| C0 | 冻结原配置 | 原包样本 | 保留可追溯基线，不删除原失败 |
| C1 | 经物理证据及业务确认的规范配置 | 原包样本 | 单独量出配置规范化的效果 |
| C2 | 与 C1 相同的规范配置 | 新的 0.42 匹配包 | 真实 Agent 是否能生成／维护并正确消费配置，是否减少误用和人工步骤 |

镜像、身份、物理数据、原问法与范围保持一致；每臂另记配置和包摘要、有效发布／执行代。需要改数据或支持资产时另列新条件，不与原臂混算。只改默认 schema 才成功的路径应登记为替代路径，不当作跨 schema 产品问题已修复。

拟补的验收点（尚未执行，不扩写前轮 47＋20 的已测分母）：

1. 真实编码 Agent 依新版作者生成配置，检查原表／列／类型／分区、业务粒度、单位和覆盖说明；待业务确认项明确列出。
2. 通过目标版本静态及引用校验，经正式入口发布；可读配置摘要、权威代和实际执行代一致。
3. 原业务身份用原问法完成预览，独立对账列序、值、多重集、NULL 和重复次数，含跨 schema 与 native Doris；explain 和实际执行分验。
4. 具资格的原来源六类取全双身份完成，逐分区及完整多重集对账；未具资格的正确拒绝和合法预览另验，不回填原目标通过。
5. 同时验证权限、类型、两级分区、文件／发布变化、权限收窄和恢复；结果未知不假称完成。
6. 新版 Eval 能实际调用当前工具并识别错数／未取完；脚本退出 0 或 Agent 正常退出不自动等于业务断言 PASS。
7. 对原来源 S1／S3 做真实 Agent 连续追问，记录首次配置、修改一条规则和问数的人工步骤与耗时；DQC 另补扫描代表性。

本轮建议最小更新语义作者、配置包编排、Wiki 作者、Eval 作者及共享校验／示例，复用既有 Runbook；业务 Skill 作者和完整独立 kit 的未来范围先与 REQ-0180／0181 去重，不默认全部纳入本次。实施前需要形成具体更新清单与计划，按现行治理完成授权后再改 Skill 和配置。本次请求已足够授权探查，无须为只读探查另行确认。

本次补充没有豁免前轮任何未通过项，没有将语义优化草案标为生效，也没有将尚未制作的新版包标为可交付。
