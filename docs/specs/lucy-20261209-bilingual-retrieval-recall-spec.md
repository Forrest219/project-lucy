# 中英双语检索召回 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 中英双语检索召回 Spec |
| 文档类型 / 版本 | 产品功能合同（检索查询侧切词补丁＋真实问询对照验收）／**v0.1** |
| 日期 / 目标版本 | 2026-12-09／待委托人裁定 |
| 功能编号 / 优先级 | **REQ-0227**／**P0（委托人 2026-12-09 裁定；不入既有核心分母）** |
| 阶段 | S1 |
| 状态 | S1｜v0.1 初稿；委托人 2026-12-09 已批准路径 B 并授权起草 Spec／Plan／UAT 套件（路径批准，不是终稿确权）；终稿未确权；未获开发授权；测试台 NOT RUN（修前基线已采集）。≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |
| 需求来源 | BI 中心赵颖现场反馈；[验证记录](../reviews/2026-12-09-chinese-retrieval-recall-verification.md)；[需求正文](../backlog/entries/REQ-0227-bilingual-zh-en-retrieval-recall.md)（含路径评估） |
| 实施主体 | 预期：新增 `scripts/runtime/patch-ktx-cjk-search-normalizer.cjs`（含单测）、`Dockerfile` 中补丁调用行、`scripts/gates/root-test-registry.json` 登记；补丁目标为已安装 `@kaelio/ktx` 的 `dist/context/` 下 5 处查询归一化（待开发授权后复核） |
| 实施计划 | [Plan](../plans/lucy-20261209-bilingual-retrieval-recall-plan.md) |
| 测试台 | [UAT-SUITE-BILINGUAL-RETRIEVAL-RECALL](../qa/uat/suites/bilingual-retrieval-recall/suite.md)（INDEX **NOT RUN**；[KSCC 修前基线](../qa/uat/suites/bilingual-retrieval-recall/runs/2026-12-09-cursor-kscc-baseline.md)；[夹具修前基线](../qa/uat/suites/bilingual-retrieval-recall/runs/2026-12-09-fixtures-baseline.md)） |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.1 | 2026-12-09 初稿。承接路径评估，采用路径 B（构建期补丁）；以真实问询对照（B 臂＝现状，A 臂＝候选）为主证据，Code Review 不作收口条件。 |
| v0.1（同日增补） | 增补自带合成夹具（10 页 Wiki＋7 个 Skill＋2 个语义源＋28 题，含稳定性与覆盖率度量）及修前基线；登记 Skill 检索面缺口 OQ-7。契约条款未改。 |

## 闭口层级

- 层级：功能合同
- 本条承诺：Lucy 镜像内 KTX 的检索查询归一化对中文（汉字）输出非空词项，使 `wiki_search` 与语义源检索的 token 路对中文字面问法可召回；纯英文／标识符问法的词项逐字节不变；补丁在构建期强校验，锚点或版本不符时构建失败；以 B／A 两臂真实问询对照给出召回提升与零退化证据。
- 本条出口：SC-01–SC-09（切词契约、补丁与镜像核验、中文召回对照、英文零退化、噪声负控、真实问询端到端、权限不变、性能、文档与静态门禁）。
- 不在本条出口：**纯同义词召回保证**（如问「营收」而文本只写「营业收入」；靠语义层／Wiki 补同义词，或后续启用多语言向量另立条目）；向量检索启用与模型选型；FTS5 表分词器与索引迁移；中英以外的语言；向 `Kaelio/ktx` 提 PR 的合入结果；ktx 0.16.0→0.17.x 升级（须另批，不与本条同批）；WebUI 与导航变更；客户 amd64 出包。
- 上线关系：本条收口不表示可上线。

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | **问数面**：中文问法在 `wiki_search` 与语义源检索中 0 命中（KSCC 基线：英文有命中的 7 对中文侧 7/7 为 0），agent 拿不到中文口径，可能自行猜口径。**报告面**：未触碰 | **问数面**：中文字面问法可召回口径与来源，英文问法不变。**报告面**：未触碰 | P1·问数面 ↑／P1·报告面 ＝ | `SC-03`、`SC-04`、`SC-06` | — |
| P2 治理方 | **语义口径面**：写在中文描述或中文 Wiki 里的口径对检索实际无效。**权限授权面**：未触碰 | **语义口径面**：中文描述按字面可被检索，治理方写中文口径开始生效。**权限授权面**：授权过滤与行策略不变 | P2·语义口径面 ↑／P2·权限授权面 ＝ | `SC-03`、`SC-07` | — |
| P3 运维方 | **交付运维面**：镜像内已有 3 个兼容性补丁。**运行观察面**：未触碰 | **交付运维面**：新增 1 个检索行为补丁，KTX 升级时须重新验证并可能构建失败（锚点或版本门禁）。**运行观察面**：未触碰 | P3·交付运维面 ↓／P3·运行观察面 ＝ | `SC-02` | 构建失败信息写明锚点、文件与受支持版本；Plan 任务含升级核对清单；门禁以「构建期即失败」替代「静默失效」；上游 PR 合入后撤补丁 |
| P4 管理层 | **口径质量面**：中文问法漏掉口径，数字可能口径不对。**业务结果面**：错误口径数字可能流入对外叙事 | **口径质量面**：字面中文问法命中口径。**业务结果面**：降低漏口径风险；同义词类仍需内容治理，不夸大 | P4·口径质量面 ↑／P4·业务结果面 ↑ | `SC-03`、`SC-06` | — |

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 本条生效后，最终用户（含纯 MCP）原先能完成的主任务是否仍能完成？ | 是。仅修改检索**查询侧**词项生成；不改索引内容、不改表结构、不改授权与返回字段。纯 ASCII 问法词项逐字节不变（SC-01、SC-04）。单源直取（`lucy_catalog`→`lucy_read_source`→`lucy_query`）不依赖检索，路径不变。 |
| 2 | 若增加拒绝／门禁，逃生或钉选路径是否在同一部署实况下可执行且纳入必做 UAT？ | 新增的唯一门禁是**构建期**补丁校验，不进入运行期用户路径。运行期无新增拒绝。构建失败的逃生是：保持当前已验证的 KTX 版本不动，补丁校验通过才允许换版（SC-02）。 |
| 3 | 验收是否同时覆盖「约束触发」与「合法路径成交」？ | 是。`SC-03` 验中文召回提升；`SC-04` 验英文与既有检索零退化；`SC-06` 用真实问询验端到端成交，且含「纯事实问题仍走最短路径」。 |
| 4 | 是否避免把「宿主缺席／凭据缺席」记成用例前置 BLOCKED？ | 是。本条为纯 MCP／CLI 检索面，不依赖宿主。KSCC 现场前置（Wiki 读权限令牌、数据路径恢复）缺失时，只使依赖它的臂记 BLOCKED，不阻塞本机隔离栈的 A／B 对照；该分流在套件中逐臂写明。 |

---

## 1. 关键设计裁决（D1–D8）

| 编号 | 裁决 | 失败边界与约束 |
|---|---|---|
| **D1 路径** | 采用路径 B：沿用 `Dockerfile` 在 `npm install -g @kaelio/ktx` 之后运行 `scripts/runtime/patch-ktx-*` 的构建期补丁机制，新增一个检索归一化补丁。**不改 KTX 源码仓库**，只改镜像内已安装制品；与上游 PR 并行，合入后撤补丁。委托人 2026-12-09 批准。 | 补丁必须幂等（带标记，重复运行不重复改）；锚点缺失、命中次数与预期不符、KTX 版本不在受支持列表，均**构建失败**并写明文件、锚点与版本，不得静默跳过。 |
| **D2 补丁面** | 5 处同一查询归一化：`search/query.js`（`normalizeSearchQuery`，**承重点**：Wiki、语义源、上下文证据三处 token 路都吃它的 `terms`）、`search/discover.js`（`queryTerms`）、`wiki/sqlite-knowledge-index.js`（`normalizeFtsQuery`）、`sl/sqlite-sl-sources-index.js`（`normalizeFtsQuery`）、`sl/pglite-sl-search-prototype.js`。5 处统一改为调用同一份词项函数；该函数以内联代码块写入各文件，并带同一标记。 | 0.16.0 与上游 0.17.1 的这 5 处文本一致（2026-12-09 已核对）；补丁锚点按文件分别写，不假设跨版本全文一致。 |
| **D3 词项规则** | ① ASCII 部分：保持现行 `[a-z0-9_]+`、小写、去重语义，**纯 ASCII 输入的词项序列与现状逐项相同**。② 汉字（`\p{Script=Han}`）连续串：切为相邻字符二元组；单字串保留该单字。③ 其他非 ASCII 文字（假名、谚文、西里尔等）不在范围，保持被当作分隔符。④ **汉字词项**设上限 64（按出现顺序截断）。上限只约束汉字部分，ASCII 词项不截断：这样纯 ASCII 输入与现状逐项相同（含超长英文问法）。⑤ 确定性：同输入同输出。⑥ 噪声缓解（**已选定：停用字表**，2026-12-09 开发期按夹具评测择定）：含功能字（的了是吗么呢吧啊嘛我你他她它这那哪个什怎有和与及或在把被请）的二元组、以及少量通用词二元组（多少、如何、为何、一下、可以、能否、需要、应该、请问、帮忙）一律不产生词项；单字汉字串若为功能字也丢弃。不选「最小覆盖比」：token 路按命中词项占比打分，补丁只能改词项，不能改打分。代价：含功能字的合法词（如「所有」「样本」「在建」）会少一个二元组，仍可由其余二元组命中。 | 若噪声缓解使 L1 召回低于门槛，须回到本 Spec 评审，不得私自放宽门槛。 |
| **D4 FTS5 路** | 不改 FTS5 建表语句、不改分词器、不触发索引重建。FTS 路收到汉字二元组后，仅对「索引文本里被空格或标点隔开的词」可命中，对连续中文无命中但**不得报错**；字面召回主要由 token 路承担（子串包含，与分词器无关）。 | FTS5 `MATCH` 的引号转义保持现行规则；含汉字词项的查询在三张 FTS 表上不得抛语法错。 |
| **D5 范围边界：同义词** | 本条只保证**字面**召回：查询汉字二元组能子串命中索引文本。同义词（「营收」对「营业收入」）不保证；验收对此只**如实报告**，不设通过门槛。补救在内容层（语义层／Wiki 补同义词，零代码）或另立条目启用多语言向量。 | 必须在验收报告中单列 L2（同义词）结果，不得并入 L1 通过率以抬高数字。 |
| **D6 升级与归因** | 补丁受支持版本列表初始仅含 `0.16.0`；换 KTX 版本须先扩展列表并重跑 SC-01–SC-04。不与 ktx 0.16.0→0.17.x 升级同批做。 | 版本不在列表则构建失败，信息含「需重新验证检索补丁」。 |
| **D7 现状不变项** | 向量检索保持现状（默认未配置时 semantic 路 `skipped`）；不新增配置项；不预置模型；索引内容与存量索引文件无需迁移；授权与行策略过滤不变。 | 任何一项变动即超出本条范围。 |
| **D8 性能** | token 路本为全量子串扫描（Wiki 对 `allowedPages` 全部文本，语义源对全部候选）。汉字二元组使词项数增加，扫描成本随之上升。验收对比同规模英文问法延迟，并受词项上限（D3④）约束。 | 阈值待委托人裁定（OQ-2）；未冻结前性能臂只记录不判定。 |

---

## 2. 核心流程（伪代码）

```text
// 补丁写入 @kaelio/ktx dist 的共享词项函数（5 处调用同一份逻辑）
HAN = /\p{Script=Han}+/gu
MAX_TERMS = 64                                   // 暂定，开发期按评测集校准后冻结

function searchTerms(queryText):
  lower = queryText.toLowerCase()
  ascii = lower.split(/[^a-z0-9_]+/u).map(trim).filter(nonEmpty)       // 与现状完全相同
  han   = []
  for run in lower.match(HAN) ?? []:
    if run.length == 1: han.push(run)
    else: for i in 0 .. run.length-2: han.push(run[i..i+2])             // 相邻二元组
  han = applyNoiseMitigation(han)                                       // Plan Task 1 选定：停用字表 或 最小覆盖比
  return dedupe(ascii ++ han).slice(0, MAX_TERMS)                       // ASCII 词项在前，保证纯 ASCII 输入与现状同序

// 补丁脚本（构建期，沿用 patch-ktx-* 范式）
function patchKtx(distRoot, ktxVersion):
  if ktxVersion not in SUPPORTED_VERSIONS: fail("KTX 版本未验证检索补丁")
  for file, anchor in TARGET_SITES:                                     // 5 处，锚点按文件分别写
    text = read(file)
    if text contains MARKER: continue                                   // 幂等
    if count(text, anchor) != 1: fail(file, "锚点缺失或不唯一")
    write(file, text.replace(anchor, MARKER + searchTermsBlock))
  // 校验：重新加载并断言 normalizeSearchQuery("营收").terms 非空、normalizeSearchQuery("total sales").terms 与现状相同
```

---

## 3. 验收标准（SC-01–SC-09）

> 收口以**真实问询对照**为主证据：B 臂＝未打补丁（现状；KSCC 现场已采基线），A 臂＝候选。Code Review 不计入验收，也不作收口条件；风险由下列真实运行与门禁覆盖。

| 编号 | 验收条款 | 验证方式 |
|---|---|---|
| **SC-01** | 切词契约：纯中文问法（`营收`、`销售额`、`利润率怎么算`）词项非空；中英混合取并集；≥200 条英文／标识符／带下划线问法的词项序列与 B 逐项相同；确定性；词项上限生效；空串、纯标点、全角标点、汉字夹数字均不抛错；其他非 ASCII 文字仍为分隔符。 | 单测＋真实模块加载（补丁后制品内直接调用） |
| **SC-02** | 补丁工程与镜像核验：补丁幂等（连跑两次文件一致）；锚点缺失、命中数不为 1、版本不在列表均**非零退出**并写明文件与锚点；5 个目标文件均含同一标记；候选镜像内（非源码、非 `docker cp`）已安装 `dist` 5 处均已补丁；`ktx --version` 仍为受支持版本；重建后镜像 ID、Docker healthy、health 数据真实 ready 按重建规则独立核对。 | 单测＋镜像内文件核验＋重建规则核对 |
| **SC-03** | 中文召回对照（核心）：同一份中英成对题库（≥40 条，分 L1 字面／L2 同义词／L3 句式／L4 中英混合／L5 英文回归，期望命中的来源、measure 或 Wiki 页由 oracle 预先冻结）在 B／A 两臂各跑一次，覆盖 `wiki_search` 与语义源检索（`ktx sl`／`ktx wiki` 的 `lanes` 与 `matchReasons`）。A 臂 L1 Recall@5、L3 与 L4 满足套件冻结门槛（建议初值：L1≥90%、L3≥70%、L4≥90%，OQ-2 由委托人冻结）；L2 只报告；KSCC 现场臂须用带 Wiki 读权限的令牌核对**命中页正确性**，不得只比 `totalFound`。 | 真实 MCP／CLI 对照＋独立 oracle |
| **SC-04** | 英文与既有检索零退化：L5 英文问法在 B／A 两臂的结果集合与顺序逐项相同；`lanes` 结构与可用状态不变；既有英文冒烟必过项全绿；纯英文问法耗时不高于 B 的容差内（容差随 OQ-2 冻结）。 | 真实 MCP／CLI 对照＋既有冒烟 |
| **SC-05** | 噪声负控：≥10 条与夹具无关的中文问法（含通用虚词句式，如「这个是多少」）A 臂 top-5 不得出现仅靠通用虚词二元组命中的结果；负控失败时回到 D3⑥ 重选缓解规则，不得放宽判据。 | 真实 CLI 对照＋oracle |
| **SC-06** | 真实问询端到端：用 `ksxc` 载体（同 [REQ-0223](../backlog/entries/REQ-0223-data-qa-regression-gate.md) 回归门范式）在 B／A 两臂各跑同一组中文真实问询（须依赖中文口径检索的问题≥5，另含纯事实问题≥3），每题≥3 次尝试，导出调用轨迹。A 臂须：依赖口径的问题能经 `wiki_search` 取得口径并答对（答案与独立 oracle 一致）；纯事实问题仍走 `lucy_catalog`→`lucy_read_source`→`lucy_query` 最短路径，**不因本条多出强制检索步骤**；不出现新增拒绝。KSCC 现场臂在数据路径恢复（前置 K-Q）后补跑，缺失记 BLOCKED，不影响本机臂。 | 真实 agent 载体＋调用日志＋独立 oracle |
| **SC-07** | 权限与可见性不变：中文问法返回的页与来源集合仍受同一授权与行策略约束；未授权页中文问法同样不可读；中文问法不得使受限身份看到英文问法看不到的页。 | 多身份对照（含受限身份）＋纯 MCP |
| **SC-08** | 性能：A 臂中文问法在 Wiki 300 页与 2000 表规模（[scale-baseline](../qa/uat/scale-baseline.md)；万表另跑 Target-10k 档）下的 `wiki_search`／`ktx sl` 延迟，对照 B 臂同规模英文问法；记录词项数与扫描量；挂 `UAT-MIP-*` 相应档或登记 `mip exempt` 并写明理由。 | 真实规模夹具计时（lean／scale 档须写明） |
| **SC-09** | 文档与静态门禁：补丁清单记入 Plan／运行手册并说明「与 `AGENTS.md`『不修改 KTX 源码』的关系」（见 OQ-1）；`npm run lint:spec-docs`、`npm run lint:terminology`、补丁单测与相关门禁全绿；`scripts/gates/root-test-registry.json` 已登记。 | 本地 CLI 门禁 |

---

## 4. 待委托人裁定的开放问题

| 编号 | 问题 | 建议 |
|---|---|---|
| OQ-1 | `AGENTS.md`「KTX 依赖边界」写明不修改 KTX 源码；现有 3 个补丁均为兼容性修复，本条为检索行为补丁。路径 B 已获批准，需要把「构建期补丁例外」的准确措辞写回治理文档 | 开发授权前由委托人确认措辞，再由条目维护者改 `AGENTS.md`／`DEVELOPMENT.md`；本 Spec 不替代该文档修改 |
| OQ-2 | SC-03 召回门槛、SC-04／SC-08 性能容差、D3④ 词项上限的最终数值 | **已裁定并冻结（委托人 2026-12-09）**：召回 L1≥90%、L3≥80%、L4≥90%，页面覆盖率 100%；精度 侵入率≤10%，且期望页须在 top-3 内；噪声负控：**中文**无意义问法非空率 0%（英文无意义问法在 A／B 两臂完全相同，属既有行为，不计入补丁门槛，见[真实 A/B 跑次](../qa/uat/suites/bilingual-retrieval-recall/runs/2026-12-09-docker-real-ab.md) §3）；性能：中文 P95≤同规模英文 P95 的 2 倍；汉字词项上限 64。实测：L1 4/4、L3 10/10、L4 3/3、覆盖 100%、侵入 2/24（8%）、期望页排位均≤3（L2 除外）、中文噪声 0/10、性能约 1.0x |
| OQ-3 | 目标版本与列车容量 | 待委托人裁定（P0，可能按事故修复路径插队） |
| OQ-4 | KSCC 对照所需夹具：K-A（脱敏后的 KSCC 语义层／Wiki／Skill 资产导出，用于本机 A／B 对照）、K-T（带 Wiki 读权限的 MCP 令牌，用于核对命中页正确性）、K-Q（`lucy_query` 在 KSCC 恢复成交） | 委托人提供或授权导出；缺哪项只使对应臂 BLOCKED |
| OQ-5 | 汉字二元组与「停用字表」或「最小覆盖比」二选一的最终规则 | Plan Task 1 以评测集择优，选定后回写本 Spec；**已选定停用字规则（D3⑥）**，已回写 |
| OQ-6 | 旁发现（`totalFound>0` 而 `results` 为空是否构成对未授权页的存在性披露）是否另立条目 | 见[修前基线](../qa/uat/suites/bilingual-retrieval-recall/runs/2026-12-09-cursor-kscc-baseline.md) §3，待裁定 |
| OQ-7 | **Skill 检索面缺口**：`lucy_skill_search` 为 Lucy 自有实现（`webui/server/proxy/mcp-proxy.ts`），对整串小写查询做 `includes`，不分词；夹具基线显示短触发词命中、整句 0 命中，且英文整句同样 0 命中（E05），属语言无关缺陷，不由本条的 KTX 补丁覆盖 | **已裁定（委托人 2026-12-09）：方案②，不并入 REQ-0227**，另立 [REQ-0234](../backlog/entries/REQ-0234-skill-search-tokenization-and-ranking.md)。本条登记差集；BRR-10 保持只报告、不设门槛，真实 A/B 已记录两臂相同 |

## 5. 导航 IA

不涉及任何 WebUI 页面或导航变更。**不触发**导航 IA 独立确认。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面；本条为 KTX 检索查询侧补丁与 MCP／CLI 检索行为验收，非 WebUI，默认不做浏览器测试。
- 不改变：WebUI 所有页面、导航、表单、按钮、Toast、Drawer、Modal 及既有前端 API 响应结构。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- None（「召回」「字面召回」「二元组」「词项」为本 Spec 与测试台内部技术用语，不进入 WebUI 用户可见文案；`lexical`、`token`、`semantic`、`lanes`、`matchReasons` 沿用 ktx 返回字段名）。
