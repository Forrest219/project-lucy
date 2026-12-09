# BRR 修前基线跑次：KSCC 现场（B 臂）

| 元数据 | 内容 |
|---|---|
| 文档名称 | BRR 修前基线跑次：KSCC 现场（B 臂） |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-09 |
| 撰写人 | Claude（Cursor Agent） |
| 套件 | `UAT-SUITE-BILINGUAL-RETRIEVAL-RECALL`（REQ-0227） |
| 跑次性质 | **修前基线（B 臂）**，不是套件判定。候选（A 臂）尚未实现，**不得**据此写 PASS |
| 环境 | KSCC 现场 Lucy（WebUI `10.69.95.109:8276`，只读 MCP；令牌标签 `ksc-lucy-data-agent-mcp`，不记录令牌内容）；连接 `kc-starrocks`；来源 `kc_financial_fact` |
| 版本取证 | 现场 Lucy／KTX 版本**未取得**（MCP 不暴露）。KTX 版本以反馈包记载「Lucy 锁定 0.16.0」为准，未独立核验；与本机 0.16.0 的代码对照见[验证记录](../../../../../reviews/2026-12-09-chinese-retrieval-recall-verification.md) |
| 判定纪律 | 修前基线可记 FAIL 以证明缺陷存在；Code Review 与单测不得写成 PASS |

## 1. 中英成对 `wiki_search`（BRR-03 的 B 臂，仅 `totalFound`）

`results` 在全部查询中均为空数组（含 `totalFound>0`）：该令牌读不到命中页，因此**只能比较命中数，不能核对命中页是否正确**。正确性核对须取得带 Wiki 读权限的令牌（套件夹具 K-T）。

| 英文问法 | `totalFound` | 中文对应问法 | `totalFound` | 成对判定 |
|---|---|---|---|---|
| `revenue` | 3 | `收入` | 0 | 失败对 |
| `total revenue` | 4 | `营业收入` | 0 | 失败对 |
| `gross margin` | 2 | `毛利率` | 0 | 失败对 |
| `cash flow` | 1 | `现金流` | 0 | 失败对 |
| `free cash flow` | 1 | `自由现金流` | 0 | 失败对 |
| `net profit` | 3 | `归母净利润` | 0 | 失败对 |
| `public cloud revenue` | 3 | `公有云收入` | 0 | 失败对 |
| `dupont`、`ROE`、`capital expenditure`、`equity multiplier`、`Kingsoft Cloud` | 0 | `杜邦分析`、`资本开支`、`权益乘数`、`金山云` | 0 | 不计（英文也无命中，夹具无对应页） |
| `毛利率 gross margin` | 2 | （混合） | — | 与 `gross margin` 单查相同：中文部分被忽略 |
| `利润率怎么算`、`营业收入 营收 销售额` | — | （句式／同义词） | 0 | 记录 |

**B 臂结论：英文有命中的 7 对中，中文一侧 7/7 为 0 命中。** 与本机 ktx 0.16.0 的代码级归因一致（查询侧只保留 `[a-z0-9_]`）；是否同时没有向量路，现场仍待核实。

## 2. 真实问询（BRR-06 的 B 臂）

问询：`金山云近三个财年的营收和毛利率分别是多少？`（已 `lucy_begin_question` 登记，轮次 `lucy_a3898f69-9942-4674-b2b5-815e53a7530e`）。

| 步骤 | 结果 |
|---|---|
| `lucy_catalog` | 成功：单连接、单来源 |
| `lucy_read_source` | 成功：中文 measure 描述完整（`total_revenue`、`gross_margin` 等），选源与度量键无需检索即可确定 |
| `lucy_freshness` | 成功：`metadata_only`，`semanticLayerUpdatedAt=2026-07-16T09:26:16.942Z`，物理数据新鲜度不可得 |
| `lucy_query`（双度量＋`report_period` 维度） | **超时** `MCP error -32001: Request timed out` |
| `lucy_query` 重试一次（单度量、同维度，信息增益：隔离是否度量数所致） | **再次超时** |
| WebUI 首页探活 | HTTP 200，0.11 s |

**判定：数据面臂 BLOCKED（现场数据路径超时，原因未定位）。** 按重试规则不再重复。该现象**不属于 REQ-0227**，不得归因于中文检索；已在套件夹具中单列前置「K-Q：KSCC `lucy_query` 在 60 秒内成交」。待现场数据路径恢复后补跑本臂，作为问数主路径对照。

## 3. 旁发现（未纳入 REQ-0227，待委托人裁定是否另立条目）

- `wiki_search` 返回 `results: []` 同时 `totalFound>0`：命中数含调用身份不可读的页。若该数量属对未授权页的存在性披露，则与「未授权页返回通用拒绝」的表述不一致；**未验证**是语义缺陷还是仅计数口径，不下结论。

## 4. 本跑次未覆盖

- 命中页正确性（缺 K-T 令牌）；语义源检索面（KSCC MCP 不暴露 `sl` 检索工具）；向量路是否开启；现场 KTX 版本；性能；A 臂全部。
