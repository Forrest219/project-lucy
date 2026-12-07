# UAT-SUITE-MCP-DETAIL-FILTER-REF — 明细 grain 对齐与过滤值来源引用诚实

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-MCP-DETAIL-FILTER-REF` |
| 总账 | REQ-0183 |
| 合同版本 | Spec／Plan v1.1（2026-12-08 委托人裁定修订 SC-G05）；[修订记录](../../../../reviews/2026-12-04-req0183-document-revision.md) |
| 关联 | [Spec](../../../../specs/lucy-20261204-mcp-detail-grain-and-filter-ref-honesty-spec.md) · [Plan](../../../../plans/lucy-20261204-mcp-detail-grain-and-filter-ref-honesty-plan.md) · [正文](../../../../backlog/entries/REQ-0183-mcp-detail-grain-and-filter-ref-honesty.md) |
| 环境 | 本机或隔离 Docker **lean**；真实 Public MCP Proxy（如 `:57881`）；demo 可作基础，按下表补本地夹具；**不要求**浏览器；**不要求**腾讯云／客户 Hive／Doris |
| 验收面 | `suite-faces.json`：`faces=[mcp]`、`tier=strict`；不新增公开工具或参数形态 |
| MIP | 显式豁免（[suite-faces](../../suite-faces.json)）：验收形状／门禁／结果语义，不主张问数暖态性能；如主张该性能须另挂 [UAT-MIP](../mcp-inquiry-performance/suite.md) 与可比基线 |
| 结果 | **NOT PASS**（S4｜实现已落地，待验收。最新：[isolate lean](runs/2026-12-06-cursor-dfr-isolate.md) PASS 15／BLOCKED 2／PARTIAL 3；另见 [B2](runs/2026-12-05-cursor-b2-dfr.md)／[Day-0](runs/2026-12-04-codex-review-fixes-day0.md)。G05 真 no_grain、G08 隐藏 grain 台账仍 BLOCKED。≠ 功能合同收口；≠ 可上线） |

## 夹具与执行前置

开发授权已获得；夹具于本机 Docker 构造。以下均必需，不能以 demo 正好缺少为由改成可选。物理数据初始化仅限自有隔离库，禁止写客户库。

| 代号 | 定义与独立 oracle |
|---|---|
| K | 无独立 overlay grain，编译目录有可取证的主键或治理 grain；含相同业务投影值、不同完整行键的多行，固定 limit，预存期望行数／值。仅 grain 非空不算满足 K |
| O | 已发布非空 overlay grain 对照，含复合键／可空非键字段；记录声明和上游实际消费代次 |
| N | 编译与 overlay 真无治理 grain／主键的本地来源（有列、无 grain 键、无主键）；不能只删除 overlay 冒充。Spec v1.1：`no_grain`（零列）在 KTX 0.16 下不可发布，该分支由单测覆盖；本臂真实 MCP 预期 `row_identity_unproven` |
| D | 无主键、无治理唯一行标识，至少两行所有列完全相同；编译仅全列补 grain；oracle 保存重复条数。该臂预期诚实拒绝；K 的相同业务值多行必须成交，不能以拒绝 D 代替 K |
| E | 固定可见投影，构造完整 grain 引用未暴露列的可达版本；最终字段单测覆盖 overlay／fallback／兼容模式。若非法 overlay 组合被发布门禁阻止，保存拒绝回执并分列“该查询状态不可达”，用可达受限 grain 版本实际触发 MCP 最终字段拒绝；不能声称执行过不可达查询，不能将 G08 改为可选或只凭 CR／单测通过 |
| T | 钉选文本来源，预置 `CEO`、`SELECT * FROM biz.ceo_report`、另一已知可见来源名、已知但无权来源名及含引号文本；另有不匹配行。oracle 按原 contains／in 语义给出期望行键，另设必空取值 |
| A | 至少有仅钉选源可查的受限身份及合法对照身份；另造跨连接、＞4 来源、行策略／暴露／口径绑定硬线夹具。审计和回执脱敏，不输出 Token |

夹具数据摘要／schema、初始化来源及 oracle 存本次 `runs/` 附件；oracle 不能从被测 query 响应复制。记录默认关闭两个明细兼容开关；单独测试兼容臂时恢复环境。N／D／E 缺失均为必做 BLOCKED，整套不得 PASS。

## 必做用例（草案）

| 用例 | Spec | 判据摘要 |
|---|---|---|
| DFR-R0 | 前置 | healthy；记录 gitSha／dirty digest、镜像摘要、KTX 版本、MCP 入口、内容根、角色类、定义／执行代次、K/O/N/D/E/T/A oracle 与实际支持的参数形态；不得用探索 HEAD 代替运行镜像身份 |
| DFR-G01 | SC-G01 | K：省略 measures 与 measures=[] 两形态实际执行；行数／键／投影值／limit 对账，grain_row_projection＋grainOrigin 必须一致，不接受仅无错误码 |
| DFR-G02 | SC-G02 | K／N／D／E 各同参 explain 与 query 的明细规划／失败分类一致；解释不触发数据上游；其 ACL 放行不能冒充明细可用 |
| DFR-G03 | SC-G03 | K／O：read_source grain 集合＝成功 detailMode.grainFields；主键／治理来源依据、执行代次可复核；列集合相等不能单独通过 |
| DFR-G04 | SC-G04 | O：已发布 overlay 优先，复合 grain 完整；相同业务值的各行与 nullable 非键字段均正确，不能只看有结果 |
| DFR-G05 | SC-G05 | N 必做：detail_true_rows_unavailable／row_identity_unproven（Spec v1.1）、零查询上游，next_step 诚实；不能用仅无 overlay 的 K 夹具冒充 N；`no_grain` 分支引用本次候选单测证据分列 |
| DFR-G06 | SC-G06 | K／O 的显式业务 measures 成交，与独立聚合 oracle 对账；无明细注入污染 |
| DFR-G07 | SC-G07 | D 必做：row_identity_unproven、零查询上游、无成功 detailMode；读源／explain 可达，说明未完成逐行任务；K 同业务重复值真实多行成交 |
| DFR-G08 | SC-G08 | E 必做：overlay／fallback／兼容最终字段单测；可达受限 grain 的 MCP 拒绝、零查询上游、不泄露隐藏列；发布已拦的非法 overlay 分列其发布拒绝及查询不可达原因。恢复安全完整 grain 并发布后同一合法请求成交；单测与实际 MCP 证据分列 |
| DFR-G09 | SC-G09 | 本次候选发布失败／激活失败／回滚及在途切换，不混入未发布 grain；同名跨 schema 隔离；不可用错误与 no_grain 区分，恢复后成交；next_step 工具／来源确实已授权，无替代时不伪造 |
| DFR-G10 | SC-G10 | 缺 overlay／无键／合法空数组分别回退 K；坏 YAML／错误类型／未知列不回退，零查询上游；非空 overlay 优先；非 sibling 内容根必做 |
| DFR-F01 | SC-F01 | T：contains CEO 实际命中预置行，另测成功空集；行键集合与 oracle 相等，过滤不能被忽略 |
| DFR-F02 | SC-F02 | T：仅改 value 为 SQL 样文本，实际命中对应预置行、结果正确；来源集合只含钉选源，无 unresolved，无表达式执行 |
| DFR-F03 | SC-F03 | F01／F02／F07–F09 的全部合法形态双端同参：explain 放行且无数据执行，query 成交并对账；其他错误不能算通过 |
| DFR-F04 | SC-F04 | 未知源分别放 field／dimensions／order：相应引用／字段拒绝、零查询上游；移回 value 的合法对照成交 |
| DFR-F05 | SC-F05 | 跑次引用本次候选单测：两集合均排除值、均保留引用；覆盖已知／无权／未知表名。单测不替代 F01／F02／F07–F09 的真实成交 |
| DFR-F06 | SC-F06 | 本次候选重放跨连接／＞4 来源／ACL／行权限／暴露／绑定拒绝及合法对照，保留正确失败类别和零查询上游。旧 ESCAPE／SAG 仅提供夹具／脚本参考 |
| DFR-F07 | SC-F07 | T：已知可见表名字面、已知无权表名字面各实际命中；请求／forced_filters／绑定／sourceSelection 不增目标，拒绝及披露不泄露无权表；两臂分列 |
| DFR-F08 | SC-F08 | F02／F07／F09 在 filters 数组和整段 JSON 文本间切换，query 结果／explain 诊断等价；坏 JSON 规范拒绝、零上游；两种合法形态均实际执行 |
| DFR-F09 | SC-F09 | in.values 含已知／未知表名字面及 contains 引号文本，真实结果逐行对账；单测附 false／数字／null 类型证据，不把这些改写成字符串或表达式 |
| DFR-F10 | SC-F10 | 单测覆盖三内部工具×filters／where 与嵌套 value 键引用负控；真实 tools/list 未新增 sl_query，公开参数形态不扩展，不支持的 where／树形请求维持既有规范拒绝且无上游 |

## 执行与 oracle

1. 先 R0；Day-0 优先 G01／F02／F07、G07 双臂及 G08 核心负控。Day-0 通过仅表示该子集，不作整套 PASS。
2. G01 选择小数据全集且 limit 大于夹具行数，再补低 limit 对照；先按行键排序再比较多重集，禁止把 Set 去重后的相等当作逐行相等。G04 包含复合键；D 的完全重复行数量由独立种子确定。
3. F 正例默认带合法业务 measure／dimensions，以隔离 grain 缺陷；在 K 上另将 F02 与无 measures 明细交叉重放。每个合法分支都断言执行成功、无工具错误、期望非空／空集及过滤后行键。不能仅断言 reason 不含 source_ambiguity_gate。
4. 坏 JSON／未知引用／隐藏 grain 等负控需记录上游 query 调用计数或同等可复查观测为 0；explain 同样应为零数据执行。read_source 的元数据访问与 query 计数分列。
5. 补齐其余必做项，发布／失败／回滚只在自有隔离栈操作；还原配置并重放 G01／G04／F02，证明合法主路径仍成交。

F07 的“不泄露无权来源”按结构化来源／授权／修复字段核对，不从权限目录新增元数据；合法过滤值及已授权结果中原本就有的同名文本应完整保留，不能按整包包含该名字面就判越权。

## 判定纪律

- 修前基线可记 FAIL（证明缺陷仍在）；不得把 Code Review 写成 PASS。
- 用「给 people 临时写 overlay」凑 G01 通过 → 失败（掩盖产品缺陷）。
- F 正例换成 table_forbidden／invalid_arguments 等其他失败，或 filter 被吞后无条件成功 → FAIL。
- K 的 G01 拒绝 → FAIL；不能把 K 偷换成仅全列补全的 D。D 正确拒绝不能证明逐行任务完成。
- 全部 20 条 SC 与子臂均必做。任一 FAIL／BLOCKED 必须保留，整套不得 PASS／PASS WITH GAP；夹具缺失不是跳过安全／真明细负控的理由。
- 全部必做项通过且有本次候选证据后才可更新 INDEX；历史 PASS、单测输出或本次文档门禁均不能代替 MCP 跑次。
- lean 形状 PASS ≠ 规模／Hive 压力已验。

## 跑次

| 日期 | 跑次 | 结果 |
|---|---|---|
| 2026-12-04 | [codex-review-fixes-day0](runs/2026-12-04-codex-review-fixes-day0.md) | NOT PASS（Day-0 子集） |
| 2026-12-05 | [cursor-b2-dfr](runs/2026-12-05-cursor-b2-dfr.md) | NOT PASS（B2 lean；见 SC 表） |
| 2026-12-06 | [cursor-dfr-isolate](runs/2026-12-06-cursor-dfr-isolate.md) | NOT PASS（isolate lean；PASS 15／BLOCKED 2／PARTIAL 3） |

## 证据纪律

- 可保存 query／explain 拒绝原文与成功 SQL 摘要；禁止 Token 原文。
- 成功 SQL／回执只包含本身份可见字段；隐藏 grain 的负控不得把被排除列名复制到客户可见报告。原始内部诊断按既有权限存放。
- 真实 Public MCP 加内部采集器单测；不得把客户腾讯云不可达写成套件 BLOCKED 的唯一理由（环境合同＝本地 Docker）。本轮未执行任何用例。
