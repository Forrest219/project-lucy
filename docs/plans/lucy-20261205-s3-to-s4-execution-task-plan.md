# S3→S4 执行任务拆分（code review 迭代）

| 元数据 | 内容 |
|---|---|
| 文档名称 | S3→S4 执行任务拆分（code review 迭代） |
| 文档类型 / 版本 | 执行 Plan / v0.6 |
| 撰写日期 | 2026-12-05 |
| 撰写人 | Codex（v0.4／v0.6 审阅修订：Gemini） |
| 委托人 | xingchen |
| 基于材料 | [Taskboard v1.1](../roadmap/lucy-20261203-s2-s3-s4-dependency-taskboard.md) · [作战进度板](../roadmap/lucy-20261203-s2-s3-s4-dependency-progress.md) · [0.40 Roadmap](../roadmap/lucy-20261204-lucy-0-40-roadmap-progress-checklist.md) · [台账一致性审阅](../reviews/2026-12-05-lucy-v040-spec-funnel-vs-factual-progress-review.md) |
| 适用范围 | 0.40 主列车（0161／0171／0172／0173）与快车道（0153／0156／0158／0160／0162）S3→S4 的分批多 Agent 任务切片、独立 review 迭代与台账复写 |
| 输出位置 | `docs/plans/lucy-20261205-s3-to-s4-execution-task-plan.md` |
| 状态 | S3｜v0.6 执行编排（2026-12-05 委托人裁决并授权分批并行执行：暂不推进 Docker 实跑、WebUI 改动与统一验证，将剩余后端／脚本／台账开发与独立 CR 拆为 Wave 1–3 并行流水线）。按既有授权推进开发台状态；**不新增授权；≠ UAT PASS；≠ 功能合同收口；≠ 可上线** |
| 授权边界 | 只领用 Taskboard／进度板已授权的 TB 子项；共享写路径串行；不改未授权 REQ 的运行代码（T1 仅补齐 `e2e-ledger.md` 中 `0175–0179` 存量缺失勾连行以闭合文档门禁，不触及其 Spec／代码／授权态） |
| 验收 | `S4-B0..B3` 同批无冲突并行、跨批按 Batch Gate 串行；每个 Task 须经独立静态 code review PASS；当前阶段不要求 Docker／浏览器实跑，相关运行证据统一后置到最终候选门禁；最终快车道五条与主列车四条 Spec／Plan／池表／plans README／e2e-ledger 同步 S4 |

## 目标与范围边界（MECE）

把纳入范围的 **9 条 S3** 需求从 **S3（实施中）** 推进到 **S4（实现已落地／待验收）**，每项按「实现 → CR1 → 修正 → CR2 独立审阅 → CR-PASS」闭环，禁止口头绿跳审。

- **纳入范围（9 条 S3）**：
  - **快车道（5 条）**：`REQ-0153／0156／0158／0160`（实现已落地且已有规模档 UAT PASS）＋ `REQ-0162`（实现与 53 项单测已落地，**UAT 仍 `NOT RUN`**；升 S4 仅表示实现已落地待验收，**不得**写成 UAT PASS）。
  - **主列车（4 条）**：`REQ-0171／0161／0172／0173`（承接《作战进度板》2026-12-05 现值：已 `DONE` 的 `TB-171-D`／`TB-172-W2` 与已 `REVIEW` 的切片不返工，只收口未闭残项）。
- **明确排除（非目标）**：
  - `v0.35.0` 遗留的 3 条 S3：`REQ-030-100`（P1-79）、`REQ-030-098`（P1-77）、`REQ-030-096`（P1-75）不在本 Plan 范围内。
  - `TB-173-8`（局部并压）与四套全量 `G-SUITE-*` 正式 UAT 属于 S5 收口轨，不在本 Plan 出口。
  - R4 轨（`REQ-0170` 已为 S4，仅进度板 `TB-S-170` 滞后标 `TODO`；概念新增转换待 R4）及未获开发授权条目（`0165／0120／0121／0175–0179`）不在本 Plan 开发范围内（`0175–0179` 仅由 T1 补齐 `e2e-ledger.md` 存量缺失勾连主行，保持 `S1`／`NOT RUN` 事实态）。
  - `REQ-0143`（已为 S4）不在本 Plan 代码修改范围内；`T7` 仅产 `0143` 旧保护退场门禁证明，不修改 `0143` 运行代码。
- **状态真值（SOT）分工**：本文件是静态分批与任务切片合同；**活进度（TB 状态、门禁勾选、跑次指针）只在 [作战进度板](../roadmap/lucy-20261203-s2-s3-s4-dependency-progress.md) 更新**，禁止双写漂移。

## 迭代与批次规则

> **编号纪律对齐**：为遵守《作战进度板》编号约定（历史 `Batch 0–4` 勿再领同名，前瞻主编号仍为 `R2／R3／R4`），本 Plan 使用 **`S4-B0..B3`** 作为 S3→S4 内部执行批次号，整体挂接于进度板当前 **`R3`**（`R3-W2` 之后）推进，并在每批出口同步回写进度板 `§3`／`§4`。

```text
S4-Bk（同批内无共享写冲突的槽位并行）
  └─ 各 Task：开发／文档变更 → 定向静态验证 → CR1（Owner）→ 修正 → CR2（独立审阅）→ 静态 CR-PASS
S4-Bk 全部 Task CR-PASS ＋ 出口 Gate 核验 ＋ git commit
  → 放行 S4-B(k+1)
```

- **静态 CR-PASS**：无未修 P0／P1，适用单测／`typecheck`／lint 通过；当前阶段不要求 Docker／浏览器实跑。证据路径落盘（`docs/reviews/YYYY-MM-DD-*-cr1.md` 与 `*-codex-cr2.md`）。实跑／浏览器证据不得用静态 review 冒充，统一后置到最终候选门禁。
- **PASS WITH WARN**：仅当无阻塞且警告逐条归因；不得作为整批替代 PASS。
- **跨批次串行（Batch Gate）**：上一 `S4-Bk` 未全部 CR-PASS 并完成 `git commit`，下一批次不得开工。
- **同批次并行**：仅限文件边界不重叠的槽位；命中共享写文件的任务须按「共享文件写锁」表顺序合入，同文件同时仅一个 `DOING` Owner。

## 开工前置

1. **工作区先收口**：当前分支 `lucy-v0.40` 与远端同步；`S4-B0` 开工前须先将工作区既有 16 项未提交文档改动（13 改＋3 新增，含本 Plan、`REQ-0190` 与台账刷新）单独收口归因并提交，确保 `S4-B0` 的 `git commit` 仅包含本批变更。
2. **核对进度板现值**：确认 `G-DOC-B1`、`G-ID-CLEAN`、`G-171-FENCE`、`G-171-WRITE`、`G-172-B2`（接口）及 `R3-W2 scoped Day-0` 已落盘，本轮只补未闭残项。
3. **验证范围边界**：本 Plan 不开新全量 UAT 套件；当前只推进开发台 S4 收口与静态定向验证。Docker split、切源 SC-04、浏览器计时等实跑证据统一后置。

### 当前阶段裁决（2026-12-05，v0.6）

1. **S4 出口**：先按「服务端／脚本实现已落地＋独立静态 code review PASS」收口；暂不推进 Docker 实跑、WebUI 改动与统一验证。
2. **已收口基线**：`S4-B0`（`T1 / T2 / T5a`，commit `f3e3b26b` ＋ [静态 CR PASS](../reviews/2026-12-05-s4-b0-static-code-review.md)）与 `S4-B1` 内 `T6` 代码（commit `f4c6f278`，`access-store` 161 测＋`typecheck` 绿）已落盘。
3. **开发与 CR 拆轨并行（Wave 1–3）**：剩余工作拆为独立开发任务（`DEV-*`）与独立静态 Code Review 任务（`CR-*`），按共享写锁分 3 波流水线并行执行（见下节）。
4. **明确暂缓（统一后置）**：
   - **WebUI 轨**：`RoleDetail.tsx`（0161 复制／说明交互）、`TableWhitelist.tsx`（0173-T04）前端联动与真实前台浏览器＋即时计时、`lint:design-system` 页面复核。
   - **Docker 轨**：`171-C N-02` Docker split 冷启实跑、`171-F` 专用卷迁移→切源 WAL 完整 `SC-04` 实跑、`seed-rwd0173-fixtures.mjs --apply` 容器灌数。
   - **统一验证轨**：`173-T00` 冻结基座正式配对基线、最终共享候选 `G-DAY0`、四套全量 `G-SUITE-CDP / LCR / WRC / RWD`、`TB-173-8` 局部并压、`REQ-0162` UAT。
5. **诚实边界**：静态 PASS ≠ UAT PASS ≠ 功能合同收口 ≠ 可上线；后置证据未齐前不得宣称运行／页面验证完成。

### 剩余工作并行拆分（Wave 1–3：Dev ∥ CR，不含 Docker／WebUI／统一验证）

> **工作区隔离前提**：当前主工作区混有并发未提交改动（`REQ-0191`/`0192` 等，已触及 `acl.ts`、`ops-ktx-batch.ts` 与 `e2e-ledger.md`）。并行执行须使用独立分支／worktree（或先隔离无关改动），严禁串味提交。

```text
Wave 1（4 路无冲突并行）
  ├─ [CR-T6]   独立审阅 T6 (f4c6f278) ＋ 回写进度板 TB-171-E
  ├─ [DEV-T3]  0161 服务端写主路径（tokens.ts / roles.ts / req0161-first-grant.ts / ops-ktx-batch.ts / 161-D 夹具单测；不改 RoleDetail.tsx）
  ├─ [DEV-T4a] 0172 服务端读面索引化（row-policy-views / authorization-summary / access-map / acl.ts / 金样本单测；不碰 roles.ts 与前端）
  └─ [DEV-T7]  0171-F 切源／回退／0143 退场门禁静态代码与单测（wal-sc04-cutover* / wal-rollback-bundle* / 切源脚本；不跑 Docker，不改 0143 代码）

Wave 2（DEV-T3 合入共享文件后启动，5 路流水线并行）
  ├─ [CR-T3]   独立审阅 DEV-T3
  ├─ [CR-T4a]  独立审阅 DEV-T4a
  ├─ [CR-T7]   独立审阅 DEV-T7
  ├─ [DEV-T4b] 0172-W1 宽角色确认落盘／内存残项 H-01/M-01（在 DEV-T3 后串行合入 roles.ts，不改前端）
  └─ [DEV-T5b] 0173-T07 Ops 批量去重（在 DEV-T3 后独占 ops-ktx-batch.ts＋定向单测）

Wave 3（收尾 CR 并行 → 台账 S4 复写）
  ├─ [CR-T4b] ∥ [CR-T5b]（并行独立审阅）
  └─ 全部 CR-* PASS → [DEV-T8]（主列车 4 条台账升 S4）→ [CR-T8]（文档与门禁终审）
```

| 并行 Task | 类型 | 波次 | 依赖 | 独占／串行边界 | 出口证据 |
|---|---|---|---|---|---|
| **CR-T6** | CR | Wave 1 | `f4c6f278` | 只读代码＋写 `docs/reviews/`＋进度板 | `docs/reviews/2026-12-05-s4-b1-t6-static-cr.md`＋进度板 `TB-171-E` 回写 |
| **DEV-T3** | Dev | Wave 1 | `T6` | `tokens.ts`、`roles.ts`、`req0161-first-grant.ts`、`ops-ktx-batch.ts`、`161-D` 夹具 | 0161 定向 Vitest＋`typecheck` 绿（不含 `RoleDetail.tsx`） |
| **DEV-T4a** | Dev | Wave 1 | `T2` | `row-policy-views.ts`、`authorization-summary.ts`、`access-map.ts`、`acl.ts`、金样本脚本 | 读面与等价 Vitest＋`typecheck` 绿（不碰 `roles.ts`） |
| **DEV-T7** | Dev | Wave 1 | `T6` | `access-store/wal-sc04-cutover*`、`wal-rollback-bundle*`、切源脚本单测 | `access-store` 切源／回退／0143 门禁单测＋`typecheck` 绿（不跑 Docker、不改 `0143`） |
| **CR-T3** | CR | Wave 2 | `DEV-T3` | 只读代码＋写 `docs/reviews/` | `docs/reviews/2026-12-05-s4-b1-t3-static-cr.md` |
| **CR-T4a** | CR | Wave 2 | `DEV-T4a` | 只读代码＋写 `docs/reviews/` | `docs/reviews/2026-12-05-s4-b1-t4a-static-cr.md` |
| **CR-T7** | CR | Wave 2 | `DEV-T7` | 只读代码＋写 `docs/reviews/` | `docs/reviews/2026-12-05-s4-b2-t7-static-cr.md` |
| **DEV-T4b** | Dev | Wave 2 | `DEV-T3` | `roles.ts`（在 `DEV-T3` 后串行接棒） | 宽角色确认落盘与内存残项定向 Vitest＋`typecheck` 绿 |
| **DEV-T5b** | Dev | Wave 2 | `DEV-T3` | `ops-ktx-batch.ts`（在 `DEV-T3` 后独占） | `173-T07` 两项 Ops 批量去重定向 Vitest＋`typecheck` 绿 |
| **CR-T4b** | CR | Wave 3 | `DEV-T4b` | 只读代码＋写 `docs/reviews/` | `docs/reviews/2026-12-05-s4-b1-t4b-static-cr.md` |
| **CR-T5b** | CR | Wave 3 | `DEV-T5b` | 只读代码＋写 `docs/reviews/` | `docs/reviews/2026-12-05-s4-b2-t5b-static-cr.md` |
| **DEV-T8** | Dev | Wave 3 | 上述 `CR-*` 全 PASS | 仅文档：4 条 Spec／Plan、backlog、plans README、`e2e-ledger.md`、进度板 | 主列车 4 条同码 S4；全量文档门禁绿（注：工作区外围 `REQ-0191` 需隔离或另修） |
| **CR-T8** | CR | Wave 3 | `DEV-T8` | 只读＋写 `docs/reviews/` | `docs/reviews/2026-12-05-s4-b3-t8-doc-cr.md` |

## 任务清单（MECE 切片）

| Task | 批次／槽 | 映射 TB 与现值基线 | 关键交付（仅未闭残项） | 出口判据 | Review |
|---|---|---|---|---|---|
| **T1 台账快车** | `S4-B0`／E | `TB-S-PERF` 关联 5 条 S3＋存量 `e2e-ledger` 缺口 | ① `0153／0156／0158／0160`（规模档 UAT PASS）＋`0162`（53 单测落地、保留 `UAT NOT RUN`）的 Spec、Plan、backlog、plans README（同步修陈旧索引）、`e2e-ledger.md` 同步升 S4；② 补齐 `e2e-ledger.md` 中 `REQ-0175`–`REQ-0179` 存量 5 条缺失勾连主行（保持 `S1`／`NOT RUN` 事实态）；③ `scripts/lint-spec-docs.mjs` 支持需求池草稿表解析，使新增勾连行可核 | 5 条阶段码同码 S4；0162 不得写 UAT PASS；`lint:status-vocab`／`lint:inventory-stage`／`lint:e2e-ledger` 全绿 | 文档 review PASS |
| **T2 0171 主轴 B／C 收口** | `S4-B0`／A | `TB-171-0／A（T01B 交接界定）／B／C`（承接已 DONE 的 `171-D`） | 补齐 `171-0` 预检、明确 `171-A`（`T01B`）向 `172-W1` 的宽 Role 落盘交接边界（不与 T4 重复改写确认落盘）、收口 `171-B` N-01（`byUserId` 全量替换／ACL 等价／内存）与 `171-C` N-02（`split` 冷启连续性）＋定向单测 | ACL 等价、编译次数、split 冷启代码与单测证据齐；Docker split 实跑后置；`acl.ts` 与 171 接口冻结 | 静态代码 review PASS |
| **T5a 0173 独立去重与护栏** | `S4-B0`／D | `TB-173-0（仅夹具／脚本准备）／1／2`（消费已 DONE 的 `G-172-B2`＋`G-171-FENCE`） | T00 夹具／脚本准备（不在未冻结的 171／172 基座上冻结正式 T00 配对基线）、`package.json` 增加夹具脚本别名、T01 问数护栏（严格重验＋共享消费）、T02–T06 独立去重（`query-guardrails`／`semantic-identity`／`source-descriptions`／`TableWhitelist.tsx`／`live-catalog`／`governance-observability`） | `SC-01..SC-06` 主路径实现与定向单测绿；`TableWhitelist.tsx` 前台浏览器＋即时计时证据后置；`T04` 独占该文件 | 静态代码 review PASS |
| **T6 0171-E WAL 收口** | `S4-B1`／A（先于 T3） | `TB-171-E`（承接 R2-W3 已 REVIEW 切片） | `access-store`／WAL schema／audit 短事务与 §5.2.1 共同提交未闭残项 | `SC-05／06` 实现与短事务／共同提交接口定稿，供 T3 消费 | 代码 review PASS |
| **T3 0161 正式配置写主路径** | `S4-B1`／B（消费 T6） | `TB-161-A／B／C`＋`TB-161-D（仅夹具／seed 准备，不含 Step 6 全量 G-SUITE-LCR／AC11）` | 消费 171 提交／激活接口（兼容＋WAL 双载体），落地 `tokens.ts`／`roles.ts`／`RoleDetail.tsx`／`ops-ktx-batch.ts` 的共同提交、复制、问数保护与夹具收口 | AC1–AC10 主路径实现落地；`RoleDetail.tsx` 具前台浏览器＋即时计时证据；`roles.ts`／`tokens.ts` 串行合入无冲突 | 代码 review PASS |
| **T4 0172 宽角色残项与读面** | `S4-B1`／C（服务端读面与 T3 并行） | `TB-172-W1`＋`TB-172-W3（仅读面索引化与金样本准备，不含全量 G-SUITE-WRC）`（承接已 DONE 的 `W2` B-2 接口） | 作为宽 Role 确认落盘单一 Owner 承接 `171-A`（`T01B`）交接，收口 W1 确认落盘／内存残项（`H-01`/`M-01`）与 W3 读面索引化（复用 T2 索引：`row-policy-views.ts`、`authorization-summary.ts`、`access-map.ts`、`acl.ts`）及金样本准备 | `CR-01..CR-06` 主路径与等价回归绿；`roles.ts`／`RoleDetail.tsx`（若触及）在 T3 后串行 | 代码 review PASS |
| **T7 0171-F 切源复验** | `S4-B2`／A | `TB-171-F`（承接 R3-W1 已 REVIEW 脚本） | 专用卷迁移→切源 WAL→完整 SC-04 复验→回退与 `0143` 旧保护退场门禁证明（仅产门禁证明，不改 `REQ-0143` 运行代码） | 切源代码／脚本与单测证据齐；切源后 SC-04 实跑后置；活跃保护禁回退；已吊销 Token 回退不复活 | 静态代码 review PASS |
| **T5b 0173-T07 Ops 批量** | `S4-B2`／D | `TB-173-7`（消费 `G-171-WRITE`＋T3 正式身份） | 两项 Ops 批量适配器（`ops-ktx-batch.ts`）去重与授权／漂移／重放／恢复单测及联验准备 | `SC-07` 主路径实现与定向单测绿；无 `ops-ktx-batch.ts` 写冲突；T7 切源窗内暂停同宿主跑测 | 代码 review PASS |
| **T8 集成候选与 S4 复写** | `S4-B3`／E＋A | `TB-171-G（仅 S4 候选封存，不含 S5 全量套件）` | 冻结 S4 集成候选（scoped Day-0／金样本指针），同步主列车四条 `0161／0171／0172／0173` 的 Spec／Plan／backlog／plans README／`e2e-ledger.md`（同步 `0172` 现行 UAT 态、`0161` `v0.5` 等过期项）至 S4 | 主列车四条同码 S4；全量文档与代码门禁通过；0 UAT PASS 越权主张 | 文档 review PASS |

## 多 Agent 分工与共享文件写锁

| 槽 | 负责 Task | 边界约束 |
|---|---|---|
| A 主轴 | T2（`S4-B0`）／T6（`S4-B1`）／T7（`S4-B2`）／T8 辅助 | 171 共享写文件第一 Owner；先合入接口再放行下游消费 |
| B 消费侧 | T3（`S4-B1`） | 不碰 171 未交付接口；等 T6 定稿后串行合入 `roles.ts`／`tokens.ts`／`agents.ts` |
| C 宽角色 | T4（`S4-B1`） | 宽 Role 确认落盘单一 Owner；读面服务端文件可与 T3 并行；`acl.ts` 在 T2 后、`roles.ts`／`RoleDetail.tsx`（若触及）在 T3 后串行 |
| D 去重 | T5a（`S4-B0`）／T5b（`S4-B2`） | `T5a` 独占 `TableWhitelist.tsx`（不与未授权 `0120` 并行）；`T5b` 在 T3 后独占 `ops-ktx-batch.ts`，且在 T7 切源窗内暂停同宿主跑测 |
| E 台账 | T1（`S4-B0`）／T8（`S4-B3`） | 只改台账、Spec/Plan 阶段头与索引，不改业务运行代码 |

**共享文件单一 Owner 合入顺序**：`access-store`／WAL schema（T6 独占）· `acl.ts`（T2 → T4）· `roles.ts`（T6 → T3 → T4）· `tokens.ts`／`agents.ts`（T6 → T3）· `RoleDetail.tsx`（T3 → T4）· `ops-ktx-batch.ts`（T3 → T5b）· `TableWhitelist.tsx`（T5a 独占，禁与 `0120` 并行）。

## 四批次排期与出口 Gate

| 批次 | 可并行 Task（槽位） | 核心范围（只列未闭残项） | 批次出口 Gate |
|---|---|---|---|
| **`S4-B0`** | T1（E 台账）∥ T2（A 主轴）∥ T5a（D 去重） | T1：0153／0156／0158／0160（UAT PASS）＋0162（NOT RUN）升 S4、修 README、补齐 `e2e-ledger.md` 存量 `0175–0179` 5 行；T2：171-0／A（交接界定）／B(N-01)／C(N-02) 收口；T5a：173 T00 夹具准备＋T01（基于已 DONE 的 FENCE／B2）＋T02–T06 | 各自静态 CR2 PASS；`acl.ts`／171 接口冻结；`typecheck`／`lint:design-system`／`lint:e2e-ledger` 绿；`git commit` |
| **`S4-B1`** | T6（A 主轴）→ T3（B 消费）∥ T4（C 宽角色读面） | T6：171-E WAL 残项收口；T3：161-A／B／C＋161-D 夹具消费 171 接口（`roles.ts`／`tokens.ts` 串行合入）；T4：172 W1 确认落盘（承接 T01B 单一 Owner）＋W3 读面索引化与金样本准备（`RoleDetail.tsx` 若触及须在 T3 后串行） | 共享写接口与读面静态 CR2 PASS；`typecheck`／`lint:design-system` 绿；`git commit` |
| **`S4-B2`** | T7（A 主轴）∥ T5b（D 去重，**切源窗分时互斥**） | T7：171-F 切源代码／脚本与回退门禁准备（不改 `0143` 代码）；T5b：173-T07 Ops 批量（消费 T3 正式身份，无 `ops-ktx-batch.ts` 冲突） | T7／T5b 静态 CR2 PASS；`typecheck` 绿；`git commit`；切源 SC-04 实跑后置 |
| **`S4-B3`** | T8（E 台账＋A 辅助） | 金样本／候选代码指针封存；0161／0171／0172／0173 四条 Spec／Plan／backlog／plans README／`e2e-ledger.md` 同步 S4；全量文档与代码门禁复核 | 4 条同码 S4；全量静态门禁绿；0 UAT PASS 越权主张；`git commit`；实跑证据清单后置 |

### 复核结论（2026-12-05，v0.4）

1. **可执行**：四批次（`S4-B0..B3`）与 Taskboard 依赖方向一致，把 T6 作为共享写接口收口点，消除 T3／T6 顺序倒置与 T5 巨型阻塞，并已闭合 P0–P2 审阅缺口（工作区收口、存量 `e2e-ledger` 5 行、编号纪律、写锁补全、浏览器＋计时口径、T00 与 T7 分时边界）。
2. **0162 的 S4 口径**：仅表示「实现已落地，待验收」；`UAT NOT RUN` 不是 S4 阻塞，也不得写成 UAT PASS。
3. **并行前提**：`T5a` 内 `173-T04` 独占 `TableWhitelist.tsx`（与 T2 无文件交集，不得与未授权的 `0120` 并行）；`S4-B1` 内 T3 与 T4 仅服务端读面并行，`roles.ts` 与 `RoleDetail.tsx` 严格串行。
4. **测量窗**：当前阶段不做正式实跑测量；后续进入切源／Day-0／浏览器取证窗时再暂停同宿主开发噪声；`173` 正式 T00 配对基线待 171／172 冻结后再冻结，不在 `S4-B0` 动态基座上冒充正式基线。

## 完成定义

- 每个 Task（T1、T2、T5a、T6、T3、T4、T7、T5b、T8）均有可打开的静态 CR1／CR2 记录与验证证据路径，并同步回写《作战进度板》。
- 快车道五条（`0153／0156／0158／0160／0162`）与主列车四条（`0161／0171／0172／0173`）的 Spec、Plan、backlog、plans README、`e2e-ledger.md` 同步 S4。
- 不把 scoped Day-0、单测绿、分项绿或邻套绿写成 UAT PASS；`0162` 保持 `UAT NOT RUN`。

## 验收

- `S4-B0..B3` 逐批通过出口 Gate 与独立 CR2，且每批已完成 `git commit`（`S4-B0` 开工前已先收口工作区既有 16 项文档改动）。
- 代码级静态门禁通过：`npm --prefix webui run typecheck`、适用前端改动的 `npm --prefix webui run lint:design-system`、各 Task 对应定向 Vitest。
- 文档级门禁通过：`npm run lint:status-vocab`、`npm run lint:inventory-stage`、`npm run lint:status-funnel`、`npm run lint:release-ledger`、`npm run lint:e2e-ledger`（随 T1 补齐 `0175–0179` 存量 5 行后转绿）；`npm run lint:spec-docs` 对比基线 **0 新增失败项**。
- UAT PASS／功能合同收口（S5）／可上线一律不在本 Plan 出口。

## 风险

- **共享写冲突**：严格按共享文件单一 Owner 顺序串行合入，禁止同文件并发改写。
- **范围漂移**：每个 Task 只做表列未闭残项，发现新缺口先记 GAP，不顺手扩范围或顺手改排除清单内的 REQ（如 `0143`、`0170`、`0175–0179` 运行代码）。
- **验证污染**：正式测量或切源复验窗口暂停同宿主开发噪声；不在 `S4-B0` 未冻结的 171／172 基座上冻结正式 T00 配对基线。
- **双轨漂移**：执行期活状态只更新《作战进度板》，本文件仅在批次合同变更时升版。
