# REQ-0227 sqlite-fts5 中文分词方案评估与基线（LUCY-029）

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0227 sqlite-fts5 中文分词方案评估与基线 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-20 |
| 撰写人 | Claude（Wave 5 Agent C） |
| 性质 | 评测报告与方案建议；**不构成开发授权，不改运行代码，不引入 embedding** |
| 关联 | [REQ-0227](../backlog/entries/REQ-0227-bilingual-zh-en-retrieval-recall.md) · [Spec](../specs/lucy-20261209-bilingual-retrieval-recall-spec.md) · [基线跑次](../qa/uat/suites/bilingual-retrieval-recall/runs/2026-12-20-fts5-zh-baseline.md) · [原始数据](../qa/uat/suites/bilingual-retrieval-recall/runs/2026-12-20-fts5-zh-baseline.raw.json) · [题库](../qa/uat/suites/bilingual-retrieval-recall/fixtures/fts5-zh-queries.json) · [评测脚本](../../scripts/eval/fts5-zh-baseline.mjs) |

## 1. 结论摘要

1. **真实 `sqlite-fts5` 实现不在 `webui/server`，而在 KTX 0.16.0 制品 `@kaelio/ktx/dist/context/`**：
   - `wiki/sqlite-knowledge-index.js`：`knowledge_pages_fts(path UNINDEXED, key, summary, content, tags)`，建表无 `tokenize=`（默认 `unicode61`），查询入口 `normalizeFtsQuery` 仅保留 `[a-z0-9_]+`；
   - `sl/sqlite-sl-sources-index.js`：`local_sl_sources_fts(connection_id UNINDEXED, source_name UNINDEXED, search_text)` 与 `local_sl_dictionary_values_fts(..., value)`，同样无 `tokenize=` 与 `normalizeFtsQuery` 同款正则。
2. **现状 `unicode61` 中文基线近零**：30 条最小中文问数题库（24 条计分正例、2 条 L2 只报告、4 条噪声；27 个计分对）下，Recall@5 = **1/27 = 3.7%**（唯一命中靠 ASCII `ROE`），MRR = **0.037**；纯中文 L1 0/11、L3 0/15，SL 面 0/9。
3. **REQ-0227 已合入的查询侧二元组补丁对 FTS 路帮助有限**（Recall@5 6/27 = 22.2%，SL 0/9），符合 Spec D4 预期：连续中文在 `unicode61` 下仍是单个 token，二元组只能命中文本中被标点隔开的独立片段。
4. **替代方案对比**：`trigram` 与中文词级切分均达到 Recall@5 27/27 = 100%；MRR 分别为 **0.963** 与 **0.981**；噪声负控 `trigram` 0/4、ICU 词级切分 1/4（需叠加停用规则）。
5. **建议**：本 Wave 5 维持现状（仅评测与文档，不改生产检索代码）；若委托人另立授权条目推进 FTS5 中文召回，优先考虑 **`trigram` 分词器**（无额外依赖、变更面最小），其次再评估带停用规则的词级分词器；**不使用 embedding**。

## 2. 评测设置

- 题库：`docs/qa/uat/suites/bilingual-retrieval-recall/fixtures/fts5-zh-queries.json`（30 条，oracle 2026-12-20 冻结）。
- 语料：BRR 合成夹具 Wiki 10 页＋语义源 2 个；索引文本按 KTX `buildKnowledgeSearchText`／`buildSemanticLayerSourceSearchText` 口径复刻。
- 运行：Node `v24.14.1`，`node:sqlite`（SQLite 3.51.2）内存库，无落盘 DB、无外部依赖；`bm25()` 升序 top-5。
- 四臂详见[基线跑次](../qa/uat/suites/bilingual-retrieval-recall/runs/2026-12-20-fts5-zh-baseline.md)。

## 3. 方案对比

| 方案 | 索引变更 | 查询侧 | Recall@5 | MRR | 噪声非空 | 迁移面 | 主要风险 |
|---|---|---|---|---|---|---|---|
| 现状 `unicode61` + 现状归一化 | 无 | 仅 ASCII 词 | 1/27 = 3.7% | 0.037 | 0/4 | — | 纯中文 FTS 路恒空（当前基线） |
| 现状 `unicode61` + REQ-0227 二元组（仅查询侧） | 无 | 汉字二元组 | 6/27 = 22.2% | 0.185 | 0/4 | 仅改查询（已合入 token 路） | 连续中文仍不命中；SL 0/9；如 Spec D4 所述 |
| `tokenize='trigram'` | 需重建三张 FTS 表 | 汉字 3-gram OR＋ASCII ≥3 词 | **27/27 = 100%** | 0.963 | **0/4** | 新建表语句＋存量索引重建 | 2 字查询无法 MATCH；索引体积增大；通用 3-gram 带来低排位噪声（W06） |
| `unicode61` + 词级切分（ICU `Intl.Segmenter` 代理） | 需重写 search_text 并重建索引 | 同切分器词项 OR | **27/27 = 100%** | **0.981** | 1/4（X02） | 索引内容＋查询侧同时改 | 单字功能词造成误命中（需停用规则）；切分器结果随 ICU 版本变化；若换 jieba 等需新增依赖 |
| 启用 embedding 向量 | 否 | 向量相似度 | 未测 | 未测 | — | 新增模型与镜像体积 | **REQ-0227 明确禁止；本次不引入** |

## 4. 方案细节与注意事项

### 4.1 `trigram`（首选候选）

- FTS5 内置 `tokenize='trigram'`（SQLite ≥ 3.34，本机 3.51.2 可用），对 ≥3 字符的子串任意匹配，正例 Recall@5 100%、MRR 0.963、噪声 0/4。
- 关键约束：
  - 查询长度 <3 字符（如「利润」「口径」「营收」）无法通过 `MATCH` 命中，需要降级到 `LIKE` 或交给 token 路；本次评测集正例均为 ≥3 字问法（「出勤率」「订单数」「销售总额」等），长问句查询侧生成滑动 3-gram 并 `OR`。
  - 修改 `CREATE VIRTUAL TABLE IF NOT EXISTS ... tokenize='trigram'` 对**已存在表不生效**，落地时必须做索引重建（`ktx admin reindex` 或等价迁移），不能用 `IF NOT EXISTS` 静默沿用旧表。
  - 索引体积与写入成本高于 `unicode61`，大规模 Wiki／2000 表下需补延迟与索引体积实测（沿用 REQ-0227 SC-08 口径）。
  - 通用 3-gram（「口径」「什么」）会带来低排位无关页（W06 出现考勤／配送干扰页），可通过查询侧停用 3-gram 或沿用 token 路排序缓解。

### 4.2 中文词级分词器（次选候选，替换成本更高）

- 以 Node 内置 `Intl.Segmenter('zh-CN', {granularity:'word'})` 代理「中文分词器」方案，索引侧与查询侧词级切分后 `unicode61` 索引，Recall@5 100%、MRR 0.981。
- 原样实现的噪声负控失败 1/4（X02「这个是多少」切出 `这个|是|多少`，单字功能词与「多少」误命中 3 页），必须叠加停用字／停用词表（可复用 REQ-0227 D3⑥ 停用规则）并在索引侧一并过滤。
- 需要改写 `search_text` 并在两端（`sync`／`upsertSources`／`normalizeFtsQuery`）同步改造，且不能只靠 `CREATE VIRTUAL TABLE` 改语句；如果采用 jieba 等第三方词典分词器还会新增依赖与镜像体积，需单独评估。

### 4.3 不改动了什么

- 未修改 `webui/server` 或任何生产检索代码，未改动 KTX 制品，未引入 embedding 模型或第三方依赖；未触碰当前 REQ-0227 S5 已收口的 token 路补丁与既有 UAT 套件。
- 所有指标来自内存 SQLite 离线复刻；未连接客户环境、未写入 demo 数据卷或 `wiki/` 运行目录。

## 5. 后续建议（需另立授权，不在本次范围）

1. 将 `trigram` 方案作为后续 FTS5 中文召回候选：先补 2 字查询降级路径（`LIKE`／token 路）与索引体积／延迟测量，再走 Spec 变更与独立开发授权。
2. 若采用词级分词器路线，先冻结停用词规则与索引重建脚本，再复跑本评测集与 REQ-0227 SC-03／SC-04／SC-05。
3. 本基线可作为 `REQ-0227` D4 后续评审依据；L2 同义词（`赚了多少钱` 四臂皆 0 命中）仍建议走语义层／Wiki 同义词或另立条目，不在 FTS 分词方案内承诺。
