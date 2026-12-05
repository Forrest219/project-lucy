# 开发台漏斗阶段码并入 S1–S5（取消顶层 `X_*`）审阅报告与优化建议

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-05 |
| 审阅人 | Gemini（治理／文档门禁审阅） |
| 审查提交 | `d35fc7771a64b8ea2018de7103604e93218c446f`（`docs(governance): 取消顶层 X_*，并入 S5 终态带子态`） |
| 审阅对象 | [漏斗 Spec v1.4](../specs/lucy-20261122-spec-status-funnel-gate-spec.md) · [并入 Plan v0.2](../plans/lucy-20261205-funnel-s-substage-consolidation-plan.md) · [DEVELOPMENT.md](../governance/DEVELOPMENT.md) · [`scripts/lint-spec-docs.mjs`](../../scripts/lint-spec-docs.mjs) · [`scripts/lint-spec-docs.test.mjs`](../../scripts/lint-spec-docs.test.mjs) · [常青池](../backlog/README.md) · [归档池](../backlog/archive.md) · 7 份存量迁移 Spec／Plan |
| 审阅范围 | 只读审查文档、lint 实现、单测与提交 diff；不改运行时代码；不提交 commit |
| 裁定（Verdict） | **ACCEPT WITH GAPS**（P0: 0 / P1: 3 / P2: 2；另含 2 项待委托人确认 ASK） |
| 状态界定 | 本报告为过程审阅结论，不替代委托人终稿确权或开发授权；≠ 功能合同收口；≠ 可上线 |

## 1. Verdict

**ACCEPT WITH GAPS**

本次改版的核心结构成立：顶层 `X_DEF`／`X_SUP`／`X_REL` 已取消并收拢进 `S5` 终态带子态，全部 Spec「阶段」格与配对 Plan「状态」头已清零旧 `X_*`，实测 `node scripts/lint-spec-docs.mjs --rule=status-funnel` 与 `--rule=inventory-stage` 均退出 `0`，且提交 `d35fc777` 仅触及 23 个治理文档与 lint/单测文件，**零修改**运行时代码及 0.40 核心业务 Spec。

但存在 3 项 P1 缺口与 2 项 P2 待补项，建议在将本 Plan 从 `S4` 推向 `S5` 收口前以一个小补丁 PR 闭合（无需恢复顶层 `X_*`）。

## 2. 八项审阅清单（PASS / FAIL / ASK）

| # | 审阅项 | 判定 | 核查依据与结论 |
|---|---|---|---|
| 1 | MECE 是否互斥穷尽 | **FAIL** | 顶层 `S1–S4`（在途）与 `S5`（终态带）及 5 个子态本身互斥；但 D8 禁止发布取证使用 `S5.defer`/`S5.wont`/`S5.superseded` 导致**不穷尽**，且未禁功能合同写 `S5.rel`。 |
| 2 | 漏斗单调性／是否把失败当成功 | **PASS** | 实施期维持单一 `S1→S4` 进度链；退出态进入终态带而不再冒充 `S1` 或功能成功收口；三处文档明文禁止 `sum(S5.*)` 当完成率。 |
| 3 | D8／D8b 与 lint 是否一致 | **FAIL** | D8b 6 条在途短语与 `FUNNEL_REL_OPEN_PHRASES` 逐字一致；但 D8 存在双向校验不对称（误封 `发布取证 + 退出子态`、漏拦 `功能合同 + S5.rel`），且 Spec §5 伪代码未同步 `S5.func`。 |
| 4 | 完成率分列是否防 `sum(S5.*)`；裸 `S5`≡`func` 歧义 | **ASK** | 常青池「收口分列」与 `DEVELOPMENT.md` 均明文禁止 `sum(S5.*)`，但尚无机器统计护栏；`S5` 兼作“终态带总称”与“裸 `S5`≡`S5.func`”存在读图双义，需确认新 Spec 规范与 71 份存量显式化节奏。 |
| 5 | `defer`／`wont`／`superseded` 分类是否对 | **ASK** | 7 份存量迁移中 6 份准确，唯 `concept-registry-lucy-ops-control-plane`（P1-11）由 `X_DEF` 改为 `S5.superseded` 与正文“v0.7 增量挂 REQ-0170 W-B 待开发”存在语义张力，需委托人确认。 |
| 6 | Plan 镜像／inventory 同码遗漏 | **FAIL** | Spec 头部、配对 Plan 头部与常青池主表／归档表已同码且两项 lint 全绿；但 `docs/README.md`、`docs/plans/README.md`、`DEVELOPMENT.md`、`test-layers-and-release-gates.md`、`e2e-ledger.md` 存在多处现值镜像遗漏。 |
| 7 | 是否误改运行时或 0.40 核心业务 Spec | **PASS** | `git show d35fc777 --stat` 确认仅触及 23 个文档与 lint/单测文件，零触及 `webui/`／KTX／运行时与 0.40 核心业务 Spec；7 份存量业务 Spec 仅改阶段与状态前缀。 |
| 8 | 裸 `S5` 与历史口述 `X_REL` 是否必须阻塞 | **PASS** | **均不阻塞**。71 份裸 `S5` 按 `S5 ≡ S5.func` 放行、另批显式化是合理降噪；Changelog 与历史收口记录中的 `X_REL`／`X_DEF` 属历史事实，按 `DEVELOPMENT.md` 不应回改，只需清现值镜像。 |

## 3. Findings（按严重度分列）

### P1（建议在 Plan `S4→S5` 收口前补齐）

1. **[P1] 发布取证被禁止使用退出子态，且功能合同未禁止 `S5.rel`（MECE 与 D8 双向校验缺口）**
   - **路径**：`scripts/lint-spec-docs.mjs`（L491–L498）、`docs/specs/lucy-20261122-spec-status-funnel-gate-spec.md`（D8）
   - **为何**：`checkStatusFunnel` 在 `闭口层级 === "发布取证"` 时拒绝所有 `code.startsWith("S5.") && code !== "S5.rel"`。顶层 `X_DEF`／`X_SUP` 取消后，一份被延期、结案不做或被取代的发布取证 Spec **无任何合法终态码可用**；同时，函数未校验 `闭口层级 === "功能合同"` 不得使用 `S5.rel`，功能合同误标 `S5.rel` 可绕过门禁。
   - **改法**：
     - 修订 D8：`发布取证` 仅禁止 `S5`／`S5.func`，**放行** `S5.rel`（收口终态）及 `S5.defer`／`S5.wont`／`S5.superseded`（退出终态）。
     - 在 `checkStatusFunnel` 增补反向约束：`闭口层级 === "功能合同"` 时禁止 `code === "S5.rel"`。

2. **[P1] 多处现值索引与治理正文残留旧 `X_*` 镜像**
   - **路径**：
     - `docs/README.md`（L70 `REQ-0166` `X_DEF`；L145 `mcp-upgrade-compatibility` `X_REL`；L147 `customer-upgrade-reliability-gate` `收口终态＝X_REL`）
     - `docs/plans/README.md`（L134 `customer-upgrade-reliability-gate-plan.md` `收口终态＝X_REL`）
     - `docs/governance/DEVELOPMENT.md`（L236 `§3.1（S4／X_DEF 一对多）`；L291 `archive.md（X_DEF/X_SUP 归档）`）
     - `docs/governance/test-layers-and-release-gates.md`（L47 `npm run lint:status-funnel` 描述仍写 `S1–S5／X_*`、`收口 X_REL`）
     - `docs/governance/e2e-ledger.md`（现行台账行 L51 `REQ-0166`、L123 `P1-53`、L162 `P1-29`、L233 `GAP-UAT-P1-28-VALUE`）
   - **为何**：违反 `DEVELOPMENT.md`「状态登记只有一份现值」同批更新纪律；规则正文和索引残留旧码会导致后续会话抄回 `X_*`。
   - **改法**：同批将上述现值行与规则正文更新为 `S5.rel`／`S5.defer`／`S5.wont`／`S5.superseded`；`e2e-ledger.md` 底部 2026-11-22 历史变更日志（L332–L334、L383）保留不改。

3. **[P1] 漏斗 Spec v1.4 内部 §2／§5 与 D2／D8／lint 实现漂移**
   - **路径**：`docs/specs/lucy-20261122-spec-status-funnel-gate-spec.md`（§2 目标第 1、3 条；§5 伪代码）
   - **为何**：§2 仍写 `（S1–S5 + X_*）` 与 `（或 X 退出）`；§5 伪代码仍写 `code == "S5"` 与 `code != "S5"`，漏掉了 `S5.func` 与 D8 子态约束，与 `scripts/lint-spec-docs.mjs` 实际逻辑（`funnelIsFuncClosed(code)`）不一致。
   - **改法**：更新 §2 目标表述去掉顶层 `X_*`；§5 伪代码改用 `isFuncClosed(code)` 并补上 D8 双向闭口层级校验。

### P2（可随补丁 PR 一并吸收）

4. **[P2] `concept-registry-lucy-ops-control-plane` 迁为 `S5.superseded` 语义存疑**
   - **路径**：`docs/specs/lucy-20261109-concept-registry-lucy-ops-control-plane-spec.md`（L8–L9）、`docs/plans/lucy-20261109-concept-registry-lucy-ops-control-plane-plan.md`（L8）、`docs/backlog/archive.md`（L18）
   - **为何**：该条原码为 `X_DEF`，头部现状写明“v0.5 历史 SC-01–SC-22 保留；v0.7 SYNC-02 增补终稿已确权，实施与验收归 REQ-0170 W-B，待开发授权”，并未声明整份 Spec 被哪份新 Spec 废弃取代；标 `S5.superseded` 易被误解为整份合同作废。
   - **改法**：向委托人确认——若属增量延后挂靠 REQ-0170，改回 `S5.defer`；若确认为被取代，在状态行显式注明「被 REQ-0170 取代」。

5. **[P2] 单测覆盖边界缺口与两处现行文档口述残留**
   - **路径**：`scripts/lint-spec-docs.test.mjs`（SC-03、SC-06、SC-07/08、SC-12）、`docs/specs/lucy-20261118-mcp-upgrade-compatibility-spec.md`（§9）、`docs/backlog/entries/REQ-0145-admin-list-first-page.md`（L10）
   - **为何**：单测未覆盖 `S5.func` 触发 D4、`S5.func`/`S5.rel`/`S5.defer` 触发 D6「收口范围」、点分码（`S5.rel｜` vs `S5｜`）触发 D7 Plan 镜像；两处现行说明仍写 `X_REL`（`mcp-upgrade-compatibility` §9、`REQ-0145` 授权边界）。另注：`lint-spec-docs.test.mjs` 的全仓现状测试当前有 23 条失败，均为分支既有 Plan 形态债，与 `d35fc777` 无关。
   - **改法**：补齐上述 4 组单测，并清理两处现行说明中的 `X_REL`（`live-tables-cold-read-perf` Changelog 历史行不改）。

## 4. 迁移抽样表

| 条目 / 文件 | 闭口层级 | 迁移前 | 迁移后 | Plan 与池镜像核查 | 判定与备注 |
|---|---|---|---|---|---|
| `mcp-upgrade-compatibility`（P1-53） | 发布取证 | `X_REL` | `S5.rel` | Plan 头部、常青池已同步；`docs/README.md:145`、`e2e-ledger.md:123`、Spec §9 仍写 `X_REL` | 阶段码 **PASS**；现值镜像 **FAIL** |
| `release-perf-baseline-gate`（P1-13） | 发布取证 | `X_REL` | `S5.rel` | Plan 头部、常青池均已同步 | **PASS** |
| `ontology-lite`（P1-10） | 功能合同 | `X_DEF` | `S5.wont` | Plan 头部、`archive.md` 均已同步 | **PASS**（委托人 2026-11-13 明示结案不做） |
| `concept-registry-lucy-ops`（P1-11） | 功能合同 | `X_DEF` | `S5.superseded` | Plan 头部、`archive.md` 均已同步 | **ASK**（正文为历史收口＋v0.7 增量挂 REQ-0170，未明示被取代） |
| `live-tables-cold-read-perf`（REQ-0166） | 功能合同 | `X_DEF` | `S5.defer` | Plan、entry、`archive.md` 已同步；`docs/README.md:70`、`e2e-ledger.md:51` 仍写 `X_DEF` | 阶段码 **PASS**；现值镜像 **FAIL**；Changelog 保留历史 `X_DEF` 合理 |
| `storage-readiness`（P1-71） | 功能合同 | `X_DEF` | `S5.defer` | Plan 头部、`archive.md` 均已同步 | **PASS** |
| `help-center-experience`（P2-2） | 功能合同 | `X_DEF` | `S5.defer` | Plan 头部、`archive.md` 均已同步 | **PASS** |

## 5. 优化建议（无需恢复顶层 `X_*`）

### 5.1 立即执行（本 Plan 收口前补丁 PR）

1. **补齐 D8 双向闭口校验，闭合 MECE 缺口**
   在 `scripts/lint-spec-docs.mjs` 将 D8 逻辑改为精确双向约束：
   ```js
   const layer = funnelCloseLayer(specText);
   if (layer === "发布取证" && funnelIsFuncClosed(code)) {
     return fail("「闭口层级」为发布取证时，「阶段」不得为 S5／S5.func；收口用 S5.rel，退出用 S5.defer／S5.wont／S5.superseded，实施期用 S1–S4（D8）");
   }
   if (layer === "功能合同" && code === "S5.rel") {
     return fail("「闭口层级」为功能合同时，「阶段」不得为 S5.rel；功能收口用 S5／S5.func，退出用 S5.defer／S5.wont／S5.superseded（D8）");
   }
   ```
   这样两条闭口层级都完整覆盖「在途 `S1–S4` + 各自成功收口 + 共享退出三态」，真正满足 MECE。

2. **一次清零全部现值镜像中的旧 `X_*`**
   集中更新 `docs/README.md`、`docs/plans/README.md`、`docs/governance/DEVELOPMENT.md`、`docs/governance/test-layers-and-release-gates.md`、`docs/governance/e2e-ledger.md` 现行行，以及 `mcp-upgrade-compatibility` §9 与 `REQ-0145` 授权边界；**不碰**历史 Changelog、历史审阅记录与历史收口文件名。

3. **对齐漏斗 Spec v1.4 内部一致性与单测**
   同步修正 Spec §2／§5 伪代码；在 `scripts/lint-spec-docs.test.mjs` 增补 6 条单测：
   - `发布取证` + `S5.defer`／`S5.wont`／`S5.superseded` → 通过
   - `功能合同` + `S5.rel` → 失败
   - `S5.func` + 未收口短语（D4）→ 失败
   - `S5.func` + `收口范围` → 通过；`S5.rel`／`S5.defer` + `收口范围` → 失败
   - Plan 镜像点分码边界：Spec=`S5.rel` 时 Plan 写 `S5｜` 必须失败、写 `S5.rel｜` 必须通过

### 5.2 中期治理加固（防完成率误读与语义漂移）

4. **把「禁 `sum(S5.*)`」做成机器辅助而非纯口头纪律**
   后续编写漏斗统计／canvas 生成脚本时，内置单一归一化与分桶函数：
   - 先将裸 `S5` 归一化为 `S5.func`；
   - 强制输出 3 个独立桶：`func`（`S5.func`）、`rel`（`S5.rel`）、`exit`（`S5.defer` + `S5.wont` + `S5.superseded`），不提供 `totalS5` 汇总字段，从数据结构层面消除“把退出当成功”的误算可能。

5. **裸 `S5` 渐进显式化路线（避免一次性大 diff 冲击 0.40）**
   - **短期（零成本）**：在 `DEVELOPMENT.md` 与 `docs/backlog/README.md` 明确「新增或新收口的功能合同 Spec **优先写 `S5.func`**，存量裸 `S5` 继续合法等价 `S5.func`」。
   - **后续另批授权**：待 0.40 关键波次平稳后，用一次性脚本将 71 份存量裸 `S5`（Spec + 配对 Plan + 常青池）统一刷成 `S5.func`，届时 `S5` 仅作终态带总称、彻底消除“顶层带名 vs 成功子态”双义。

6. **补齐常青池退出态与「暂缓开发」的边界提示**
   `docs/backlog/README.md` 授权边界已明确区分「暂缓开发（留活跃表、维持现行 S 码、目标版本置 `—`）」与「`S5.defer`（沉降归档池）」。建议在 `DEVELOPMENT.md`「开发台漏斗阶段码」增加一句交叉指针，防止不同 agent 把“暂缓开发”直接错迁成 `S5.defer` 或反向错放活跃表。

## 6. 优化落地与自检记录（2026-12-05，已授权执行）

依据委托人 2026-12-05 授权，已执行 P1-1～P1-3、P2-5 及 §5.2 第 5–6 条优化（不触及运行时代码与 0.40 核心业务 Spec，不改写历史变更日志，未自动 commit／push）：

### 6.1 已落地改动（10 个既有文件 + 本报告）

1. **D8 双向闭口约束与 MECE 闭合**：
   - `scripts/lint-spec-docs.mjs`：`checkStatusFunnel` 修订为双向约束——`发布取证` 仅禁 `S5`／`S5.func`、放行 `S5.rel` 与退出三态（`S5.defer`／`S5.wont`／`S5.superseded`）；`功能合同` 禁 `S5.rel`。
   - `docs/specs/lucy-20261122-spec-status-funnel-gate-spec.md`：同步 §2 目标、§3 D8、§5 伪代码（引入 `isFuncClosed(code)` 与双向校验）及 §6 SC-06。
2. **单测边界补全**：
   - `scripts/lint-spec-docs.test.mjs`：补齐 `SC-03`（`S5.func` 触发 D4）、`SC-06`（`功能合同 + S5.rel` 失败、`发布取证 + 退出三态` 通过）、`SC-07／SC-08`（`S5.func`／`S5.rel`／`S5.defer` 收口范围）、`SC-12`（点分码 Plan 镜像边界）。
3. **治理正文与现值镜像清零**：
   - `docs/governance/DEVELOPMENT.md`：同步 L236／L291 旧 `X_*` 表述，增补新收口优先写 `S5.func` 指引、D8 双向约束及常青池「暂缓开发」与 `S5.defer` 边界交叉指针。
   - `docs/governance/test-layers-and-release-gates.md`：更新 `npm run lint:status-funnel` 描述。
   - `docs/README.md`（L70／L145／L147）、`docs/plans/README.md`（L134）、`docs/governance/e2e-ledger.md`（现行表 L53／L125／L164／L235，保留底部 2026-11-22 历史日志与划线历史项）。
   - `docs/specs/lucy-20261118-mcp-upgrade-compatibility-spec.md`（§9）、`docs/backlog/entries/REQ-0145-admin-list-first-page.md`（L10）、`docs/backlog/entries/REQ-0129-row-policy-config-ux-phase0.md`（L31）。

### 6.2 自检实测结果

- `node scripts/lint-spec-docs.mjs --rule=status-funnel`：PASS（exit 0，768 files scanned）
- `node scripts/lint-spec-docs.mjs --rule=inventory-stage`：PASS（exit 0）
- `node scripts/lint-spec-docs.mjs --rule=stale-status`：PASS（exit 0）
- `node scripts/lint-spec-docs.mjs --rule=status-vocab`：PASS（exit 0）
- `node --test scripts/lint-spec-docs.test.mjs`：**61/62 PASS**（含全部漏斗／词表／交互合同单测；唯一失败为 `仓库现状：门禁在基线之上必须通过`，系分支上 4 份无关 Plan 的 16 条既有形态违规，与本次改动无关）。
- `git grep -n -E 'X_REL|X_DEF|X_SUP' -- docs/governance/ docs/README.md docs/plans/README.md docs/backlog/`：现值条目 **0 残留**（仅剩 `e2e-ledger.md` 划线历史项 L219 与 2026-11-22 历史日志 L334–336、L385）。

### 6.3 裁定与显式化（已闭合）

- **P2-4（已闭合）**：委托人 2026-12-05 裁定选 A，`P1-11 / REQ-030-032`（`concept-registry-lucy-ops-control-plane`）Spec／Plan／`docs/backlog/archive.md` 已同步改为 `S5.defer`。
- **裸 `S5` 存量显式化（已闭合）**：委托人 2026-12-05 授权清理；存量功能合同收口阶段格已统一显式为 `S5.func`（含配对 Plan／常青池同码与 `webui/docs/191`）；lint 仍保留裸 `S5`≡`S5.func` 等价。

