# 分区明细配置作者的 0.42 兼容维护

| 元数据 | 内容 |
|---|---|
| 文档类型 | 功能 Spec |
| 版本 | v0.1 / 2026-12-12 |
| 稳定 ID | [REQ-0256](../backlog/entries/REQ-0256-partition-detail-authoring-compatibility.md) |
| 台账号 | 无 |
| 阶段 | S5 |
| 状态 | S5｜PASS WITH GAP。四作者最小兼容维护与静态基线通过（Python 15／Node 2／Skill quick_validate 4；17 源静态 0 error）；真实作者生成→发布读回→原身份消费为明列 gap；4 来源（admin_vip／tblu 历史 DDL、finance／marketingapi unknown）与 MIP 按委托人不强制。收口记录见 [2026-12-13-req0255-0256-s5-closure-record.md](../reviews/2026-12-13-req0255-0256-s5-closure-record.md)。 |
| 目标版本 | v0.42.0 |
| 授权边界 | 委托人 2026-12-12 授权落盘优化计划并以多 Agent 从产品、UAT 环境及语义并行推进；本条承接四类作者及静态校验的最小兼容维护。根执行者复核本条设计后实施；不改客户生效配置、不代签业务口径，不制作或升级 Lucy 镜像。 |
| 配对 Plan | [实施 Plan](../plans/lucy-20261212-partition-detail-authoring-compatibility-plan.md)；[三线总 Plan](../plans/lucy-20261212-partition-detail-three-track-remediation-plan.md) |
| 证据基线 | [作者探查](../reviews/2026-12-12-v042-customer-skill-semantic-audit.md)；[三层分析](../reviews/2026-12-12-v042-failure-causes-and-actions.md)，基线提交 5b6d0237 |
| 验收 | SC-01–SC-07；[三线套件](../qa/uat/suites/partition-detail-three-track/suite.md) **PASS WITH GAP**；[2026-12-13 S5 重建跑次](../qa/uat/suites/partition-detail-three-track/runs/2026-12-13-s5-rebuild/report.md)；SC-07 真实作者消费为 gap；原 Hive 47＋20 为冻结对照 |

## 闭口层级

- 层级：功能合同
- 本条承诺：配置作者在现有四类 Skill 中能按 Lucy 0.42 分区明细合同生成可审阅候选，并准确区分静态检查、物理证明、业务确认和实际消费状态。
- 本条出口：SC-01–SC-07，包含确定性校验反例和目标身份的真实生成／发布／消费验收；本阶段完成代码与离线证据后交统一镜像复测，不提前标记功能收口。
- 不在本条出口：REQ-0180 的独立五作者 kit、REQ-0181 的维护包往返及历史客户布局认证、REQ-0254 的客户端接入、运维固定视图创建、产品明细路由修复、客户现场配置写入和整候选发布取证。
- 上线关系：本条收口不表示可上线。

## 范围与现状

现有维护源是 `.cursor/skills/lucy-semantic-author`、`lucy-config-package`、`lucy-wiki-author`、`lucy-eval-author`。本条保留四入口及其调用方式，新增规则按需放入引用文件；不把本地作者目录当成 Lucy 已发布业务 Skill，不强制所有简单查询先建立 Wiki、Skill、Eval 全套资产。

现状缺口包括 grain 被称主键、row_count 被解释为明细必需度量、静态 lint 0 被称可交付、Eval 模板缺 canonical suite 头并要求旧 sl_query、Wiki 模板缺对象 ACL。既有静态探针还显示 count(payload) 被接受为 row_count、缺粒度或物理分区证明没有被如实披露。

最低充分夹具档为 lean，复用三线计划已核对的 named volume。当前阶段只用自造无业务行的静态夹具，不启动 Docker；原 47 题和 20 横向断言、原运行回执均冻结不改。后续真实消费若涉及 WebUI 上传操作，按既有套件补前台浏览器和页面／API 分列计时。

## 作者合同

1. **来源与粒度**：读取真实物理结构和已有 effective 语义，分清 Manifest、普通 overlay 与带 table 的 standalone 上传资产。grain 是来源粒度，不是物理主键；NULL、空串和重复本身不判配置非法，不从小样本或全部列拼造唯一键。
2. **分区与时间**：物理分区键、值格式及类型来自 DDL／扫描证明；业务日期、快照日期、时区、空桶及覆盖说明有来源，未知列待确认。静态脚本不从字段名 dt 推断物理分区。
3. **明细与取全**：row_count 保留为记录数聚合入口，新生成资产仍按既有 REQ-0232 声明 count(1)，不要求明细查询传该度量。固定读视图、reader 权限、HMS／文件 SHA、keyset 或 frozen_ordinal 资格由[既有 Runbook](../runbooks/frozen-detail-config.md)负责，不写进 grain 代替证明。仅 complete=true 表示取完。
4. **权限与工具**：Wiki allowed_roles 与业务 Skill roles_allowed 分开，引用来源不授予权限；客户确认对象角色及发布状态。使用主 /mcp 的实际 tools/list，精确记录服务器工具名与客户端完整调用名，不恢复 /mcp/skills，不接受未知别名。
5. **检查出口**：静态语法、可选物理对账、引用闭合、业务确认、正式发布／执行代和原身份消费分别给结果。缺物理契约时 WARN／unknown，不虚构类型或分区；静态 0 不代表业务正确或运行兼容。

## 核心流程（伪代码）

```text
根据任务选必要作者；已知上下文不重复询问
读取 effective Before + 物理来源材料 + 已确认业务说明
选择 standalone-upload 或既有工程 overlay 模式，保留源身份
起草最小语义差异；逐项标记 confirmed / needs_review / unknown
若是分区明细任务，读取条件性规程，分离语义与运维取全资产
生成必要 Wiki / Eval；角色和工具名仅取明确输入或实际发现
运行形状与引用校验
若显式传物理契约，比较物理列完整性、类型及声明的分区键
缺契约或未知字段 => WARN + coverage，不提升为 verified
错误 => 修正候选，不发布；成功 => 仅报告静态检查通过及缺口
统一镜像复测：正式导入/发布读回 -> 原身份预览/取全 -> 独立多重集
```

可选物理契约为独立 JSON，不注入产品语义 YAML。按 sourceName／physicalTable 定位；多连接同名目标必须消歧，不擅自选择。支持字段与 UAT 线确定的 manifest 保持兼容，verified 只表示输入已提供其证明，脚本仍不替代实时 DDL／数据验证。未知合同不阻断已有合法静态生成路径，但必须披露未验证范围。

## 验收

| ID | 必须证实 | 本阶段与后续出口 |
|---|---|---|
| SC-01 | 四作者保留原任务入口；分区明细按需引入规程，grain／PK／游标资格分列，row_count 不改明细意图 | 静态审阅＋独立作者场景；真实消费者留统一复测 |
| SC-02 | 静态脚本拒绝 row_count=count(nullable)、未知 grain 列、重复列及错误结构；合法含 NULL／重复的业务粒度不被伪唯一要求阻断 | 确定性正负例；不以样本唯一代替证明 |
| SC-03 | 可选物理契约检测缺列／类型或分区列引用冲突；无契约／unknown 明确 WARN／coverage；同名来源不静默选错 | 离线真实输入输出；独立 DDL 事实仍待运行复核 |
| SC-04 | Wiki 模板区分 allowed_roles 与 roles_allowed，保留旧 ACL 采用流程，不因 sl_refs 自动授权；普通问数不增加全套资产前置 | 模板／场景检查；导入与越权／合法身份消费留统一复测 |
| SC-05 | Eval 模板通过现有 canonical v1 parser，工具断言用当前 Lucy 工具精确名；未知宿主映射、缺成功结果及 incomplete 不记任务通过 | parser／fixture 正负例；不修改公共 eval runner 来迁就模板 |
| SC-06 | 17 原来源有可审阅清单：Before 来源与哈希、表卡/Owner、最小候选意图、待确认项；私有候选留 inbox，正式文档不复制完整私有语义或业务行 | 17 唯一精确来源、完整覆盖及 SHA 检查；Owner 业务确认保持显式待办 |
| SC-07 | 同候选固定配置和身份，对照旧／规范配置与新版作者；正式发布读回，实际问数／按需 Skill 消费、原六类取全和拒绝对照分验 | 统一镜像升级后执行；当前 NOT RUN，不用静态结果填 PASS |

## 受影响画像

| 画像 | 变化 | 判定 | 验收 |
|---|---|---|---|
| 问数方 | 明确预览／完整目标和有效下一步，普通简单题不增加额外资产门槛 | ↑ | SC-01／07 |
| 治理方 | 用最小差异和证据维护粒度、单位、授权，未知不会被伪造为已确认 | ↑ | SC-02–06 |
| 运维方 | 固定视图和连接凭据责任明确，业务作者不输出运维秘密或虚假资格 | ↑ | SC-03／07 |
| 管理层 | 区分文件生成、发布生效、原用户任务与发布标准 | ↑ | SC-06／07 |

## 交互合同（豁免）

- 豁免理由：本条只维护本地作者文件、CLI 校验及离线审阅资产，不新增或改动 WebUI 页面、API、MCP 工具参数或运行时导航；现有上传页面行为不变。
- 替代验收：SC-01–06 的静态／离线和作者场景，SC-07 由统一镜像复测补真实入口；若实施触及 WebUI 可见面，先补交互合同及浏览器计时再推进。

## Terminology Compliance

This feature follows [Lucy terminology standard](../../webui/docs/00-product-terminology-standard.md).

New terms: 无。沿用来源粒度、主键、明细、预览、取全、未完成及现有对象授权字段，不将内部固定视图序号称业务主键。

## 变更记录

- 2026-12-12：从已证实作者缺口收敛最小 0.42 兼容维护；REQ-0180／0181 的更大范围与 REQ-0254 接入功能不变。
