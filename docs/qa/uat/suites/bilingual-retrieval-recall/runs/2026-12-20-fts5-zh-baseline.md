# sqlite-fts5 中文召回基线（REQ-0227 / LUCY-029）

| 元数据 | 内容 |
|---|---|
| 文档名称 | sqlite-fts5 中文召回基线（unicode61／trigram／中文分词器对照） |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-20 |
| 撰写人 | Claude（Wave 5 Agent C） |
| 性质 | **纯离线评测基线，非套件判定；不改生产检索代码、不引入 embedding** |
| 关联 | [REQ-0227](../../../../../backlog/entries/REQ-0227-bilingual-zh-en-retrieval-recall.md) · [Spec](../../../../../specs/lucy-20261209-bilingual-retrieval-recall-spec.md) · [方案评估](../../../../../reviews/2026-12-20-req0227-fts5-zh-tokenizer-options.md) · [原始数据](2026-12-20-fts5-zh-baseline.raw.json) · [题库](../fixtures/fts5-zh-queries.json) · [评测脚本](../../../../../../scripts/eval/fts5-zh-baseline.mjs) |

## 1. 背景与目标

REQ-0227（`LUCY-029`）已合入的路径 B 补丁只解决 **token 路**的中文切词；Spec **D4** 明确不改 FTS5 建表语句与分词器，因此三张 FTS5 表仍使用 SQLite 默认 `unicode61`：

- 真实代码位置（KTX 0.16.0 制品 `@kaelio/ktx/dist/context/`，非 `webui/server`）：
  - `wiki/sqlite-knowledge-index.js:80`：`knowledge_pages_fts(path UNINDEXED, key, summary, content, tags)`，无 `tokenize=`；
  - `sl/sqlite-sl-sources-index.js:55`：`local_sl_sources_fts(connection_id UNINDEXED, source_name UNINDEXED, search_text)`，无 `tokenize=`；
  - `sl/sqlite-sl-sources-index.js:72`：`local_sl_dictionary_values_fts(..., value)`，无 `tokenize=`；
  - 查询入口：两文件 `normalizeFtsQuery`（`split(/[^a-z0-9_]+/u)`，仅 ASCII 词，用 `" OR "` 拼接）。
- 该表结构与分词器均位于上游依赖制品内，仓库内无 `webui/server` 命中；本次仅以**内存 SQLite 复刻同表结构**做离线评测。

目标：建立最小中文问数评测集（30 条，含 24 条正例、2 条 L2 只报告、4 条噪声），量化现状 `unicode61` 基线，并对比 `trigram` 与中文词级切分方案的 Recall@5／MRR 与噪声，不改生产代码。

## 2. 环境与方法

| 项 | 值 |
|---|---|
| 运行环境 | Node `v24.14.1`；SQLite `3.51.2`（`node:sqlite` 内存库，无磁盘 `.db` 文件） |
| 语料 | 复用 BRR 合成夹具：Wiki 10 页（`fixtures/wiki/global/*.md`）＋语义源 2 个（`fixtures/semantic-layer/*/*.yaml`）；search_text 按 KTX `buildKnowledgeSearchText` 与 `buildSemanticLayerSourceSearchText` 口径构造 |
| 题库 | [`fixtures/fts5-zh-queries.json`](../fixtures/fts5-zh-queries.json)：30 条（L1 11、L3 15、L4 1、L2 只报告 2、N 噪声 4）；计分对＝27（`surface=both` 的题在 Wiki／SL 两面分别计分；Wiki 18 对、SL 9 对）；oracle 按夹具内容人工冻结 |
| 检索 | 各臂 `bm25()` 升序取 top-5；无权限过滤（纯召回评测） |
| 度量 | Recall@5＝top-5 含任一期望目标；MRR＝首个期望目标名次倒数均值；L2 单列只报告；噪声负控统计返回非空 top-5 的题数 |

四条对照臂：

| 臂 | 索引侧 | 查询侧 |
|---|---|---|
| `unicode61-baseline` | 现状表结构，默认 `unicode61`，原文入库 | 现状 `normalizeFtsQuery`（仅 ASCII 词） |
| `unicode61-req0227-query` | 同上（不改索引） | REQ-0227 补丁 `lucySearchTerms`（ASCII＋汉字二元组，停用字表，上限 64） |
| `trigram` | 同表结构，`tokenize='trigram'`，原文入库 | ASCII ≥3 字符词＋汉字串滑动 3-gram，`OR` 查询（trigram 不支持 2 字 MATCH） |
| `unicode61-icu-word-seg` | 默认 `unicode61`，索引文本先经 `Intl.Segmenter('zh-CN', {granularity:'word'})` 词级切分后以空格连接入库 | 查询同一切分器取 `isWordLike` 词项，`OR` 查询（作为「中文分词器」方案代理，非生产实现） |

## 3. 汇总结果

| 臂 | Recall@5（全部计分对） | MRR | Wiki | SL | L1 | L3 | L4 | 噪声非空 |
|---|---|---|---|---|---|---|---|---|
| `unicode61-baseline` | **1/27 = 3.7%** | **0.037** | 1/18 = 5.6% | 0/9 = 0.0% | 0/11 | 0/15 | 1/1 | 0/4 |
| `unicode61-req0227-query` | 6/27 = 22.2% | 0.185 | 6/18 = 33.3% | 0/9 = 0.0% | 2/11 | 3/15 | 1/1 | 0/4 |
| `trigram` | 27/27 = 100.0% | 0.963 | 18/18 = 100.0% | 9/9 = 100.0% | 11/11 | 15/15 | 1/1 | 0/4 |
| `unicode61-icu-word-seg` | 27/27 = 100.0% | 0.981 | 18/18 = 100.0% | 9/9 = 100.0% | 11/11 | 15/15 | 1/1 | 1/4（X02） |

逐题 top-5 明细见[原始数据](2026-12-20-fts5-zh-baseline.raw.json) `rows`，重跑脚本可还原同一张逐题表。

## 4. 读数

1. **现状 `unicode61` 基线确认为近零召回**：27 个计分对仅 1 命中（W15 `ROE 分解`），且命中完全来自 ASCII 片段 `ROE`；纯中文 26 对全部 0 命中（L1 0/11、L3 0/15），Wiki 与语义源 SL 路一致。作为对照，同夹具 token 路的 A 臂真实问询在 REQ-0227 S5 已通过；说明中文「有召回」在默认部署下依赖 token 路，FTS 路本身不可用。
2. **REQ-0227 查询侧二元组补丁不能治 FTS 路（符合 Spec D4）**：`unicode61-req0227-query` 只从 3.7% 升到 22.2%（6/27），且全部来自索引文本中**被标点／换行隔开**的片段（如「利润」「成本」「订单」「资本」「负数」「资产」「季度」「数据」「指标」「单位」恰好是独立 token）；连续中文串仍为单个 token，二元组无法子串命中；SL 路 0/9。这量化了 D4「字面召回主要由 token 路承担」的边界，也说明若要让 FTS 路承担中文召回，必须改分词器或改索引文本。
3. **`trigram` 在最小评测集上 100% Recall@5、MRR 0.963、噪声 0/4**：3-gram 天然覆盖 ≥3 字的任意连续子串，无需外部依赖（SQLite ≥3.34 内置）；代价是索引体积与写入开销增大、2 字查询（如「利润」「口径」）无法 MATCH 命中，需查询侧降级 `LIKE` 或改查 token 路；长问句 OR 3-gram 会把通用片段（「什么」「口径」「是」）带入候选，出现 W06 这类低排位噪声页（仍不影响 Recall@5，MRR 略低于 ICU 方案）。
4. **中文词级切分（ICU `Intl.Segmenter` 代理）Recall@5 100%、MRR 0.981，但原样使用出现 1/4 噪声非空**：X02「这个是多少」被切出 `这个|是|多少`，索引侧同样把「是」「多少」切成独立词项，导致 3 页误命中；若采用该路线，须叠加停用字／单字停用规则并同步索引侧，否则会重演 REQ-0227 D3⑥ 的噪声问题。该方案还要求**重写所有 search_text 并全量重建索引**，属于比 trigram 更大的迁移面。
5. **L2 同义词（只报告）**：`W16 赚了多少钱` 四臂均 0 命中；`W17 营业总收入` 仅 `unicode61-req0227-query` 与 `unicode61-icu-word-seg` 有部分命中。与 Spec D5 结论一致：FTS 分词治理不承诺解决同义词。
6. **结论**：若后续另立条目治理 FTS5 中文召回，优先级建议 **trigram（最低迁移面）＞ 中文词级分词器（需索引重建＋停用规则）**；现状保持 REQ-0227 D4 不动（本 PR 仅评测与文档，不改生产检索代码）。

## 5. 复现

```bash
cd <worktree>
PATH=/Users/forrest/.local/node-current/bin:$PATH \
  node scripts/eval/fts5-zh-baseline.mjs \
  --json docs/qa/uat/suites/bilingual-retrieval-recall/runs/2026-12-20-fts5-zh-baseline.raw.json
```

## 6. 未覆盖与边界

- 语料仅 BRR 合成夹具（10 页 Wiki／2 个语义源），不代表客户万表规模；延迟、索引体积与重建耗时未测。
- 词典级中文分词器（jieba／ICTCLAS 等）未引入第三方依赖，使用 Node 内置 ICU `Intl.Segmenter` 作为代理；不同分词器的词典切分结果可能不同。
- `local_sl_dictionary_values_fts`（字典值枚举）未纳入本评测集，仅覆盖 `knowledge_pages_fts` 与 `local_sl_sources_fts`。
- 权限过滤、RRF 融合与 `token` 路未纳入（沿用 REQ-0227 既有测试台证据）；本基线不代表任何套件通过或可上线。
