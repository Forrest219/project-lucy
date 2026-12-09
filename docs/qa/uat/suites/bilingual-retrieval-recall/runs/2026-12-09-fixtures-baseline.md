# 夹具修前基线（B 臂：KTX 0.16.0，未打补丁）

| 元数据 | 内容 |
|---|---|
| 文档名称 | BRR 夹具修前基线 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-09 |
| 撰写人 | Claude |
| 性质 | **B 臂基线，不是套件判定**；套件结果仍为 NOT RUN |

## 环境与方法

| 项 | 值 |
|---|---|
| 载体 | 本机容器 `lucy-doris-sim-lucy-1`（healthy），`@kaelio/ktx 0.16.0`；**临时 ktx 项目** `/tmp/brr`，用后已 `rm -rf`，未触碰 demo 数据卷与 `wiki/` 运行目录 |
| Wiki | 真实 `ktx admin reindex` 后 `ktx wiki <q> --json --limit 5`；10 页；语义路 `skipped / embedding_unconfigured`（向量未启用） |
| Skill | **离线等价谓词**（与 `webui/server/proxy/mcp-proxy.ts` 的 `lucy_skill_search` 同逻辑：整串小写 `includes` 于 name／title／triggers／description）；**不是真实 MCP 调用**，E1 隔离栈就绪后须以真实 MCP 复跑 |
| 重复 | 每题 5 次；`limit=5` |
| 夹具 | [fixtures/](../fixtures/README.md)：10 页 Wiki、7 个 Skill、28 题 |
| 原始数据 | [raw.json](2026-12-09-fixtures-baseline.raw.json) |

## 逐题结果

| id | tier | query | wiki top | wiki | skill hits | skill |
|---|---|---|---|---|---|---|
| Z01 | L1 | 杜邦分析 | ∅ | MISS | fx-dupont | HIT |
| Z02 | L3 | 杜邦分析怎么做 | ∅ | MISS | ∅ | MISS |
| Z03 | L1 | 自由现金流 | ∅ | MISS | fx-fcf | HIT |
| Z04 | L3 | 自由现金流怎么算 | ∅ | MISS | ∅ | MISS |
| Z05 | L3 | 资本开支的符号怎么处理 | ∅ | MISS | ∅ | — |
| Z06 | L3 | 毛利率口径是什么 | ∅ | MISS | ∅ | MISS |
| Z07 | L1 | 毛利占比 | ∅ | MISS | ∅ | — |
| Z08 | L3 | 归母净利润和净利润总额有什么区别 | ∅ | MISS | ∅ | — |
| Z09 | L3 | 财报数值是什么单位 | ∅ | MISS | ∅ | — |
| Z10 | L3 | 季度数据能和年度数据相加吗 | ∅ | MISS | ∅ | — |
| Z11 | L3 | 毛利率下降是不是因为成本上升 | ∅ | MISS | ∅ | — |
| Z12 | L3 | 帮我对比本期和对照期的利润表 | ∅ | — | ∅ | MISS |
| Z13 | L1 | 亏损订单 | ∅ | MISS | fx-retail-discount | HIT |
| Z14 | L3 | 配送超时率怎么算 | ∅ | MISS | ∅ | — |
| Z15 | L3 | 迟到怎么统计 | ∅ | MISS | ∅ | MISS |
| Z16 | L2 | 赚了多少钱 | ∅ | MISS | ∅ | — |
| M01 | L4 | free cash flow 自由现金流 | fx-cash-flow-glossary-en, fx-free-cash-flow-playbook | HIT | ∅ | MISS |
| M02 | L4 | ROE 分解 | fx-dupont-playbook, fx-net-profit-attributable | HIT | fx-dupont | HIT |
| M03 | L4 | gross margin 毛利率 | fx-gross-margin-playbook | HIT | ∅ | MISS |
| E01 | L5 | free cash flow | fx-cash-flow-glossary-en, fx-free-cash-flow-playbook | HIT | ∅ | — |
| E02 | L5 | operating cash flow | fx-cash-flow-glossary-en, fx-free-cash-flow-playbook | HIT | ∅ | — |
| E03 | L5 | count distinct order_id | retail-orders-playbook | HIT | ∅ | — |
| E04 | L5 | ar aging | fx-cash-flow-glossary-en, fx-causality-boundaries, fx-gross-margin-playbook | — | fx-ar-aging | HIT |
| E05 | L5 | how do I analyze ar aging | fx-cash-flow-glossary-en, fx-causality-boundaries, fx-gross-margin-playbook | — | ∅ | MISS |
| X01 | N | 今天天气怎么样 | ∅ | — | ∅ | — |
| X02 | N | 这个是多少 | ∅ | — | ∅ | — |
| X03 | N | 帮我写一首诗 | ∅ | — | ∅ | — |
| X04 | N | 你好 | ∅ | — | ∅ | — |


## 汇总

| 面 | Recall@5 | L1 字面 | L3 句式 | L4 中英混合 | L5 英文 | MRR | 覆盖率 | 稳定性 |
|---|---|---|---|---|---|---|---|---|
| **Wiki（真实 ktx）** | 6/20 = 30% | **0/4** | **0/10** | 3/3 | 3/3 | 0.300 | 5/10 页 = 50% | 28/28 = 100% |
| **Skill（离线等价）** | 5/13 = 38% | 3/3 | **0/5** | 1/3 | 1/2 | 0.385 | 4/7 个 = 57% | 28/28 = 100% |

噪声负控 4 条：Wiki／Skill 均 0/4 返回非空；干扰页入侵 0/22；L2 `赚了多少钱` 0 命中（只报告）。

## 读数

1. **Wiki 中文缺陷被稳定复现**：14 个中文题（L1＋L3）0 命中；唯一命中的 L4 题（M01–M03）全靠其中的英文片段（`free cash flow`／`roe`／`gross margin`），汉字部分完全没有贡献。覆盖率 5/10 页，中文页只有被英文混合题碰到的才算覆盖。
2. **Skill 检索面是独立缺陷，语言无关**：短触发词整串相等时命中（L1 3/3，如 `杜邦分析`），加一个「怎么做」就 0 命中（Z02、Z04、Z06、Z15）；英文对照 E04 `ar aging` 命中而 E05 `how do I analyze ar aging` 0 命中，证明这不是中文问题而是整串子串匹配。**不在 KTX 补丁覆盖范围**，见 Spec OQ-7。
3. **稳定性 100%**：Wiki／Skill 均为确定性实现，同题 5 次结果序列一致；稳定性的真实检验在 LLM 参与的真实问询（每题≥3 次独立会话），本基线不覆盖。
4. **英文侧本身有噪声（旁发现）**：E04 `ar aging` 的 Wiki 结果返回 3 页无关页（`fx-cash-flow-glossary-en` 等），原因是 token 路对短词做子串 `includes`（`ar` 命中多处）。A 臂的噪声缓解规则不得比此英文基线更噪，也不应被要求修复该英文缺陷（超出本条）。
5. 本基线只证明「缺陷存在、可度量」。A 臂数字待开发授权、补丁落地后用同一份夹具和同一条 `probe.mjs` 命令复跑。

## 未覆盖

- Skill 的真实 MCP 调用（离线等价谓词替代，已标注）。
- 真实问询（LLM 参与）的稳定性与端到端答对率：待 H 载体与 E1 隔离栈。
- KSCC 资产臂（K-A／K-T／K-Q）：待委托人提供。
