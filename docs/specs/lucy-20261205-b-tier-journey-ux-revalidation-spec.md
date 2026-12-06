# B 档常用面体验升档复验总册 Spec（MVP）

| 元数据 | 内容 |
|---|---|
| 文档名称 | B 档常用面体验升档复验总册 Spec（MVP） |
| 文档类型 / 版本 | Spec（测试编排／体验闸总册功能合同）／**v0.1** |
| 日期 / 目标版本 | 2026-12-05／`v0.40.0` |
| 功能编号 / 优先级 | **REQ-0187**／**P0**（0.40 核心·波次 3·体验闸） |
| 台账号 | 无。挂常青需求池 `REQ-0187` |
| 阶段 | **S5** |
| 状态 | **S5｜功能合同文书收口**（2026-12-07，[收口记录](../reviews/2026-12-07-req0187-s5-closure-record.md)）。**开发授权已获得**（2026-12-05）。总册 Spec／Plan／UAT 脚手架与 `b-tier-journey-ux-preflight` 已入树；UAT **PASS**（[2026-12-05-cursor-b1b-btj](../qa/uat/suites/b-tier-journey-ux-revalidation/runs/2026-12-05-cursor-b1b-btj.md)）。总册≠消费者 PASS。≠ 可上线；≠ 0.40 核心完成 |
| 授权边界 | **总册 MVP 开发授权已获得**：允许写／改 Spec／Plan／UAT 总册脚手架与 `scripts/uat/*` 编排／preflight 测试基建；仍禁止改产品运行代码；禁止改导航 IA。配对 UAT 登记≠执行 |
| 需求来源 | [REQ-0187](../backlog/entries/REQ-0187-b-tier-journey-ux-revalidation.md)；[0.40 核心方向](../roadmap/lucy-20261204-lucy-0-40-core-direction.md) §4.4／§5.3；前置 [REQ-0186](../backlog/entries/REQ-0186-target-10k-scale-baseline.md) |
| 实施主体 | `docs/qa/uat/suites/b-tier-journey-ux-revalidation/*`、`scripts/uat/b-tier-journey-ux-preflight.mjs`、`package.json` npm 入口；**不**改 WebUI／Proxy／KTX |
| 配对计划 | [`docs/plans/lucy-20261205-b-tier-journey-ux-revalidation-plan.md`](../plans/lucy-20261205-b-tier-journey-ux-revalidation-plan.md) |
| 测试台 | [`UAT-SUITE-B-TIER-JOURNEY-UX-REVALIDATION`](../qa/uat/suites/b-tier-journey-ux-revalidation/suite.md) |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.1 | 2026-12-05：委托人批准总册 MVP 立项＋开发授权；冻结三面映射、B 档夹具门禁、禁 lean／3m 冒充与「总册≠消费者 PASS」边界。 |
| v0.1（S5 文书收口） | 2026-12-07：委托人明示「REQ-0187 文书收口」；SC-01–07 对照 B1b 跑次与落地提交 `fbde2b25` 文件清单核对通过，阶段升 S5，见[收口记录](../reviews/2026-12-07-req0187-s5-closure-record.md)。合同正文未改。 |

## 闭口层级

- 层级：功能合同
- 本条承诺：作为 **0.40 体验闸总册（测试编排）**，冻结方向 §4.4 三面必过旅程与既有套件映射；提供可机器执行的 **B 档夹具门禁**（依赖 REQ-0186 `target-10k` check 退出 0）；明确差集补录规则与判定串行。本条是编排／门禁合同，**不**替代任一消费者套件的浏览器旅程验收。
- 本条出口：SC-01–SC-07（§5）。
- 不在本条出口：全旅程浏览器绿；产品运行时代码修复；导航 IA 变更；消费者套件自身 UAT PASS／功能合同收口；宣称 0.40 核心完成或可上线。
- 上线关系：本条收口不表示可上线；亦不表示体验闸或 0.40 核心完成。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- 本条不新增任何用户可见产品术语、菜单或页面文案。`target-10k`、B 档、总册、preflight、face 均为测试／运维工程标识。

## 交互合同

- **不适用（已登记）**：本条无 WebUI 路由、元素或导航变更；不触发导航 IA 独立确认。消费者套件的前台交互仍以各自 Spec／cases 为准。

## 受影响画像

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向补偿 |
|---|---|---|---|---|---|
| P1 问数方 | — | 在线问数主路径不被本条改动 | ＝ | 零产品代码 | — |
| P2 治理方 | B 档体验闸缺总册；旧 lean／3m PASS 易被外推 | 治理面旅程有明确映射＋B 档门禁，不得 lean／3m 冒充 | ↑ | SC-01／SC-03／SC-04 | 夹具未就绪 → 总册记 BLOCKED／非零，不得 PASS |
| P3 运维方 | 运维观察／发布面升档复验无编排入口 | 三面清单＋preflight 一条命令可核夹具门禁 | ↑ | SC-02／SC-05 | 与 0186 并行共建时仍判定串行 |
| P4 管理层 | — | 不改概览／报表产品面 | ＝ | — | — |

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 最终用户原主任务是否仍可完成？ | 是。本条只加测试编排／门禁；不改产品运行路径 |
| 2 | 拒绝／门禁是否有同部署逃生？ | B 档为显式 `target-10k` 门禁；日常 lean／3m 开发不受阻，但不得用来主张本闸 PASS |
| 3 | 验收是否同时覆盖约束与合法成交？ | 是。SC 要求夹具达标且禁止冒充；消费者合法旅程仍归各套件浏览器臂 |
| 4 | 是否避免宿主缺席写成 BLOCKED 冒充收口？ | 是。总册 PASS 仅覆盖编排／门禁 SC；禁止把总册绿写成消费者 UAT PASS |

## 1. 问题定义

| # | 现状 | 影响 |
|---|---|---|
| G1 | 方向 §4.4 要求治理／运维／发布三面在 **B 档**真实前台浏览器复验，但缺总册编排 | 无法判定体验闸分母是否齐套 |
| G2 | 既有进入／写窗／列表套件多在 lean／`target-3m` 取证 | 外推为 0.40 体验闸通过 → 无效 |
| G3 | 无 REQ-0186 `target-10k` check＝0 时仍可能主张旅程通过 | 违反方向 §5.3／§5.4 判定串行 |

## 2. 功能合同与技术方案（MVP）

### 2.1 三面映射（核心；与方向 §4.4 同码）

总册必须显式列出三面 → 代表旅程 → 既有测试台套件。下表为 **MVP 冻结映射**（代表锚点，非穷尽；差集另开 REQ）：

| 面 | 必过旅程（摘要） | 代表锚点 REQ | 测试台 Suite（映射） |
|---|---|---|---|
| **治理配置** | 启用表范围进入；角色详情／宽角色写读；访问关系图；连接／Agent／角色列表第一页；授权写窗主路径 | REQ-0158／0131／0154／0145／0143 | `UAT-SUITE-ENABLED-TABLES-ENTER-PERF`；`UAT-SUITE-PAGE-DOM-SCALE`（含 PDS-08／0131）；`UAT-SUITE-ACCESS-MAP-ENTER-PERF`；`UAT-SUITE-ADMIN-LIST-FIRST-PAGE`；`UAT-SUITE-AUTHORIZATION-WRITE-LIVENESS` |
| **运维观察** | 使用概况、访问日志问询列表、系统概览待办等「打开就用」 | REQ-0159／0153／0150 | `UAT-SUITE-ADMIN-USAGE-ENTER-PERF`；`UAT-SUITE-ADMIN-AUDIT-TURNS-FIRST-PAGE`；`UAT-SUITE-OVERVIEW-ACTION-LIGHT` |
| **发布／语义配置** | 发布工作台／内容扫描；语义／Wiki／Skill 进入与配置流 | REQ-0156／0160 | `UAT-SUITE-PUBLISH-CONTENT-SCAN-HOTPATH`；`UAT-SUITE-WIKI-SKILL-ENTER-PERF` |

规则：

1. 映射表须在 Spec／UAT `fixtures.md`／preflight 清单 **同码**；缺一面 → SC-01 FAIL。
2. 旧 lean／仅 `target-3m` 的消费者 PASS **不得**回填为本闸通过；B 档复验须在 `target-10k` 夹具上另记账（消费者套件各自跑次）。
3. 拉入 `v0.40.0-scope` 的实际判定条目须同步常青池 `目标版本=v0.40.0`（方向 §4.4 脚注）；本 MVP 只冻结映射，不自动改各锚点目标版本。

### 2.2 B 档夹具门禁（依赖 REQ-0186）

1. 开跑／主张本条体验闸核心相关 SC 前，必须 `check-uat-scale-baseline.mjs --profile target-10k`（或 npm `uat:scale-baseline:check:target-10k`）**退出 0**。
2. 允许与 REQ-0186 **并行共建**文档与脚手架；**判定串行**：0186 check ≠ 0 → 本条核心 PASS 禁止（记 BLOCKED／非零）。
3. 水位数字唯一引用 [`scale-baseline.md` §1.4](../qa/uat/scale-baseline.md)／REQ-0186 Spec；本条不另立第二套数字。

### 2.3 总册编排职责（MVP）

| 做 | 不做 |
|---|---|
| 三面映射登记与机器可读清单 | 代替消费者套件执行真实前台浏览器用例 |
| 调用／包装 0186 check 作 preflight | 改产品运行代码或导航 |
| 对抗：lean／仅 3m 时门禁必须非零 | 把总册绿写成任一消费者 UAT PASS |
| 差集发现 → 先入常青池新 ID | 吞并子条独立 AC |

### 2.4 Preflight 脚本（薄实现；S4 主体）

- 入口：`scripts/uat/b-tier-journey-ux-preflight.mjs`（及 npm `uat:b-tier-journey-ux:preflight`）。
- 行为：打印三面映射摘要 → 调用 `target-10k` check → 成功退出 0；失败／未知 profile／仅 lean·3m 水位 → 非零。
- **禁止**：启动浏览器、改写 INDEX 判定、ensure 造数（ensure 归 0186）。

## 3. 导航 IA 约束

- 不增删改一级／二级菜单或页内 Tab；无 IA 确认需求。

## 4. 非目标

- 全旅程浏览器绿／消费者套件重跑执行。
- 修改 WebUI／Proxy／KTX 产品运行代码。
- 用 lean／§1 scale／仅 `target-3m` 冒充 B 档体验闸。
- 替代 REQ-0186 规模闸收口，或反向用本总册主张 0186 PASS。
- 导航 IA 变更。

## 5. 验收标准（SC）

| ID | 可打假验收条件 | 验证方式 |
|---|---|---|
| SC-01 | 三面（治理配置／运维观察／发布／语义配置）均有 ≥1 条映射到既有 `UAT-SUITE-*`；映射表与 fixtures／preflight 清单同码 | 文档核对＋preflight 打印／单测 |
| SC-02 | Preflight（或等价）在已灌 `target-10k` 的隔离栈上调用 0186 check 退出 **0** 后自身退出 **0** | 隔离栈／UAT |
| SC-03 | 栈仅为 lean／§1／仅 `target-3m`（或 0186 check 非零）时，preflight／总册门禁 **必须**非零；不得 PASS | 对抗臂／UAT |
| SC-04 | 文档与 INDEX／suite 明示：**禁止**用总册跑次主张任一消费者套件 UAT PASS；总册绿 ≠ 体验闸全旅程通过 | 文档＋lint／人工 |
| SC-05 | 无 0186 `check --profile target-10k`＝0 时，不得主张本条「体验闸核心 PASS」；可并行共建但判定串行 | 文档＋UAT 判定句 |
| SC-06 | 测试台套件已登记；`suite-faces` 与 INDEX 路径一致；结果列保持诚实（登记期 **NOT RUN**） | INDEX／suite-faces／e2e-ledger |
| SC-07 | 零产品运行代码／零导航 IA 变更；npm／脚本入口已写明；相关单测（若有）不破坏既有 UAT 脚本 | diff＋入口核对 |

## 6. 评审闭合项

| ID | 裁定 | 备注 |
|---|---|---|
| OQ-1 浏览器绿归属 | **MVP 不跑**消费者浏览器；全旅程绿归各套件 B 档复验跑次，另账 | 本条 SC 不含浏览器预算 |
| OQ-2 与 0186 并行 | **允许**并行写脚手架；**禁止**无 check＝0 打核心 PASS | 方向 §5.4 |
| OQ-3 映射穷尽 | MVP 冻结 §2.1 代表锚点；差集先入池再扩表 | 不吞子 AC |
| OQ-4 终稿确权 | 本 v0.1 随委托人 **计划批准＋开发授权** 立约；若后续 Codex 终审要求升版，另开 Changelog，不回退授权口令 | 授权记录 2026-12-05 |

## 核心流程（伪代码）

```text
preflight_b_tier_journey_ux():
  assert faces_mapped(governance, ops, publish)   # SC-01
  rc = check_uat_scale_baseline(--profile target-10k)
  if rc != 0:
    fail("B fixture gate blocked; no UX-gate core PASS")  # SC-03／SC-05
  print("master gate OK; consumer UAT PASS not implied")  # SC-04
  exit 0
```
