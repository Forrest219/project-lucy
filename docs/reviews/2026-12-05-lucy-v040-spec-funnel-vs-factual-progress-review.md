# `lucy-v0.40` 分支 Spec 漏斗进度与事实进度一致性审阅报告

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-05 |
| 审阅人 | Gemini |
| 分支 / HEAD | `lucy-v0.40` / `8214d4b9`（工作区含 9 个未提交文档改动，见 §1） |
| 审阅范围 | 常青需求池 [`docs/backlog/README.md`](../backlog/README.md)、各活跃 Spec/Plan 头部、[`docs/qa/uat/INDEX.md`](../qa/uat/INDEX.md)、[`docs/governance/e2e-ledger.md`](../governance/e2e-ledger.md)、[`docs/releases/v0.40.0-scope.md`](../releases/v0.40.0-scope.md)、[`lucy-20261204-lucy-0-40-roadmap-progress-checklist-plan.md`](../plans/lucy-20261204-lucy-0-40-roadmap-progress-checklist-plan.md)、[`lucy-20261203-s2-s3-s4-dependency-progress-plan.md`](../plans/lucy-20261203-s2-s3-s4-dependency-progress-plan.md) 及对应 Git 提交记录 |
| 审阅类型 | 台账与工程事实一致性核查（只读审阅，未改写任何 Spec／台账／运行代码） |
| 总结论 | **存在明显不一致**（静态漏斗镜像门禁通过，`lint:e2e-ledger` 失败 5 项；看板／台账滞后于代码与 UAT 事实、漏斗阶段滞后于实际交付、存量 S5 与测试台倒挂四类问题并存） |
| 授权边界 | 本报告仅记录核查事实与修正建议，**不构成** Spec 阶段升格、开发授权、UAT PASS 或可上线结论 |

## 1. 基线快照与自动化门禁结果

### 1.1 常青需求池阶段分布（活跃表）

依据 [`docs/backlog/README.md`](../backlog/README.md) 活跃表快照（按 [`DEVELOPMENT.md`](../governance/DEVELOPMENT.md) 纪律，`S5` 桶与 `X_REL` 桶分列统计，不相加）：

| 阶段码 | 数量 | 说明 |
|---|---:|---|
| `S1` | 54 | 登记／草稿 |
| `S2` | 3 | 终稿已确权（`REQ-0165`、`REQ-0121`、`REQ-0120`） |
| `S3` | 12 | 实施中（含 0.40 核心波次 1 四条、`REQ-0162` 及四条性能专项） |
| `S4` | 20 | 实现已落地／待验收（含 `REQ-0186`、`REQ-0187`、`REQ-0170`、`REQ-0159`、`REQ-0188`、`REQ-0189` 等） |
| `S5` | 75 | 功能合同已收口（独立桶） |
| `X_REL` | 3 | 发布取证已收口（独立桶） |

### 1.2 自动化门禁执行结果

| 门禁命令 | 结果 | 详情 |
|---|---|---|
| `node scripts/lint-spec-docs.mjs --rule=status-funnel` | **PASS** | 扫描 758 文件（含 1034 条历史基线豁免），未报新增漏斗词法违规 |
| `node scripts/lint-spec-docs.mjs --rule=inventory-stage` | **PASS** | Spec 头部「阶段」格与常青池「漏斗阶段」同码镜像一致 |
| `node scripts/uat/check-e2e-ledger.mjs` | **FAIL** | 勾连行 123，**违规 5 项**：`REQ-0175`–`REQ-0179` 缺失与 `docs/qa/uat/INDEX.md` 对应的勾连表主行 |

### 1.3 工作区未提交文档改动（审阅基线）

审阅时工作区存在 9 个未提交的已修改文件：`docs/governance/e2e-ledger.md`、`docs/plans/lucy-20261202-control-data-plane-decoupling-plan.md`、`docs/plans/lucy-20261203-s2-s3-s4-dependency-progress-plan.md`、`docs/plans/lucy-20261204-lucy-0-40-roadmap-progress-checklist-plan.md`、`docs/qa/uat/INDEX.md`、`docs/releases/v0.40.0-scope.md`、`docs/specs/lucy-20261202-control-data-plane-decoupling-spec.md`、`docs/specs/lucy-20261202-lucy-config-control-plane-role-spec.md`、`docs/specs/lucy-20261204-target-10k-scale-baseline-spec.md`。上述本地刷新已纳入本次核查范围。

## 2. 不一致清单（按严重度分类）

### 2.1 P0／高优先级：看板、三台账与路线图滞后于代码／UAT 事实

此类问题属于**确定性的文档冲突或门禁失败**，可直接依据现有代码提交与跑次证据修正。

| 编号 | 对象 | 事实进度（代码／UAT 证据） | 不一致表现 | 建议处置 |
|---|---|---|---|---|
| **D-01** | `REQ-0175`–`REQ-0179`（配置助手／Identity） | 已在 [`docs/qa/uat/INDEX.md`](../qa/uat/INDEX.md) 登记 5 套 UAT（`UAT-SUITE-OPS-CA-WIKI` / `SEMANTIC-PUBLISH` / `ACCESS` / `CREDENTIALS` / `UAT-SUITE-MCP-INIT-IDENTITY`，均为 `NOT RUN`） | [`docs/governance/e2e-ledger.md`](../governance/e2e-ledger.md) 缺少对应主行，导致 `lint:e2e-ledger` 报 **5 项 FAIL** | 在 `e2e-ledger.md` 补齐 5 条勾连主行（保持 `S1`／`NOT RUN` 事实态），使门禁转绿 |
| **D-02** | `REQ-0170`（企业三档角色模型） | 提交 `2d958c32`（47 files changed）已落地 W-A–W-C；Spec／Plan／常青池／`e2e-ledger`／`INDEX.md` 均已推进至 **`S4｜实现已落地，待验收`**（UAT `NOT RUN`） | [`lucy-20261203-s2-s3-s4-dependency-progress-plan.md`](../plans/lucy-20261203-s2-s3-s4-dependency-progress-plan.md) 中 `TB-S-170` 仍标 **`TODO`**，§1 `G-SUITE-AOC` 与 §5.6 仍写“等 R2/R3 结束后开／须等 R4 开工” | 同步作战板 `TB-S-170` 为已落地待验收状态，区分“代码已落（S4）”与“R4 UAT 待执行（`G-SUITE-AOC`）” |
| **D-03** | `REQ-0186`（Target-10k 规模档夹具，0.40 波次 2） | Spec／池表为 **`S4`**；2026-12-05 B1 隔离栈 UAT（[`2026-12-05-cursor-b1-t10k.md`](../qa/uat/suites/target-10k-scale-baseline/runs/2026-12-05-cursor-b1-t10k.md)）已 **PASS**，其中 `T10K-03` 实测 `ensure --profile target-10k` 退出 `0`（发现 10,001／启用 8,015／宽 Role 5,000，2C/4Gi） | [`lucy-20261204-lucy-0-40-roadmap-progress-checklist-plan.md`](../plans/lucy-20261204-lucy-0-40-roadmap-progress-checklist-plan.md) 中 `W2-1` 已勾 `[x]`，但紧邻的 **`W2-2`（B 水位数字可测）仍写 `现仅 target-3m｜[ ]｜红：无 B 档 ensure 退出 0`**（本地未提交 diff 只更新了 `W3-2`，遗漏了 `W2-2`） | 同步刷新 `W2-2` 现值与勾选，注明 B1 已通过 `ensure` 退出 `0`（同时保留灌数后 health flaky 等 Findings 风险提示） |
| **D-04** | `REQ-0172`（宽角色去笛卡尔，0.40 波次 1） | [`docs/qa/uat/INDEX.md`](../qa/uat/INDEX.md) 已归档 2 次跑次，现行判定 **`FAIL`**（WRC-01 复现控制面替换） | [`docs/governance/e2e-ledger.md`](../governance/e2e-ledger.md) `REQ-0172` 备注栏仍写 **`UAT NOT RUN`** | 将 `e2e-ledger.md` 备注栏同步为 `INDEX.md` 现行 `FAIL` 事实（或改为“见测试台 INDEX”） |
| **D-05** | `REQ-0161`（`lucy_config` 正式 Role，0.40 波次 1） | Spec 头部为 **`v0.5`**，且 `G-DOC-B1` 已由 TB-D2–D4 复审闭合 | ① 常青池与 `e2e-ledger.md` 仍标 **`v0.4`**；② Spec 头部「终审记录」格仍残余 `G-DOC-B1 待 D4 复审`，与同表「状态」格（`G-DOC-B1 已由 TB-D2–D4 复审闭合`）自相矛盾 | 统一常青池与 `e2e-ledger.md` 为 `v0.5`，清理 Spec 头部「终审记录」格过期描述 |

### 2.2 P1／中优先级：漏斗阶段滞后于实际交付（已落地或 UAT PASS，仍停 `S3`）

按 [`DEVELOPMENT.md`](../governance/DEVELOPMENT.md) 定义，`S4` 表示「实现已落地 / 待验收（代码已合入工作树或已提交）」。本分支有以下条目在工程事实层面已超过 `S3｜实现中`，但漏斗阶段未同步推进：

| 编号 | 对象 | 漏斗现值 | 事实进度 | 差异分析与建议 |
|---|---|---|---|---|
| **D-06** | `REQ-0153`、`REQ-0156`、`REQ-0158`、`REQ-0160`（4 条性能专项） | 全部为 **`S3`** | 代码均已落地提交（`de672a27`、`2bff0690`/`46c169a1`、`eb161bcf`/`e594af7d`、`d45232a1`/`367827b8`），且 `INDEX.md` 均已在规模档真实前台 Chrome 跑出 **PASS**；常青池备注对 `0160`／`0156` 明确写有「实现已落地」，`0158` 记 UAT PASS、`0153` 以链接挂接（事实同向） | 对照同批的 `REQ-0154`、`REQ-0159` 已升 `S4`，此 4 条停在 `S3` 明显滞后于事实。建议委托人确认后统一推进至 `S4`（或在 B 档复验前明确是否保留于 `S4`／不升 `S5`） |
| **D-07** | `REQ-0162`（大批量选表导入，0.40 波次 2） | **`S3｜实现中`** | 已有代码提交（`5db76ed2`、`3b0931e8`），`UAT-SUITE-BULK-TABLE-ONBOARD` 为 `NOT RUN` | 若 2k–5k 现行合同范围内代码已完工，漏斗应为 `S4`；若仍有未完任务则维持 `S3` 并在 Spec 注明缺口 |
| **D-08** | `REQ-0171`／`0161`／`0172`／`0173`（0.40 波次 1 核心） | 全部为 **`S3`** | 作战板已将 R2 标为 `DONE`（三核心门禁 `G-171-FENCE`/`G-171-WRITE`/`G-172-B2` 已勾）并进入 R3-W2（scoped Day-0 PASS）；但 `INDEX.md` 四套仍 `FAIL`/`BLOCKED`，切源后 SC-04 未闭 | 作战板 §5.2 原规划在 R2 末逐条升 `S4`，实际 4 条仍留 `S3`。鉴于核心套件未绿，暂留 `S3` 属保守合理，但建议在作战板明确说明“推迟至 R3 切源后升 `S4`”以消除计划与阶段错位 |

### 2.3 P2／存量治理债：开发台 `S5` 与测试台 `BLOCKED`／`FAIL` 倒挂

以下存量条目在开发台已标 `S5`（功能合同已收口），但在 [`docs/qa/uat/INDEX.md`](../qa/uat/INDEX.md) 现行判定为 `BLOCKED` 或 `FAIL`：

- **`S5` 但 `INDEX.md` 为 `BLOCKED`（7 条，均属取证口径收紧后的补证缺口）**：`REQ-0148`、`REQ-0123`、`REQ-0129`、`REQ-0130`、`REQ-030-110`（P1-89）、`REQ-030-102`（P1-81）、`REQ-030-101`（P1-80）。原因均为测试台后续收紧「真实前台浏览器与 API 分列计时／零请求证据」后对历史跑次加注取证缺口，开发台仍沿用既有 `S5` 收口记录。其中 `REQ-030-110` 仅 **SWH 写诚实子集**为 BLOCKED（补证范围限 SWH-06 API 耗时），其 QDE／QDS 两套现行判定为 PASS。
- **`S5` 但 `INDEX.md` 为 `FAIL`（2 条）**：
  - `REQ-030-089`（P1-68，`UAT-SUITE-OPS-STEP` 前台补跑 `FAIL`）。
  - `REQ-030-091`（P1-70，`UAT-SUITE-CORE-AVAILABILITY` STD 正式档 `FAIL`，仅 F70 局部收口）。

建议按发版门禁策略决定：是统一补齐取证／缺陷修复，还是在常青池与 `v0.40.0-scope` 中显式标注“存量历史 `S5`、不计入 0.40 核心分母”。

## 3. 一致性良好的部分

- **新近 S4 条目纪律良好**：`REQ-0186`、`REQ-0187`、`REQ-0188`、`REQ-0189`、`REQ-0183`、`REQ-0159`、`REQ-0170` 在 Spec 头部、Plan、常青池、`e2e-ledger` 与 `INDEX.md` 的 `S4` 阶段定位一致，且均未将单测通过或局部 UAT PASS 越权写为 `S5` 或可上线。
- **0.40 全局总判诚实**：[`v0.40.0-scope.md`](../releases/v0.40.0-scope.md) 与 [`lucy-20261204-lucy-0-40-roadmap-progress-checklist-plan.md`](../plans/lucy-20261204-lucy-0-40-roadmap-progress-checklist-plan.md) 对「0.40 核心完成 = 否」「波次 1 = 红」「`v0.40.0.json` 仍为 `PENDING`」的总判与事实完全一致。

## 4. 下一步建议

1. **优先清理确定性台账冲突（D-01～D-05）**：补齐 `e2e-ledger.md` 的 `REQ-0175–0179` 使 `lint:e2e-ledger` 转绿；同步 `REQ-0170` 作战板、`W2-2`、`REQ-0172` 备注与 `REQ-0161` 版本号。
2. **确认 S3→S4 推进口径（D-06～D-08）**：确认 `REQ-0153`/`0156`/`0158`/`0160` 及 `REQ-0162` 是否统一升 `S4`，并在作战板明确波次 1 四条的 `S4` 升格节点。
3. **随本批工作区未提交文档改动一并收口提交**：避免工作区 9 个未提交台账文件与后续提交继续漂移。
