# REQ-0188／0189／0170 并行功能合同收口（S5）Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0188／0189／0170 并行功能合同收口（S5） |
| 文档类型 / 版本 | 编排 Plan／**v0.1** |
| 撰写日期 | 2026-12-05 |
| 撰写人 | Cursor Auto |
| 委托人 | 待确认开工 |
| 状态 | **已确认开工（2026-12-05）**。C1／C2＝S5 已收口；Lane U：0170 R0／W-A／W-C PASS；W-B：**AOC-06 已用同候选 LCR 依赖子集解锁（PASS WITH GAP）**；**12／18 仍 BLOCKED**；17 NOT RUN → 整套仍 NOT PASS／S4。≠ 三连收口完成；≠ 可上线 |
| 授权边界 | 委托人 2026-12-05 批准推进本 Plan（含 §1 Finding 默认处置与 C1／C2 收口）。**默认不改产品运行代码**。Lane U 允许隔离 Docker UAT、跑次落盘与 INDEX 更新。发现须改运行代码的缺陷 → 停轨报障，修复另获开发授权。 |
| 验收 | 三条各自：SC 关闭条件满足＋`docs/reviews/YYYY-MM-DD-req0xxx-s5-closure-record.md`＋开发台 **S5** 镜像齐全；任一条未齐不得宣称「三连收口」。UAT PASS ≠ 自动 S5。 |
| 基于材料 | [DEVELOPMENT 功能闭口](../governance/DEVELOPMENT.md)；[S4 分批 UAT](lucy-20261205-s4-shared-image-batched-uat-plan.md)；0188／0189／0170 Spec／Plan；UAT 跑次 [HN](../qa/uat/suites/help-center-ai-native-docs/runs/2026-12-05-cursor-hn.md)／[RPDS](../qa/uat/suites/row-policy-display-scope/runs/2026-12-05-cursor-rpds-hive.md)／[AOC-WA](../qa/uat/suites/enterprise-admin-ops-consumer-roles/runs/2026-12-05-cursor-aoc-wa-start.md)；收口先例 [REQ-0150](../reviews/2026-12-02-req0150-s5-closure-record.md) |
| 输出位置 | `docs/plans/lucy-20261205-req0188-0189-0170-parallel-s5-closure-plan.md` |

## 目标

在**互不抢同一 Docker 写窗**的前提下，把原序列三条从 **S4** 并行推进到各自的**功能合同收口（S5）**：0188／0189 走台账收口轨；0170 走隔离 UAT 轨；三轨独立出口。

## 开工前置

1. 委托人已确认本 Plan 开工（含 Finding 默认处置）。
2. 0188／0189 测试台已有可引用跑次；0170 隔离 lean 栈可起。
3. 默认不改产品运行代码；修码须另获开发授权。

## 验收

三条各自：SC 关闭条件满足＋`docs/reviews/YYYY-MM-DD-req0xxx-s5-closure-record.md`＋开发台 **S5** 镜像齐全；任一条未齐不得宣称「三连收口」。UAT PASS ≠ 自动 S5。

## 完成定义

三轨各自达到本 Plan 成功判据（§8）；无「批量 S5」合成收口单；INDEX／池表／Spec 阶段码同码镜像。

## 风险

1. Lane U 与共享 demo 写窗冲突 → 强制隔离 compose，发现冲突停轨。
2. Finding 静默吞掉 → 收口记录必须明示接受或外挂。
3. 修码分支拖死并行 → C2 改码时让路给 U。

## Architecture

三条轨并行，**禁止**合成一张「批量 S5」收口单：

| 轨 | REQ | 性质 | 宿主资源 | 与他轨关系 |
|---|---|---|---|---|
| **C1** | **0189** | 文档收口（UAT 已 PASS） | 无 Docker 窗；只读写仓库台账 | 与 C2／U **完全并行** |
| **C2** | **0188** | 文档收口（PASS WITH FINDINGS） | 默认同 C1；若改码则降级为独占修复窗 | 默认与 C1／U 并行；**修码分支**与 U 的共享 demo 冲突时让路给 U |
| **U** | **0170** | 隔离 lean UAT → 再收口 | **专用隔离 compose 项目**（勿写共享 `55176` demo） | 与 C1／C2 并行；内部 W-A→W-B→W-C **串行** |

```text
时间 →
C1 ████ 收口记录 → 台账 S5 ████
C2 ████ F1 处置写入收口 → 台账 S5 ████   （默认不修码）
U  ████ R0 隔离栈 ████ W-A ████ W-B ████ W-C ████ 收口 S5 ████
```

## Tech Stack

收口记录 Markdown、`docs/qa/uat/INDEX.md`、Spec／Plan／backlog 阶段镜像、`lint:inventory-stage`／`lint:spec-docs`（改阶段后）、隔离 Docker lean、真实前台 Chrome、纯 MCP。

## Global Constraints

1. **S5＝功能合同收口**：SC 关闭＋收口记录；≠ UAT PASS；≠ 可上线；≠ X_REL。
2. **主路径可用性优先**；0170 夹具不得把共享 demo 主路径打成无逃生。
3. Finding 要么修、要么收口记录明示接受并外挂缺口／下期 REQ；禁止静默升 S5。
4. 0170 写路径／迁移臂**必须**隔离栈；共享 demo 上的 AOC-01 证据可引用，但不得单独结案。
5. AOC-06／18 须挂同候选 LCR 独立结果指针；缺则记依赖阻塞，不得推导 LCR PASS。
6. 登录凭据只读桌面文件路径；回复不复述密码。
7. 默认不清卷、不 `--fresh`。

---

## 1. Finding 默认处置（开工可改）

| REQ | Finding | **本 Plan 默认** | 备选（委托人改口令） |
|---|---|---|---|
| **0189** | F1：角色 ACL 仍依赖 ktx `driver: hive`，非纯 `hive-connections.yaml` | **接受并外挂**：收口记录写「不在本条出口」；若要「仅配置面挂宽角色」另开缺口／REQ | 阻塞收口直至修通配置面→ACL |
| **0188** | F1：未知 `.md` 页 404 为 text/plain，非 JSON `ERR_HELP_PAGE_NOT_FOUND` | **接受缺口**：JSON 未知页已满足 SC-02；收口记录登记 F1；manifest `helper-only`／`not-run` 保持 helper，**不**强制本轮点齐 | 先修 `.md` 404 同构 JSON → 再收口（C2 改码分支） |

---

## 2. Lane C1 — REQ-0189 收口（可立即并行）

**前置**：测试台 `UAT-SUITE-ROW-POLICY-DISPLAY-SCOPE`＝**PASS**（[2026-12-05-cursor-rpds-hive](../qa/uat/suites/row-policy-display-scope/runs/2026-12-05-cursor-rpds-hive.md)）。

### Task C1-1: 写收口记录

- Create: `docs/reviews/2026-12-05-req0189-s5-closure-record.md`
- 模板对齐 [REQ-0150](../reviews/2026-12-02-req0150-s5-closure-record.md)
- 必含：SC-01–SC-06 ↔ RPDS-R0／01–06 对照表；F1 外挂声明；「≠ 可上线」
- 判定句：在上述合同下 → **功能合同收口（S5）**

### Task C1-2: 台账升 S5（同批）

- Modify（阶段码同码镜像）:
  - `docs/specs/lucy-20261204-row-policy-display-scope-spec.md` 状态行 → `S5｜功能合同已收口`＋收口记录链接
  - `docs/plans/lucy-20261204-row-policy-display-scope-plan.md`
  - `docs/backlog/README.md`／`entries/REQ-0189-row-policy-display-scope.md`
  - `docs/README.md`／`docs/plans/README.md`
  - `docs/qa/uat/INDEX.md` 行注明开发台 S5（测试台保持 PASS）
  - `docs/governance/e2e-ledger.md`（若有本条行）
- Verify: `npm run lint:inventory-stage`；相关 `lint:spec-docs` 无 stale-status

### Task C1-3: 委托人收口确认门

- C1-1／C1-2 可先拟稿；**升码生效**以委托人明示收口为准（聊天／授权记录一句即可挂进收口记录「基于材料」）。

**C1 出口**：收口记录已存在且 Spec 阶段＝`S5`。

---

## 3. Lane C2 — REQ-0188 收口（默认与 C1 并行）

**前置**：测试台 **PASS WITH FINDINGS**（[2026-12-05-cursor-hn](../qa/uat/suites/help-center-ai-native-docs/runs/2026-12-05-cursor-hn.md)）。

### Task C2-1: F1 写入收口合同

- 默认路径：收口记录「遗留」节登记 F1；声明 JSON 未知页路径关闭 SC-02；`.md` 形态为已知差异、不阻塞本条。
- 修码路径（仅委托人改口令）：另开开发授权 → 修 help 未知 `.md` → 独立 Docker 复测 HN-05 → 再进 C2-2。**此分支与 Lane U 争共享资源时，U 优先。**

### Task C2-2: 写收口记录

- Create: `docs/reviews/2026-12-05-req0188-s5-closure-record.md`
- SC ↔ HN-01–05 对照；独立栈身份（`lucy-help-req0188`／镜像 digest）；F1 处置；≠ 可上线

### Task C2-3: 台账升 S5

- 同 C1-2 镜像，对象改为 0188 Spec／Plan／backlog／INDEX／README／e2e
- Verify: `lint:inventory-stage`

### Task C2-4: 委托人收口确认门

- 同 C1-3

**C2 出口**：收口记录＋Spec `S5`。修码分支未完成前 **不得** 升 S5。

---

## 4. Lane U — REQ-0170 UAT→收口（与 C1／C2 并行；内部串行）

**前置**：实现已入树（S4）；现跑次仅 W-A 起步 **NOT PASS**。

### Task U-0: 隔离栈 R0

- 起**隔离** lean 项目（新 compose project／卷；镜像可用当前含 0170 实现的 demo／s4-uat-shared digest，跑次抄 digest＋gitSha）
- 备齐：Admin／Ops 登录、窄 Explorer Token、两全启用表 Agent、配置助手、双连接、存量混合快照、required／open 场景入口
- 关闭条件：AOC-R0 **PASS**；缺项保持 NOT PASS，不进写路径

### Task U-1: W-A（串行）

- 用例：AOC-01、02；AOC-08 仅 18a（可引用共享 demo AOC-01 截图为辅助，**主证据须同候选隔离栈**）
- 跑次：`docs/qa/uat/suites/enterprise-admin-ops-consumer-roles/runs/YYYY-MM-DD-*-aoc-wa.md`
- 出口：W-A 必做 PASS 或如实 FAIL／BLOCKED

### Task U-2: W-B（串行，同候选）

- 用例：AOC-03–06、09–12、16–18（**不含**远期 AOC-14／15）
- AOC-06／18：挂同候选 LCR 指针；LCR-07C 仍缺则本臂记依赖阻塞，**整套不得 PASS**
- 出口：W-B 必做全绿，或 INDEX 保持 NOT PASS／BLOCKED 并写清阻塞

### Task U-3: W-C（串行，同候选） — **已跑（本波 PASS）**

- 用例：AOC-07、13；AOC-08 的 SC-10 → 见 [wc](../qa/uat/suites/enterprise-admin-ops-consumer-roles/runs/2026-12-05-cursor-aoc-wc.md)
- 全量复核后才可主张套件 PASS（当前仍被 W-B 阻塞项挡住）

### Task U-4: INDEX 关闭

- `UAT-SUITE-ENTERPRISE-AOC-ROLES` → **PASS**（或 PASS WITH FINDINGS／BLOCKED——按实）
- 更新 suite `runs/README`、e2e-ledger

### Task U-5: 收口记录＋S5（仅当 U-4＝PASS 类关闭）

- Create: `docs/reviews/YYYY-MM-DD-req0170-s5-closure-record.md`
- SC-01–18／20／21 ↔ AOC 对照；远期 SC／AOC-14／15 明确不在本条出口
- 台账升 S5（同 C1-2 镜像）
- 委托人收口确认门

**U 出口**：测试台关闭条件满足后 Spec `S5`；若 UAT 未齐，本轨停在 S4＋诚实 INDEX。

---

## 5. 并行调度与冲突

| 冲突 | 规则 |
|---|---|
| C1 ∥ C2 改同一 README 段 | 按 REQ 分段提交；或 C1 先合并再 C2 |
| C2 修码 vs U 隔离构建 | **U 优先**占用 Docker builder／磁盘；C2 修码等 U-0 镜像冻结后或错峰 |
| C1／C2 vs 共享 demo | 收口轨**禁止**改共享 demo 运行时配置 |
| 本 Plan vs [分批 UAT B2](lucy-20261205-s4-shared-image-batched-uat-plan.md) 中的 0170 | **以本 Plan Lane U 为 0170 执行主轨**；分批 Plan B2 行改为「见并行收口 Plan」，避免双窗抢跑 |

---

## 6. 明确不做

| 项 | 原因 |
|---|---|
| 三张收口单合成一份 | 阶段码／SC 独立；禁止批量冒充 |
| 0189／0188 本轮重跑全套 UAT | 已有严格跑次；除非修码或合同变更 |
| 0170 在共享 demo 写账户／发权／迁移 | 套件要求隔离 lean |
| AOC-14／15、AOC-19–24、可上线、客户 K8s | 远期／发布取证／另窗 |
| 未授权改 help／ACL／角色运行代码 | 默认文档轨；修码须另授权 |

---

## 7. 开工检查清单（委托人确认后勾）

- [x] 确认 §1 Finding 默认处置（或改口令）— 2026-12-05 批准推进
- [x] 确认三轨并行开工；0170 主轨＝本 Plan Lane U
- [x] 确认 S5 升码须逐条收口记录＋明示收口 — C1／C2 已执行
- [ ] （可选）指定 C1／C2／U 执行 agent 分叉

---

## 8. 成功判据

| 轨 | 成功 |
|---|---|
| C1 | `REQ-0189` Spec 阶段 `S5`＋收口记录存在＋lint 绿 |
| C2 | `REQ-0188` 同上（F1 已处置） |
| U | `REQ-0170` 测试台关闭＋Spec `S5`＋收口记录；或诚实停在 S4／NOT PASS |
| 总编排 | 三轨各自闭环；**不**宣称「原序列一次性 S5」除非三轨均 S5 |

---

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1 | 2026-12-05 | 初稿：C1／C2／U 三轨并行；Finding 默认接受；0170 内串行；待委托人确认开工 |
| v0.2 | 2026-12-05 | 委托人批准推进：C1／C2 收口落地（0188／0189→S5）；Lane U 开工 |
