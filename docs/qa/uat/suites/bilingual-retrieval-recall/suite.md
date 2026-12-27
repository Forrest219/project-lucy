# UAT-SUITE-BILINGUAL-RETRIEVAL-RECALL — 中英双语检索召回

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-BILINGUAL-RETRIEVAL-RECALL` |
| 总账 | REQ-0227 |
| 合同版本 | Spec／Plan v0.1（S5） |
| 关联 | [Spec](../../../../specs/lucy-20261209-bilingual-retrieval-recall-spec.md) · [Plan](../../../../plans/lucy-20261209-bilingual-retrieval-recall-plan.md) · [正文](../../../../backlog/entries/REQ-0227-bilingual-zh-en-retrieval-recall.md) · [验证记录](../../../../reviews/2026-12-09-chinese-retrieval-recall-verification.md) |
| 环境 | **E1** 隔离本机 Docker（基线镜像 B＋候选镜像 A，同一份资产，不触碰 demo 数据卷）；**E2** KSCC 现场重跑——**已取消**（委托人 2026-12-09：隔离栈 A／B 真实运行即是 E2 本身）；真实纯 MCP＋CLI；`ksxc` 载体；不要求浏览器 |
| 验收面 | `suite-faces.json`：`faces=[mcp]`、`tier=strict` |
| 结果 | **PASS WITH GAP**（2026-12-09，[收口记录](../../../../reviews/2026-12-09-req0227-s5-closure-record.md)；必做用例无 FAIL／BLOCKED／NOT RUN。缺口：BRR-06 智能体端到端收益未证明（委托人已接受）；Skill 检索面转 REQ-0234（BRR-10 只报告）；万表档不跑、E2 取消（委托人裁定）。≠ 可上线） |

## 判定主轴

本套件以**真实问询对照**为主证据：B 臂＝未打补丁（现状），A 臂＝候选。收口不以 Code Review 或单测为依据（委托人 2026-12-09：真实问询比升级 code review 重要）。每个召回结论都必须能回答「同一题在 B 臂得到什么、在 A 臂得到什么、oracle 期望什么」。

## 夹具与执行前置

缺任一项，依赖它的用例或臂记 BLOCKED，整套不得 PASS。令牌只存本机私有位置，跑次中只写令牌标签。

| 代号 | 定义与独立 oracle | 缺失时 |
|---|---|---|
| B | 基线镜像（未打补丁，KTX 0.16.0；`project-lucy:demo` 当前等价物或 `project-lucy:debug-main`） | 整套 BLOCKED |
| A | 候选镜像（含补丁，按重建规则产出；ID 与 healthy 记入 R0） | 整套 BLOCKED |
| K-A | 脱敏的 KSCC 语义层／Wiki／Skill 资产导出（不含连接密钥），可同时灌入 B 与 A | KSCC 资产臂 BLOCKED（demo superstore／`uat_fresh_*` 资产臂可独立执行，但不替代 KSCC 臂）；**E2 已取消，本行不再适用** |
| K-T | KSCC 上具备 Wiki 读权限的 MCP 令牌，使 `wiki_search` 的 `results` 非空 | E2 命中页正确性 BLOCKED（基线已证明现令牌 `results` 恒空）；**E2 已取消，本行不再适用** |
| K-Q | KSCC `lucy_query` 在 60 秒内成交（基线时两次超时） | E2 问数面臂 BLOCKED；**E2 已取消，本行不再适用** |
| Q | 中英成对题库：L1 字面／L2 同义词／L3 句式／L4 中英混合／L5 英文回归。**合成夹具题库已就绪**（[fixtures/queries.json](fixtures/README.md)，28 题）；KSCC 资产题库 ≥40 条待 K-A 后冻结；每条的期望来源、measure、Wiki 页、Skill 由 oracle 预先冻结 | 整套 BLOCKED |
| F | 合成夹具（[fixtures/](fixtures/README.md)）：10 页 Wiki、7 个 Skill、2 个语义源；覆盖「多文件」与「多问法」，用于召回、覆盖率、稳定性三项度量 | 整套 BLOCKED |
| N | 噪声负控题库：≥10 条与夹具无关的中文问法（含「这个是多少」类通用虚词句式） | BRR-05 BLOCKED |
| I | 真实问询脚本：≥5 条依赖中文口径检索、≥3 条纯事实问题；各自的独立期望答案（`fixtures/agent-questions.json`，已冻结） | 已满足（2026-12-09） |
| H | `ksxc` 载体，隔离配置，可导出工具调用日志（`fixtures/agent-run.mjs`；须用 `KSXC_HOME`，见 BRR-06 跑次） | 已满足（2026-12-09） |
| ID-R | 受限身份（授权集合小于全权身份）与全权身份各一枚令牌 | BRR-07 BLOCKED |
| S | 规模夹具：Wiki 300／1000 页、2000 表（[scale-baseline](../../scale-baseline.md)）；万表档委托人 2026-12-09 裁定不跑（功能稳定性与表数量无关） | BRR-08 BLOCKED |
| O | 独立 oracle：用 `sqlite3` 直查索引文本与题库期望，不取自被测接口返回值 | 整套 BLOCKED |

## 题库分层与种子

| 层 | 含义 | 判定 | 种子（KSCC，期望来源 `kc_financial_fact`） |
|---|---|---|---|
| L1 | 字面：查询汉字串能在索引文本中字面出现 | 门槛（建议 Recall@5≥90%，OQ-2 冻结） | `营业收入`→`total_revenue`；`毛利率`→`gross_margin`；`自由现金流`→`simple_free_cash_flow`；`公有云服务收入`→`public_cloud_revenue`；`归属于控股股东的净利润`→`attributable_parent_net_profit` |
| L2 | 同义词：文本不含查询词的近义说法 | **只报告，不设门槛** | `营收`（文本为「营业收入」）；`赚了多少`；`收入占比` |
| L3 | 句式：口语整句含字面词 | 门槛（建议≥70%） | `金山云近三个财年的毛利率是多少`；`资产负债平衡差额怎么算` |
| L4 | 中英混合 | 门槛（建议≥90%） | `ROE 的杜邦分解怎么算`；`gross margin 毛利率口径` |
| L5 | 英文回归 | A／B 逐项相同 | `gross margin`、`total revenue`、`free cash flow`、`net profit` |

demo 资产种子（superstore，已在本机复现）：`销售总额`→`total_sales`、`利润率`→`profit_margin` 的 L1；`营收` 的 L2（文本无该词）。Wiki 页期望键在 K-A／K-T 就绪后由 oracle 补入。

## 必做用例

| 用例 | Spec | 判据摘要 |
|---|---|---|
| BRR-R0 | 前置 | 记录 B／A 镜像 ID、gitSha（含 dirty 标记）、KTX 版本、环境档位（lean／scale）、MCP 地址、令牌标签；Docker healthy 且 health 数据真实 ready；`ktx status` 记录 Embeddings 状态（决定语义路是否可用） |
| BRR-01 | SC-01 | 补丁后制品内真实加载 `normalizeSearchQuery`：纯中文词项非空；≥200 条英文／标识符问法与 B 逐项相同；中英混合取并集；词项上限、全角标点、汉字夹数字、空串不抛错；其他非 ASCII 仍为分隔符 |
| BRR-02 | SC-02 | A 镜像内 5 个 `dist` 文件含同一标记（镜像内核验，不接受源码或 `docker cp`）；补丁幂等；锚点缺失、命中数不为 1、版本不在列表均非零退出并写明文件与锚点；`ktx --version` 为受支持版本 |
| BRR-03 | SC-03 | E1：Q 在 B／A 两臂各跑一次，经 `ktx sl`／`ktx wiki`（取 `lanes`、`matchReasons`）与 MCP `wiki_search`；对 oracle 判 Recall@5，L1／L3／L4 对门槛，L2 单列报告；E2：KSCC 同题库，K-T 核对命中页正确性。**B 臂为 FAIL 属预期（证明缺陷）** |
| BRR-04 | SC-04 | L5 英文问法在 B／A 两臂结果集合与顺序逐项相同；`lanes` 结构与可用状态不变；纯英文问法耗时容差内；既有英文冒烟必过项全绿 |
| BRR-05 | SC-05 | N（≥10 条中文无意义问法）的每条在 A 臂 top-5 不出现仅靠通用虚词二元组命中的结果；失败回 Spec D3⑥ 重选缓解规则，不放宽判据。英文无意义问法只对照 A／B 是否相同，不作补丁门槛 |
| BRR-06 | SC-06 | H 在 B／A 两臂跑 I：依赖口径检索的问题在 A 臂经 `wiki_search` 取得口径并答对（对独立期望答案）；纯事实问题仍走 `lucy_catalog`→`lucy_read_source`→`lucy_query`，无新增强制检索步骤，无新增拒绝；每题≥3 次，核对调用轨迹。E2 数据面臂待 K-Q |
| BRR-07 | SC-07 | ID-R 与全权身份用同一中文问法：返回页与来源集合仍受同一授权约束；中文问法不得让受限身份看到英文问法看不到的页 |
| BRR-08 | SC-08 | 规模夹具 S 下 A 臂中文问法 `wiki_search`／`ktx sl` 延迟对照 B 臂同规模英文问法；记录词项数与扫描量；挂 `UAT-MIP-*` 或登记 `mip exempt`；阈值按 OQ-2 冻结后判定，未冻结前只记录 |
| BRR-10 | OQ-7 | **Skill 检索面（只报告，OQ-7 裁定前不设门槛）**：同一份 F 夹具与题库经真实 `lucy_skill_search` 在 B／A 两臂跑，报告 Recall@5、覆盖率与稳定性；短触发词命中、整句 0 命中的现状须逐题列出；英文对照 E04／E05 必须同表 |
| BRR-09 | SC-09 | 补丁清单与「例外措辞」文档同步；`lint:spec-docs`、`lint:terminology`、补丁单测、`root-test-registry.json` 登记全绿 |

## 度量三件套（召回、覆盖、稳定）

单题或单文件命中无法说明质量。BRR-03／BRR-06／BRR-10 必须同时报告：

| 指标 | 门槛口径 |
|---|---|
| 召回 | 分层 Recall@5 与 MRR（L1／L3／L4 对 OQ-2 冻结门槛；L5 A／B 逐项相同） |
| 覆盖率 | 全部期望 Wiki 页／Skill 中被至少一题召回的比例；A 臂须覆盖夹具全部中文目标页（建议 100%），否则指出哪个文件没有被任何问法召回 |
| 稳定性 | 检索探针同题 ≥5 次结果序列一致（确定性实现应 100%）；真实问询每题 ≥3 次独立会话的答案一致率，不一致的题逐题列出并保留调用轨迹 |

夹具基线（B 臂）已记录于[跑次](runs/2026-12-09-fixtures-baseline.md)；A 臂以同一条命令复跑。

## 执行与 oracle

1. 先 BRR-R0，再 Day-0：BRR-01、BRR-02、BRR-03 的 L1 核心 10 对与 L5、BRR-07 一对；随后 BRR-03 全题库、BRR-05、BRR-06、BRR-04、BRR-08、BRR-09；最后 E2 KSCC 现场重跑。长时间与高压用例排在第二梯队，不抢先。
2. 期望命中由 oracle 预先冻结，不从被测接口返回值复制；B／A 两臂灌入**同一份**资产与**同一份**题库，题库在第一次运行 A 之前冻结，不得看到 A 结果后改题。
3. 对比查询须同条件：同一 `limit`、同一身份、同一索引快照；索引或资产变化时两臂重跑。
4. L2（同义词）单列报告，**不得并入 L1 通过率**。

## 判定纪律

- 修前基线可记 FAIL（证明缺陷存在，中文问法 0 命中）；Code Review 或单测不得写成 PASS。
- B／A 对照缺任一臂，BRR-03／BRR-04 记 BLOCKED，不得用单臂结果宣称提升。
- BRR-06 载体缺席或不可用记 BLOCKED，不得改用脚本冒充载体；载体可用而未达成记 FAIL。
- 基建夹具未就绪时，对应用例记 BLOCKED，不得改为可选；需要降级验证须向委托人单独申请授权。
- 任一必做 FAIL／BLOCKED 保留，整套不得 PASS／PASS WITH GAP。

## 跑次

| 日期 | 跑次 | 性质 | 结论 |
|---|---|---|---|
| 2026-12-09 | [夹具修前基线](runs/2026-12-09-fixtures-baseline.md) | B 臂基线（非套件判定；Skill 为离线等价谓词） | Wiki 中文 L1／L3 共 14 题 0 命中，覆盖率 5/10；Skill 整句 0/5（含英文整句），属语言无关缺陷，见 Spec OQ-7 |
| 2026-12-09 | [KSCC 修前基线](runs/2026-12-09-cursor-kscc-baseline.md) | B 臂基线（非套件判定） | 英文有命中的 7 对中文侧 7/7 为 0 命中；真实问询数据面臂因现场 `lucy_query` 超时 BLOCKED（不属本条） |
| 2026-12-09 | [Docker 真实 A/B](runs/2026-12-09-docker-real-ab.md) | orbstack 隔离栈 A（补丁）/B（对照），真实 MCP；**部分通过，整套未 PASS** | BRR-01/02/03/04/05（中文）/07/09 通过；BRR-08 在 300/1000 页通过；BRR-10 两臂相同，已另立 REQ-0234（本行是首次跑次时点；当时未跑的 BRR-06 与 2000 表已在下两行补跑，不再是 NOT RUN）|
| 2026-12-09 | [BRR-08 Semantic 2000 表](runs/2026-12-09-brr08-sl2000.md) | A 干净构建／B 对照，`ktx sl`，交错采样 12 轮 | 中文命中且期望来源排第 1；英文 JSON 逐字节相同；A 中文 p95 ÷ B 英文 p95 = 0.83（阈值 ≤2）；**2000 表档 PASS**；万表档委托人裁定不跑 |
| 2026-12-09 | [BRR-06 真实智能体问询](runs/2026-12-09-brr06-agent-ab.md) | ksxc 1.9.1，A 镜像由提交 `53248b7a` 干净重建（dirty=0），8 题×3 次×2 臂 | 纯事实题无退化（A 9/9、0 次 wiki、0 拒绝）；定义类 grounded A 7/15 对 B 6/15，**未证明补丁的智能体端到端收益**（该智能体用空格关键词检索，B 已命中）；**BRR-06 判 GAP（委托人 2026-12-09 接受该缺口，判定不变）**，整套仍未 PASS |
| 2026-12-20 | [FTS5 中文召回基线](runs/2026-12-20-fts5-zh-baseline.md) | 纯离线评测（`node:sqlite` 内存复刻 KTX FTS5 表，非套件判定，不改生产代码、不引入 embedding） | `unicode61` 现状 Recall@5 1/27 = 3.7%（MRR 0.037；纯中文全 0）；REQ-0227 查询侧二元组 6/27 = 22.2%（SL 0/9，符合 D4）；`trigram` 27/27 = 100%（MRR 0.963，噪声 0/4）；ICU 词级切分 27/27 = 100%（MRR 0.981，噪声 1/4 需停用规则）。方案评估见 [reviews](../../../../reviews/2026-12-20-req0227-fts5-zh-tokenizer-options.md) |
