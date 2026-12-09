# 中文检索召回问题验证记录（赵颖反馈 Step 1–3）

| 元数据 | 内容 |
|---|---|
| 文档名称 | 中文检索召回问题验证记录（赵颖反馈 Step 1–3） |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-09 |
| 撰写人 | Claude（Cursor Agent） |
| 委托人 | xingchen |
| 基于材料 | 用户反馈包 `20-现场故障与取证/20261209-中文检索召回/`（《Lucy中文检索召回排查.md》、`用户反馈.txt`）；KSCC 现场 Lucy MCP（`wiki_search`／`lucy_catalog`／`lucy_read_source`，只读）；本机 Docker demo 容器内 `@kaelio/ktx 0.16.0`（只读，DB 副本在 `/tmp` 实验后已删除） |
| 适用范围 | 为 `REQ-0227` 提供来源与证据。**登记 ≠ 开发授权；≠ 功能合同收口；≠ 可上线** |
| 输出位置 | `docs/reviews/2026-12-09-chinese-retrieval-recall-verification.md` |

## 1. 结论摘要

1. 反馈疑点 B（FTS5 无中文分词）**成立，且比描述更严重**：ktx 查询侧归一化把所有非 ASCII 字符当分隔符，纯中文查询切出 0 个词，词法与 token 两路对中文恒空。分词器并未被触达。
2. 反馈疑点 A（向量模型偏英文）在 Lucy 默认部署里是**前一层问题**：向量检索默认未配置（`embedding_unconfigured`，镜像无模型文件），中文没有任何一路可召回。`all-MiniLM-L6-v2` 只出现在 `ktx.yaml.example`。
3. KSCC 现场未能直接读取 `ktx.yaml`／`ktx status`；由 `wiki_search` 的返回形状**推断**其与本机一致（见 §3.3），属推断，非直接证据。
4. 向量模型中英效果对比（反馈 Step 5 A/B）**未做**。

## 2. 本机复现（ktx 0.16.0，与 Lucy 锁定版本一致）

### 2.1 代码位置（容器内 `/usr/local/lib/node_modules/@kaelio/ktx/dist/context/`）

| 位置 | 行为 |
|---|---|
| `search/query.js` `normalizeSearchQuery` | `split(/[^a-z0-9_]+/u)`，中文被丢弃 |
| `wiki/sqlite-knowledge-index.js` `normalizeFtsQuery` | 同一正则；空串时 `searchLexicalCandidates` 直接返回 `[]` |
| `sl/sqlite-sl-sources-index.js`、`search/discover.js` | 同一正则 |
| 三张 FTS5 表建表语句 | 均无 `tokenize=`（默认 `unicode61`） |

### 2.2 归一化输出

| 查询 | 切出的词 |
|---|---|
| `营收`、`销售额`、`利润率怎么算`、`上个月营收多少` | 空 |
| `sales 最高的区域` | `sales` |
| `GMV 多少` | `gmv` |
| `毛利率 gross_margin` | `gross_margin` |

### 2.3 FTS5 直接查询（反馈 Step 2）

- 真实索引：`superstore_orders` 的 `search_text` 含"销售"（`instr`=2355），`MATCH '销售'` 命中 0，`MATCH 'sales'` 命中 2。
- 同默认分词器的临时表对照：连续中文的子串（"销售""利润"）0 命中；仅被空格隔开的词与整串可命中。

### 2.4 CLI 端到端（反馈 Step 3）

- `ktx sl "营收"`、`ktx sl "销售额"`：`items` 为空。
- `ktx sl "total sales"`：命中 `superstore_orders`，`matchReasons=[lexical, token]`；lanes：lexical 可用、dictionary 0、token 可用、**semantic `skipped`／`embedding_unconfigured`**。
- `ktx sl "sales 营收"` 与 `sales` 结果一致（中文部分被忽略）。
- `ktx status`：`Embeddings none ⚠ disabled`；全部来源与 wiki 页 `embedding_json` 为空。

## 3. KSCC 现场（只读 MCP）

### 3.1 可见范围

- 连接 `kc-starrocks`，来源仅 `kc_financial_fact`。`lucy_read_source` 返回的 measure 描述为中文（如 `total_revenue`＝"财报主体营业收入"），含 `source.measure` 键与口径说明。

### 3.2 `wiki_search` 对照

| 查询 | `totalFound` |
|---|---|
| `revenue` | 3 |
| `gross margin` | 2 |
| `cash flow` | 1 |
| `dupont`、`ROE`、`Kingsoft Cloud` | 0 |
| `毛利率`、`收入`、`现金流`、`杜邦分析`、`金山云`、`利润率怎么算`、`营业收入 营收 销售额` | 0 |
| `毛利率 gross margin` | 2（与 `gross margin` 相同，中文部分被忽略） |

### 3.3 推断与未决

- 若向量路开启，任何中文查询都会返回最近邻候选，`totalFound` 不应恒为 0；据此推断 KSCC 向量路未开启。**推断，须有机器权限者跑 `ktx status` 核实。**
- 所有查询 `results` 均为空数组（含 `totalFound>0`），可能是该 MCP 令牌对命中页无读取权限。未能核对命中页是否正确。
- 影响面未验证：KSCC 单源、选源依赖 `lucy_catalog`＋`lucy_read_source`，不依赖搜索，单源取数大概率不受影响；受影响最大的是 `wiki_search`（中文口径、术语、SOP 检索）。

## 4. 边界与修正

- 本仓库 `AGENTS.md`：KTX 为上游依赖，**不修改 KTX 源码**，优先在 Lucy 代理层、适配层、配置或文档中解决。验证过程中提到的"改 ktx 源码／打补丁"路径与该约束冲突，**不作为方案**；可行方案须在 Lucy 侧，见 `REQ-0227` 开放问题。
- 反馈中"升级 ktx 与换模型不要同时做"的归因原则保留。

## 5. 未覆盖项

- 向量模型中英文效果与 Recall@5／MRR 对比（需先启用向量并预置模型）。
- KSCC 实际 `ktx.yaml`、`ktx status` 输出。
- 反馈 Step 4 中文测试集（未建）。
