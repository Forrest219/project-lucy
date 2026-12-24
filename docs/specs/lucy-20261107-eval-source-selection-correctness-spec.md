# Eval 选表正确性与真实问句回灌骨架 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能合同 / **v0.5** |
| 日期 / 目标版本 | 2026-11-07（v0.5 终稿 2026-12-25）/ **`v0.45.0`**（原 `0.30.0` P0-6 迁入 `v0.45.0` 飞轮核心轨道） |
| 台账号 | 无 |
| 功能编号 / 优先级 | 需求池 **REQ-030-025**（原清单 **P0-6**）／**P1（0.45 飞轮核心）**；最小面挂 **REQ-030-019**／**REQ-030-020** |
| 状态 | S2｜终稿已确权（v0.5，2026-12-25 R2-F 独立终审闭合 4 项 Major 后裁决 READY，见[独立终审记录](../reviews/2026-12-25-req030-025-s2-independent-review.md)）；设计冻结，未获运行开发授权；UAT NOT RUN |
| 阶段 | S2 |
| 授权边界 | 本文件**不授权改代码**。S2 终稿确权 ≠ 开发授权；改运行代码须另获委托人 `v0.45.0` 开发授权（S3） |
| 决策来源 | 2026-11-06 CFO 选表误报（**检出缺口**）＋ 2026-11-07 沟通实录：五域（损益／资金／资产／Token／GPU）日跑测评承诺；误报防线 **G6＋G8** |
| 需求来源 | [需求池 REQ-030-025](../plans/lucy-20261102-lucy-0-30-0-requirement-pool-plan.md)；[误报防线 §4.6 G6／§4.8 G8](../plans/lucy-20261107-misreport-defense-and-stored-user-experience-plan.md)；[功能清单池 P0-6](../plans/lucy-20261107-lucy-0-30-feature-inventory-pool.md)；[019 Spec](lucy-20261107-eval-tool-assertion-authoring-spec.md)；[020 Spec](lucy-20261107-audit-journey-eval-case-draft-spec.md)；[REQ-0262 非 MCP 契约去代号](lucy-20261212-system-contracts-decodenaming-spec.md) |
| 实施主体 | Lucy：Eval runner prompt 合同、用例骨架、发布后 smoke 接线；WebUI 仅 **019／020 最小面**。不改 KTX；不把 Eval 当自动修复器 |
| 配套 Plan | [lucy-20261107-eval-source-selection-correctness-plan.md](../plans/lucy-20261107-eval-source-selection-correctness-plan.md) |
| 评审记录 | [第 1 轮评审记录](../reviews/2026-11-07-lucy-0-30-spec-plan-review-round1.md)；[2026-11-09 过程推进](../reviews/2026-11-09-p0-6-p0-7-p0-b-spec-advance.md)（过程修订，**不是** R2-F）；[2026-11-13 O1–O3 决策纸](../reviews/2026-11-13-p0-6-o1-o3-decision-package.md)（**R3：O1–O3 已闭合 2026-11-13＝建议包 S**）；[2026-12-25 S2／R2-F 独立终审记录](../reviews/2026-12-25-req030-025-s2-independent-review.md)（**READY**） |
| 落位依据 | [`docs/governance/spec-and-ledger-governance.md`](../governance/spec-and-ledger-governance.md)「Spec 落位规则」「功能闭口与发布取证」「伪代码」 |
| 与既有 Spec 的关系 | **串联，不吞并。** 完整 WebUI 路径断言编排＝P1-4／019；完整审计→草稿回流＝P1-5／020。本条只收 **最小面**：YAML 能写必选／禁选 source 断言、能从旅程导出草稿骨架、选表可测、五域骨架可解析、发布后咨询性 smoke。口径绑定（P0-1）内容本身不在本条交付。截止期已校验断言不在本条（P0-B／P0-4） |

## 变更记录

| 版本 | 说明 |
|---|---|
| v0.2-draft | 批次 R1：断言字段必须是 `value`；候选列表与 ACL 形状说明 |
| v0.3-draft | **Cursor 过程对抗**：冻结未知域中性模板、`needs_review` 不进自动跑批、regex 匹配整段 tool blob、日跑等于同一入队 API、`trigger` 必须能写成 `publish_smoke`。O1–O3 补建议包 S，**未闭合**。行号于 2026-11-09 复核仍成立。**不构成 R2-F／R4** |
| v0.4-draft | **Cursor 过程对抗（2026-11-13）**：D13／伪代码／SC-15 对齐仓内 `review_status: active \| needs_review`（废除虚构的 `status: executable\|draft`）；publish smoke 入队路径**必须**排除 `needs_review`（收窄 020 RES-01 对本条 smoke 路径）。出 O1–O3 决策纸推荐整包 S。E1–E5 行号 2026-11-13 复核仍成立。O1–O3 **仍未闭合**。**不构成 R2-F／R3／R4** |
| v0.4-draft（O 闭合） | **R3（2026-11-13）**：委托人会话批准整包采纳建议包 S；§4 O1–O3 已闭合。**待 R2-F**；冻结落地；未授权实现。**不构成 R2-F／R4** |
| v0.5 | **2026-12-25 S2／R2-F 终稿确权**：目标版本更新为 `v0.45.0`（P1 飞轮核心）；按 `main @ 2a8feae9` 重核 §1.2 代码行号；补齐 `受影响画像`、`交互合同豁免`、`夹具与验证边界` 与规范 `核心流程（伪代码）` 标题；§5.1 对齐 `REQ-0262` Wave P0 Eval YAML 中性协议键；经 R2-F 独立终审闭合 4 项 Major 后推进至 **S2 终稿确权**（未获 S3 开发授权） |

## 闭口层级

- 层级：功能合同
- 本条承诺：① Eval prompt **不再泄漏金标表名**；② 可用 `required_tool_input_regex`／`forbidden_tool_input_regex` 断言必选／禁选 Source；③ 五域（损益／资金／资产／Token／GPU）具备可解析的用例**骨架**，草稿不进自动跑批；④ 发布成功后可 enqueue 受影响 domain 的 **smoke**（咨询性，不自动回滚）；⑤ 019／020 仅最小面支撑上述断言编排与草稿回灌。
- 本条出口：SC-01–SC-15（见 §7）。runner／映射纯函数自动化；骨架 YAML 可解析；smoke enqueue 本机断言；`lint:spec-docs` 通过。
- 不在本条出口：CI 全量 LLM Eval、宿主机 cron、Publish 失败自动回滚、021 自动改工具面、完整 WebUI 作者体验（P1）、客户五域全量金标内容、截止期已校验断言、镜像／上线。
- 上线关系：本条收口不表示可上线

---

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

- Source-Selection Correctness：中文主称「选表正确性」。Eval 能否测出 Agent 是否选用了业务要求的 Source（而非测「被告知表名后的背诵」）。
- Gold Source Leak：中文主称「金标表名泄漏」。`composeQuestion` 把正确答案表名写进 prompt 的缺陷。
- Domain Skeleton：中文主称「域评测骨架」。五域各自最小可跑用例集（可含跨表歧义题），允许日更，不要求首期内容完备。
- Publish Smoke Enqueue：中文主称「发布后 Smoke 入队」。发布成功后对受影响 Eval domain 触发咨询性 smoke；**不**因 FAIL 自动回滚 Publish。

Forbidden:

- 把「选表正确性」说成「数值正确性」或「口径自动正确」。
- 把 Publish Smoke 说成「门禁阻断发布」——P0 为咨询性。
- 把客户原始问句直接落 YAML（须脱敏合成，沿用 `evals/agent_reliability` 约定）。
- 用表名冒充 Eval `domain`（既有 `postPublishEvalDomains` 缺陷）。

落位：本条术语属 **Eval／发布回归**面，落术语标准相邻分区登记（实现前补标准条目）。

---

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/00-principles.md`
- `docs/governance/eval-quiz-conventions.md`
- `webui/docs/00-product-terminology-standard.md`
- `lucy-20261107-eval-tool-assertion-authoring-spec.md`（019）
- `lucy-20261107-audit-journey-eval-case-draft-spec.md`（020）

### What This Change Follows

- [ ] Eval 作者面最小改动：路径断言字段可写即可；不做完整 IA 重做（完整面归 P1-4）。
- [ ] RunList／Publish 提示文案克制；domain 选择器消费 `?domain=`，不堆营销卡。
- [ ] 工具名、source 限定名 `translate="no"`。

### Exceptions (If Any)

- 五域骨架可先以 YAML 文件存在于 `evals/`，不强制首期 WebUI 新建域向导。

### Follow-up Needed

- 019／020 完整 WebUI 体验 → P1-4／P1-5。
- 021 失败→工具面反哺 → P1-6；本条不做自动改工具面。
- chatbi_intl 历史基线作废后的套件重标 → 见 D8／基线声明。

## 交互合同豁免

- 原因：本条以 Eval runner、YAML 协议骨架与发布后服务端 smoke enqueue 机制为主；WebUI 仅复用于现有 `CaseEditor`、`RunList`（消费 `?domain=`）与 `PublishWorkbench` 的最小面增量，不新增一级／二级导航、页面路由或分页 Tab；完整 WebUI 交互合同由 019／020（P1-4／P1-5）各自承载。
- 不改变：现有 Eval／Publish 一级与二级导航结构、页面布局骨架与按钮层级。

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据与补偿 |
|---|---|---|---|---|
| P1 问数方 | 线上问数主路径不变；但 Eval 金标泄漏导致选表误报上线前难以暴露 | 线上问数运行时不变（间接获益于发布前更真实的选表检出） | ＝ | SC-01–SC-04、SC-06；不改变线上问数主路径 |
| P2 治理方 | 评测集无跨表选表断言与五域骨架，历史通过率受泄漏虚高 | 可编排 regex 选表断言、发布后咨询性 smoke 与 `?domain=` 联动；去泄漏后历史通过率不可直比（基线断裂显式披露） | ↑ | SC-05、SC-07–SC-13、SC-15；补偿：D8／SC-13 强制声明新基线 `source-select-v1-post-leak-fix` 并标注旧 `chatbi_intl` 结论作废 |
| P3 运维方 | `chatbi_intl` 套件落入 `superstore_orders` 分支导致日跑信号失真 | 中性模板消除误导信号，日跑复用同一 enqueue API，不强制引入宿主机 cron 或 CI full LLM 负担 | ↑ | SC-02、SC-08–SC-10、SC-13 |
| P4 管理层 | 历史 Eval 通过率受金标泄漏污染，难以作为 AI 飞轮可信度尺 | 声明新基线（`source-select-v1-post-leak-fix`），五域选表正确性具备客观可追踪标尺 | ↑ | SC-01、SC-05、SC-13 |

## 夹具与验证边界

- 最低充分档：`lean`（引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)），复用本机已有 Docker named volume，配合自建小型五域骨架 YAML 与 mock/unit runner 夹具验证，禁止触发万表重灌或 CI 全量 LLM Eval。
- Compose 生命周期：涉及本地 Docker 集成验证时使用显式项目名 `docker compose -f deploy/compose/<file>.yml -p <project>`，验证后 `down` 保留卷。
- 浏览器与计时约束：SC-10／SC-11 涉及 `RunList`／`CaseEditor` WebUI 最小面时，须在真实前台浏览器核验 `?domain=` 联动与保存路径，并与 API 耗时分列。

---

## 1. 背景与取证

### 1.1 事故与承诺

CFO 选表误报暴露 **检出缺口**（非事故根因）。客户承诺「每天跑测评、每天迭代」，覆盖 **损益／资金／资产／Token／GPU**；验收口径＝每类问题 → 哪张表＋什么口径。

### 1.2 现行缺口（2026-12-25 按 `main @ 2a8feae9` 复核）

| # | 事实 | 证据（`main @ 2a8feae9` 实测） |
|---|---|---|
| E1 | `composeQuestion` 把 `expected_measures` 拼成 `superstore_orders.<measure>` 写入 prompt → **金标表名泄漏**，选表正确性结构上不可测 | `scripts/eval/eval-runner.mjs:1382,1425-1432` |
| E2 | `required_tool_input_regex`／`forbidden_tool_input_regex` 执行面已有，`evals/` 内 **0 命中** | `scripts/eval/eval-runner.mjs:616,735,751-754`；仓内用例检索 |
| E3 | 无跨表歧义真实生产问句回灌；`agent_reliability` 例无选表断言 | `evals/agent_reliability/eval/agent-reliability-eval-cases.yaml` |
| E4 | **chatbi_intl 分支缺陷**：`composeQuestion` 仅 `domain === 'kx_financial'` 特殊分支（`:1414`）；`chatbi_intl` 100 例落入 superstore 分支，prompt 被喂 `superstore_orders.*`（**错误表名**）⇒ 该套件选表结论**均不可信** | `scripts/eval/eval-runner.mjs:1414,1425-1432` |
| E5 | Publish 后无 Eval 触发；`trigger` 写死 `manual`；`postPublishEvalDomains` 把**表名**当 domain；`RunList` 不消费 URL `?domain=` | `webui/server/eval/runner.ts:310-312`；`webui/src/pages/publish/PublishWorkbench.tsx:434,1228-1231`（原 11-13 行号 `:415-416` 已漂移至 `:434`）；`webui/src/pages/eval/RunList.tsx:43` 仅本地 `useState("")`，无 `useSearchParams` |
| E6 | 019／020 已有独立 Spec（完整面）；本条只需要最小面 | 清单池 P0-6／P1-4／P1-5 |
| E7 | 用例可跑性字段是 `review_status: "active" \| "needs_review"`（缺省按 active）；**没有**顶层 `status: executable\|draft`。嵌套对象 `executable` 是离线套件的 measure／grain 合同，**不是**跑批门闩 | `webui/server/eval/cases.ts:51`；`webui/server/eval/suite-schema.ts:428,436`；020 Spec §1.5／RES-01 |

### 1.3 取证缺口（不得当事实）

- 客户五域金标「每题绑定表＋口径」的完整清单：不在本仓 → 本条只交付**骨架与断言机制**，不冒充内容完备。
- 日跑调度的宿主机／密钥：部署侧另定 → 本条保证「可被 enqueue／可被 RunList 触发」的产品通路。

---

## 2. 目标

1. 消除 Gold Source Leak：prompt 只列**候选**表／能力，不告知金标表名。
2. 用例侧强制选表断言：`required_tool_input_regex`（必须用 source X）＋`forbidden_tool_input_regex`（禁止 source Y）在五域骨架中有可运行样例。
3. 建立五域 Domain Skeleton（损益／资金／资产／Token／GPU），可日更；含至少一类跨表歧义题型槽位。
4. 修 chatbi_intl／非 kx_financial 域的 `composeQuestion` 错分支，避免再喂 superstore 表名。
5. Publish → smoke enqueue；domain 映射＝真正的 Eval domain（≠ 表名）；RunList 消费 `?domain=`。
6. 接通 019／020 **最小面**：能编排上述两类 regex 断言；能从审计旅程导出脱敏草稿（不自动进跑批）。
7. **声明新基线**：去泄漏后历史通过率不可比；新旧断言不得混在一次对比里。

---

## 3. 非目标

| 不做 | 原因 |
|---|---|
| CI 塞 LLM full eval | 成本／不稳定；P0 明确不做 |
| smoke FAIL 自动回滚 Publish | P0 咨询性（G8） |
| 自动改工具面（021） | P0 不做自动修复器 |
| 客户原话直接落 YAML | 脱敏合成约定 |
| 019／020 完整 WebUI | 归 P1-4／P1-5 |
| 替代 P0-1 口径绑定内容 | 本条是检出器，不是绑定编辑器 |

---

## 4. 设计决策

| 编号 | 决策 | 状态 |
|---|---|---|
| **D1** | 修复 `composeQuestion`：删除金标表名拼接；改为「候选 source／能力列表＋任务题干」；金标只存在于断言字段 | **冻结** |
| **D2** | 选表断言规范：至少使用 `required_tool_input_regex` 与／或 `forbidden_tool_input_regex` 匹配 tool input 中的 source 限定名；执行面复用 runner 既有分派 | **冻结** |
| **D3** | 五域骨架目录／domain id 须稳定可映射（建议与 `evals/<domain>/` 对齐）；每域至少 1 条可解析用例＋选表断言槽；允许 `needs_review` 或草稿区，但**跑批路径隔离**沿用 020 纪律 | **冻结方向**；具体 domain 字符串见 **O1** |
| **D4** | `chatbi_intl` 与一切非 `kx_financial` 域都走中性模板：不出现 `superstore_orders`，也不出现金标表名。没有 `candidate_sources` 时候选列表为空，不得改回超店分支 | **冻结** |
| **D5** | Publish 成功 → enqueue 受影响 Eval domain 的 smoke；`postPublishEvalDomains` 映射表名／文件 → **domain id**（不得把 raw table 当 domain） | **冻结** |
| **D6** | RunList 读取并应用 URL `?domain=`（筛选与／或预填触发表单）；「触发 Run」须真实可触发 | **冻结** |
| **D7** | 019 最小面：CaseEditor／类型／保存校验至少支持 4 型路径断言中的 **regex 两型**（及既有 required／forbidden tool 若已露出则保持）；预算型完整面仍归 019／P1 | **冻结** |
| **D8** | **基线断裂声明（Normative）**：合并去泄漏改动时必须 (a)  bump eval baseline 标签／changelog；(b) 禁止用泄漏期通过率与新区对比；(c) chatbi_intl 历史「选表相关」结论作废并标注 | **冻结** |
| **D9** | 020 最小面：支持从问询旅程导出含 `tool_assertions`（regex 选表）的脱敏草稿到草稿区；不自动进 `evals/**` 跑批 | **冻结**；完整回流 UX 归 P1-5 |
| **D10** | smoke 为咨询性：结果可在 RunList 查看；**不得**自动回滚 Publish；**不得**作为 CI full LLM 门禁 | **冻结** |
| **D11** | `required_tool_input_regex`／`forbidden_tool_input_regex` 匹配的是全部 tool 调用拼成的一段文本，不读 `tool` 字段。P0 不新增按工具限定。用例若写了 `tool:`，校验视为未知字段并失败关闭，避免作者以为它生效 | **冻结** |
| **D12** | 「每天跑」的产品通路就是同一条 enqueue API，可由 RunList 或外部调度调用。本条不交付宿主机 cron、密钥或常驻 worker | **冻结** |
| **D13** | 可跑性对齐仓内字段：`review_status: "active" \| "needs_review"`（缺省／缺字段视为 `active`）。`needs_review` 用例可被解析，但**不得**进入 publish smoke 或本条定义的任何自动入队跑批。只有 `active`（含缺省）可入队。五域目录允许全部为 `needs_review`。**禁止**发明顶层 `status: executable\|draft`；嵌套 `executable` 对象不是本条跑批门闩（见 E7）。本条 smoke／自动入队路径须主动过滤，不得依赖「`review_status` 挡得住 CLI runner」（020 RES-01） | **冻结** |
| **D14** | 不论 O3 最后由谁调用，写入 `eval_run.trigger` 的 smoke 值必须是 `publish_smoke`。现状把该列写死为 `manual`（`runner.ts` INSERT）必须去掉；禁止用 `trigger_reason` 冒充 `trigger` | **冻结** |
| **O1** | 五域 domain id：slug `pl`／`cash`／`asset`／`token`／`gpu`；中文「损益／资金／资产／Token／GPU」只作 title | **已闭合（2026-11-13）＝建议包 S** |
| **O2** | 候选表来源：只用用例字段 `candidate_sources`；禁止跑批时读在线 catalog | **已闭合（2026-11-13）＝建议包 S** |
| **O3** | 发布成功后由服务端在映射出的 domain 上调用 enqueue；客户端不得把表名当 domain | **已闭合（2026-11-13）＝建议包 S** |

> **开放决策守卫**：O1–O3 已由委托人 2026-11-13 整包采纳建议包 S 闭合（R3），R2-F 独立终审亦已于 2026-12-25 裁决 READY 并冻结为 **S2 v0.5**；在另获委托人 S3 开发授权之前仍不得实现对应分支，缺省 fail-closed（≠ S3／R4）。

### 4.1 裁定（已闭合：建议包 S，2026-11-13）

委托人 2026-11-13 会话批准整包采纳建议包 S。决策纸见 [2026-11-13-p0-6-o1-o3-decision-package.md](../reviews/2026-11-13-p0-6-o1-o3-decision-package.md)。

| 项 | 建议 |
|---|---|
| O1 | domain id 用 `pl`、`cash`、`asset`、`token`、`gpu`。中文「损益／资金／资产／Token／GPU」只作 title。客户内容根映射可空；映射为空的域只保留 `review_status: needs_review` 用例 |
| O2 | prompt 候选只来自用例 `candidate_sources`。字段缺失时候选为空，走 D4 中性模板。禁止在 `composeQuestion` 时读取在线 catalog |
| O3 | 映射函数在服务端。发布成功路径只把映射结果交给 enqueue。`postPublishEvalDomains` 不得再把物理表名当作 domain。无映射则不入队，而不是入队 `all` |


---

## 5. 数据模型（Normative）

### 5.1 用例最小选表断言（示意；协议键对齐 `REQ-0262` §2.1）

```yaml
# evals/<domain>/eval/<domain>-eval-cases.yaml  — 骨架示意
# 顶层协议键遵循 REQ-0262 Wave P0：新写采用 eval_schema_version / kind: eval_suite
# （结果 JSON 采用 eval_result_version / runner.kind: offline_batch）；
# 兼容窗内双读旧 lucy_eval_* 键、新旧异值冲突 400 拒绝。
eval_schema_version: 1
kind: eval_suite
suite_id: asset_skeleton_v1
domain: asset
title: 资产域选表骨架
cases:
  - id: asset_count_source_select_001
    question: 资产的数量是多少？   # 合成题干；非客户原话
    review_status: needs_review   # D13；骨架可全部 needs_review；smoke 不得入队
    candidate_sources:            # O2 已闭合（建议包 S）：候选仅来自用例字段
      - mysql-aliyun.asset_finance.<asset_table>
      - mysql-aliyun.<gpu_cost_table>
    tool_assertions:
      # ⚠️ 字段名必须是 **value**，不是 pattern。
      #    runner 契约：`const value = a.value == null ? '' : String(a.value)`（eval-runner.mjs:735），
      #    正则分支用 `new RegExp(value, 'i')`（:752）。
      #    写成 `pattern:` → value 取到 '' → new RegExp('','i') **匹配任意串**：
      #    required_tool_input_regex 恒真（假通过）、forbidden_tool_input_regex 恒真（假失败），
      #    SC-03／SC-04 会假绿。
      - type: required_tool_input_regex
        value: "<asset_table>"      # 必须命中金标 source 片段（取自 019 的 `{type;value;reason}` 合同）
        reason: "选表必须命中金标 source"
      - type: forbidden_tool_input_regex
        value: "<gpu_cost_table>"   # 禁止事故错表
        reason: "不得命中事故错表"
```

> **目标范围说明**（F2）：`*_input_regex` 分支**不读 `a.tool`**——runner 把**全部** tool 调用的
> name ＋ input 拼成一个 `target` 串再匹配（`eval-runner.mjs:657-661`、`:751-761`）。
> `a.tool` 只出现在三个**预算型**断言里（`:779`、`:795`、`:821`）。
> ⇒ 本节的 YAML **不写 `tool:`**（写了也不生效，会误导读者以为按工具限定）；
> 按工具限定不在本条。D11 已冻结：P0 匹配整段 tool 文本；用例里的 `tool:` 字段失败关闭。

### 5.2 发布 → domain 映射

```text
impactedPublishArtifacts → Set<EvalDomainId>
  # MUST NOT: domain := tableName
  # MUST: lookup(table|path|semanticKind) → domain id | omit
```

### 5.3 基线元数据

```text
baseline:
  id: "source-select-v1-post-leak-fix"
  replaces: "pre-2026-11-composeQuestion-leak"
  incomparable_with: ["chatbi_intl_superstore_poisoned"]
```

---

## 核心流程（伪代码）

```text
composeQuestion(case, domain):
  base := case.question (+ prior turns if any)
  # FORBIDDEN: inject expected_measures as "<gold_table>.<m>"
  # FORBIDDEN: fall through to superstore_orders for chatbi_intl or unknown domain
  candidates := deterministicNeutralSort(case.candidate_sources ?? []) # O2：缺失则为空列表；按字典序归一化防金标首位偏置
  return base
       + "\n候选 Source（请自行选择，勿假设金标）："
       + format(candidates)
       + neutralToolHints(domain)               # no gold table name, no superstore default

validateSuiteAndAssertions(doc, cases):
  # REQ-0262 Wave P0 双读单写冲突门禁：新旧键并存且值不等价 → API 400 / CLI 非零退出
  verifyDualSchemaAliasConsistencyOrReject(doc)
  for a in case.tool_assertions (regex types):
    reject if a.tool is present                # D11
    reject if a.pattern is present without valid non-empty a.value
    reject if a.value is missing or "" or invalid RegExp syntax

checkSourceSelection(toolCalls, case):
  return checkToolAssertions(toolCalls, case.tool_assertions)
  # regex matches the concatenated tool blob, not one tool

selectRunnable(cases):
  # D13：对齐 review_status；缺字段视为 active（仅新导出草稿显式写 needs_review）
  return cases where (case.review_status is missing OR case.review_status == "active")
  # needs_review 一律排除；不得读嵌套 executable 对象当门闩

onPublishSuccess(impact):
  domains := mapImpactToEvalDomains(impact)    # D5；表名不得原样成为 domain
  for d in domains:
    runnable := selectRunnable(d)
    if runnable is empty:
      recordAuditEvent(domain=d, trigger="publish_smoke", status="skipped_empty_active_set")
      continue                                 # 严禁将 0/0 记为 PASS
    enqueueSmokeRun(domain=d, trigger="publish_smoke", cases=runnable)
  # DO NOT rollback publish on FAIL or enqueue exception
  # DO NOT enqueue domain "all" merely because impact was non-empty

RunList.mount:
  if url.domain: setDomainFilter(url.domain); prefilling trigger form OK
```

关键失败分支均须映射到 §7 SC。

---

## 7. 验收（SC-01–SC-15）

| ID | 断言 | 证据形态 |
|---|---|---|
| SC-01 | `composeQuestion` 输出**不含**金标 `expected_measures` 拼出的 `<table>.<measure>` 泄漏模式 | runner 单测／快照 |
| SC-02 | 非 `kx_financial` 域（含 `chatbi_intl` 与未知域）的 prompt 不含 `superstore_orders` | 单测 |
| SC-03 | 骨架用例中至少 1 条 `required_tool_input_regex` 在 runner 判真／假路径可测 | 单测 |
| SC-04 | 骨架用例中至少 1 条 `forbidden_tool_input_regex` 可测 | 单测 |
| SC-05 | 五域目录存在且 YAML 可解析；允许全部用例为 `review_status: needs_review` | 文件＋解析测试 |
| SC-06 | 跨表歧义题型槽位至少 1 例（资产类或等价）带禁选错表断言 | 夹具 |
| SC-07 | `mapImpactToEvalDomains`：表名输入不得原样成为 domain；映射表覆盖已知 demo 路径 | 单测 |
| SC-08 | 映射非空时发布成功路径入队 smoke，且 `eval_run.trigger` 存 `publish_smoke`；映射为空时不入队 | 单测 |
| SC-09 | smoke FAIL **不**触发 Publish 回滚 | 单测 |
| SC-10 | RunList 消费 `?domain=`（筛选或预填可观测） | 组件／路由测试 |
| SC-11 | 019 最小面：可保存含 regex 两型的 `tool_assertions`，非法类型失败关闭 | 沿用／收窄 019 SC |
| SC-12 | 020 最小面：旅程→草稿含选表 regex 断言槽；草稿不进跑批路径 | 沿用／收窄 020 SC |
| SC-13 | 基线断裂声明写入 changelog／eval 约定；旧 chatbi_intl 选表结论标注不可信 | 文档门禁 |
| SC-14 | `lint:spec-docs` 对本 Spec／Plan 退出码 0 | 门禁 |
| SC-15 | `review_status: needs_review` 用例不进入 publish smoke 与本条自动入队；带 `tool:` 字段的 regex 断言被拒绝 | 单测 |

全部 SC **未执行**。O1–O3 已闭合（建议包 S）且 2026-12-25 已完成 R2-F 独立终审（READY）并冻结为 **S2 v0.5**，但尚未获得 S3 开发授权且无功能合同收口证据（≠ R4）。D14 的 `trigger` 取值合同已经冻结。本条收口不表示可上线。

---

## 8. 风险

| 风险 | 缓解 |
|---|---|
| 去泄漏后通过率骤降被当成产品回归 | D8 强制新基线；沟通「历史不可比」 |
| 五域空骨架被当成已覆盖客户承诺 | D13：草稿不进自动跑批；发布说明登记内容缺口 |
| domain 映射错误导致 smoke 跑错套件 | SC-07；O1 闭合 |
| 019／020 范围膨胀 | D7／D9 最小面；完整面拒收进本条 |
| CI 被要求加 full LLM | D10 明确拒绝 |

---

## 9. 关联

- 清单：P0-6；最小面 019／020；完整面 P1-4／P1-5；不做 021
- Plan：`docs/plans/lucy-20261107-eval-source-selection-correctness-plan.md`
- 误报防线：§4.6 G6、§4.8 G8；实施序 **W5／W7**
