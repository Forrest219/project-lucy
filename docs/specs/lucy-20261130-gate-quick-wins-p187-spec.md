# 门禁速赢四项 Spec（P1-87）

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Spec（测试基建／CI／升级脚本功能合同）／**v0.1-draft** |
| 日期 / 目标版本 | 2026-11-30／产品线 `0.35.0`（集成列车分支 `lucy-v0.35`） |
| 功能编号 / 优先级 | **P1-87**／**REQ-030-108**／**P1**（门禁缺口快修；**不入核心分母**） |
| 台账号 | 无。挂常青需求池 `REQ-030-108` |
| 阶段 | **S5.func** |
| 状态 | **S5.func｜v1.0**。**功能合同已收口**（2026-11-30，[收口记录](../reviews/2026-11-30-p187-s5-closure-record.md)）：SC-01–SC-04 关闭；Q1–Q4 已落地（CI schedule、`docs/qa/perf-baselines/formal/`、升级默认 MCP compat、preserve 语义面）；测试台 `not_registered`（脚本／CI 合同，无独立 UAT 套件）；≠ 可上线 |
| 收口范围 | 功能合同（SC-01–SC-04／Q1–Q4）；不含 P1-86 全量镜像门禁；不含 CI 全绿运维债 |
| 授权边界 | 委托人 2026-11-30 执行「S3／S4→S5 多 Agent 计划」明示推进本条实现与收口；Q1–Q4 已同批落地 |
| 决策来源 | [镜像能力测试与门禁现状审阅](../reviews/2026-11-24-image-candidate-gate-review.md) §5.1 Q1–Q4；常青池 `REQ-030-108` |
| 需求来源 | 审阅 §2.2（日常 CI 未覆盖集成分支）、§2.3（正式性能基线在 `inbox/`）、§2.6（升级保护字节校验与 MCP 兼容默认关） |
| 实施主体 | `.github/workflows/lucy-ci.yml` 及同列车 workflow 分支／定时触发与 `0.35` 口径；`webui/scripts/release-perf-baseline.mts`／`scripts/release/seed-release-perf-formal.mjs` 与正式基线目录；`scripts/upgrade/upgrade-lucy-lib.mjs`、`upgrade-lucy.sh`、`mcp-compatibility-hook.sh`；关联契约测试与文档指针。**不改** WebUI／Proxy／KTX 产品运行时代码 |
| 配对计划 | [`docs/plans/lucy-20261130-gate-quick-wins-p187-plan.md`](../plans/lucy-20261130-gate-quick-wins-p187-plan.md) |
| 与既有 Spec 的关系 | 为 **P1-86**／REQ-030-107 镜像候选门禁（Spec 待立；见[审阅](../reviews/2026-11-24-image-candidate-gate-review.md) §5.2）提供前置快修；复用 [P1-13 发版性能基线](lucy-20261113-release-perf-baseline-gate-spec.md)、[P1-53 MCP 升级兼容](lucy-20261118-mcp-upgrade-compatibility-spec.md) 口径，不重写其功能合同 |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.1-draft | 2026-11-30：薄 Spec 初稿；SC-01–SC-04 对齐审阅 Q1–Q4；集成列车口径 `lucy-v0.35`／`0.35.0`。终稿未确权；未获开发授权 |
| v1.0｜S5 | 2026-11-30：计划执行授权后 Q1–Q4 落地；功能合同收口。≠ 可上线 |

## 闭口层级

- 层级：功能合同
- 本条承诺：在分项开发授权与收口前提下，（1）`lucy-v0.35` 推送与每日定时能触发日常 CI 且 workflow 契约与 `0.35` 列车一致；（2）正式发版性能基线锚点受 git 跟踪且 `perf:release-baseline --previous` 默认可解析；（3）本机 demo 平滑升级默认执行 MCP 升级兼容钩子，仅显式关闭时跳过且必有提示；（4）升级保护校验能发现语义级数据回退（含 SQLite 行语义、扩展路径树哈希、升级前 Token 升级后仍可完成 MCP 调用）。
- 本条出口：**SC-01–SC-04**（§5），分别对应 Q1–Q4。
- 不在本条出口：镜像候选 L0／L1／L2 全量门禁（P1-86）；扩展 perf 覆盖面至全导航；客户 K8s 升级台；StarRocks／Doris 矩阵；审计覆盖登记表；把 Q1 跑绿所需的业务缺陷修复一并收口（另条）。
- 上线关系：本条收口不表示可上线；Q1 接通后 CI 仍可能因既有失败项变红，须与「先跑绿」运维目标分开记账。

## 伪代码豁免

- 伪代码豁免：本条为测试基建／CI／升级脚本功能合同，交付物是 workflow 与脚本的编排与默认值，无独立算法步骤，不触发「核心流程（伪代码）」小节。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

- 无。本条不新增 WebUI 产品术语。「语义快照」「正式基线」仅用于脚本、Runbook 与门禁日志。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面或 MCP 工具契约；仅调整 CI 触发、基线存放、升级脚本默认与保护校验。
- 不改变：页面路由、问数主路径默认行为、合法用户升级后的登录与问询能力（Q4 要求 Token **仍可用**，不得误杀）。

## 受影响画像

| 画像 | 变更前 → 变更后 | 判定 | 可核对依据 |
|---|---|---|---|
| P1 问数方 | 升级后 MCP 兼容常因忘记开 env 而漏跑；语义丢数据不易发现 | 升级后 Token 仍可调 MCP；漏跑兼容减少 | SC-03、SC-04 |
| P2 治理方 | wiki／语义层／security 丢改不易被升级校验捕获 | 语义快照纳入保护范围 | SC-04 |
| P3 运维方 | 集成分支 push 无 CI；基线锚点在 `inbox/`；升级保护误判通过 | CI 覆盖 `lucy-v0.35`＋定时；锚点可版本化；默认跑 MCP 兼容 | SC-01–SC-03 |
| P4 管理层 | 门禁缺口难从流程上闭合 | 四项可独立验收、可挂发布台账 | SC-01–SC-04 |

无 `↓`。若 Q3 默认开启显著拉长升级耗时，须在 Plan 中披露耗时与 `LUCY_MCP_COMPAT=0` 逃生（显式跳过），不得无声失败。

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 合法用户升级后能否继续问数／治理？ | Q4 硬性要求升级前签发 Token 升级后仍可 MCP 调用；语义校验失败须阻断升级结论，不得静默丢数据 |
| 2 | 约束是否有逃生？ | Q3：`LUCY_MCP_COMPAT=0` 显式跳过并醒目提示；Q1：不阻断本地 `demo:upgrade` |
| 3 | 验收是否覆盖约束与主路径？ | SC-03 同时测默认开启与显式跳过；SC-04 含负控（删审计行须失败）与 Token 正控 |
| 4 | 是否把 CI 红误当收口？ | Q1 出口含「推送后出现运行＋契约通过」；全绿另账，可在 Plan Task 0 列清单 |

## 1. 背景与已核实事实

| 事实 | 证据 |
|---|---|
| `lucy-ci.yml` push 触发仍含 `lucy-v0.25`，未对齐当前 `0.35` 集成列车 | 审阅 §2.2；workflow 现状 |
| 正式性能基线在 `inbox/perf-baselines/formal/`（gitignore） | 审阅 §2.3；`test-layers-and-release-gates.md` |
| 升级后 MCP 兼容钩子默认关（`LUCY_MCP_COMPAT` 未设则 SKIPPED） | `mcp-compatibility-hook.sh`；审阅 §2.6 |
| `diffPreserveSnapshots` 仅 7 路径字节／文件数，不检 SQLite 删行、`security.sqlite`、wiki／语义层／skills | 审阅 §2.6；`upgrade-lucy.test.mjs` |

## 2. 目标与非目标

### 2.1 目标（Q1–Q4）

| 编号 | 目标摘要 |
|---|---|
| Q1 | `lucy-ci.yml`（及本 Spec **冻结清单**内同列车 workflow）push 分支改为 `lucy-v0.35`（保留 `main` 若仍为默认集成策略）；增加 **每日** `schedule`；注释与契约测试中 `0.30`／`lucy-v0.30` 列车措辞改为 `0.35`／`lucy-v0.35`，除非刻意描述历史 |
| Q2 | 正式性能基线（仅 `report.json` 等小文件）迁入 **git 跟踪目录**；`perf:release-baseline --previous` 默认指向该目录下当前正式锚点（如 `LATEST/report.json`）；`formal-seed`／文档指针同步 |
| Q3 | 平滑升级路径默认 `LUCY_MCP_COMPAT=1`（或等价默认开启钩子）；仅 `LUCY_MCP_COMPAT=0` 跳过；跳过时 **醒目** stderr 提示 |
| Q4 | 升级保护改 **语义快照**：各受管 SQLite 在 WAL checkpoint 后记录 per-table `COUNT(*)` 与 `max(rowid)`；纳入 `.ktx-ui/security.sqlite` 与 `wiki/`、`semantic-layer/`、`skills/` 目录树内容哈希；升级前签发的 Token 在升级后须完成至少一次受控 MCP 调用（如 `tools/list` 或题库子集） |

### 2.2 非目标

- 不实现 P1-86 全量 L1 门禁、不扩展 perf 至全页面矩阵。
- 不修改 WebUI／Proxy 业务逻辑以「换绿」CI（Q1 清单另条）。
- 不把客户 amd64 出包路径默认为本四条（仍对齐 Docker／demo 验证）。
- 不在本条强制 `schedule` 跑在非默认分支上突破 GitHub 平台限制（见 OQ-2）。

## 3. 待裁定（OQ）

| 编号 | 问题 | 建议初值 |
|---|---|---|
| OQ-1 | 正式基线 git 目录 | `docs/qa/perf-baselines/formal/`（小文件 only；大 trace 仍放 `inbox/` 跑次） |
| OQ-2 | 每日 `schedule` 与默认分支 | `cron` 挂在 `lucy-ci.yml`；若 GitHub 仅默认分支执行 schedule，在 Plan 注明须合并到默认分支或接受「仅 main 夜间」 |
| OQ-3 | Q4 MCP Token 烟雾调用范围 | 最小：`initialize` + `tools/list`；可选扩展为题库 CI-subset（不默认） |
| OQ-4 | Q4 SQLite 表清单 | 至少 `audit.sqlite` 与 `security.sqlite` 内业务表全集；空表允许 `count=0` |
| OQ-5 | Q1 workflow 冻结清单 | 至少 `lucy-ci.yml`、`lucy-typecheck.yml`；是否含 `lucy-release.yml` 触发措辞另批 |

## 4. 分项范围边界

| 项 | 允许改动面（授权后） | 禁止 |
|---|---|---|
| Q1 | `.github/workflows/*` 触发分支、`schedule`、注释；`scripts/**/ci-workflow-contract*` 若存在 | 改门禁逻辑掩盖失败；未授权改 workflow |
| Q2 | `webui/scripts/release-perf-baseline.mts`、`scripts/release/seed-release-perf-formal.mjs`、`package.json` 脚本说明、git 跟踪目录、`test-layers-and-release-gates.md` 指针 | 提交大体量原始 trace |
| Q3 | `upgrade-lucy.sh`、`mcp-compatibility-hook.sh`、`upgrade-lucy.test.mjs` | 升级失败时仍默认强行跑长耗时 compat 而不给跳过 |
| Q4 | `upgrade-lucy-lib.mjs` 快照采集与比对、保护路径扩展、升级集成测试 | 放宽 P1-53 题库结论；改 Token 签发语义 |

## 5. 验收标准（SC）

### SC-01｜Q1：集成列车 CI 触发与口径（↔ Q1）

**Given** 委托人已授权 Q1 且改动已合并  
**When** 向 `lucy-v0.35` 推送 commit（或每日 schedule 触发）  
**Then** GitHub Actions 出现对应 `lucy-ci` 工作流运行；`npm run test:ci-workflow-contracts`（或 CI 等价 job）通过；workflow 源文件中 push 分支含 `lucy-v0.35` 且不含过时的 `lucy-v0.30`／`lucy-v0.25` 集成分支表述（`main` 策略按 OQ-5）；存在每日 `schedule` 条目。

### SC-02｜Q2：正式基线可版本化且默认 previous（↔ Q2）

**Given** 正式基线已迁入 git 跟踪目录且至少一份 `report.json` 已提交  
**When** 在干净克隆上执行 `npm run perf:release-baseline -- --tier release-medium` **未**显式传 `--previous`  
**Then** 命令解析到 git 内正式锚点并成功完成相对退化判定；删除或清空本地 `inbox/` 后行为不变；`formal-seed` 写入新目录而非 `inbox/perf-baselines/formal/`。

### SC-03｜Q3：升级默认 MCP 兼容（↔ Q3）

**Given** 标准 demo 平滑升级路径  
**When** 未设置 `LUCY_MCP_COMPAT` 执行升级  
**Then** 兼容钩子 **RUN**（非 SKIPPED）；设置 `LUCY_MCP_COMPAT=0` 时钩子 SKIPPED 且 stderr 含约定醒目文案；`upgrade-lucy.test.mjs`（或同级单测）含默认开启用例。

### SC-04｜Q4：语义快照与 Token 烟雾（↔ Q4）

**Given** 升级前卷已灌 demo／scale 数据并签发测试 Token  
**When** （负控）人为从 `audit.sqlite` 删除一行后执行保护校验或升级守门  
**Then** 校验 **失败**（不得仅字节相等通过）  
**And**（正控）未篡改卷升级后，语义快照一致；升级前 Token 可完成 OQ-3 冻结的最小 MCP 调用。

## 6. 测试台

- 本条 **不** 新立浏览器 UAT 套件。
- 证据：workflow 契约测试、单测、`perf:release-baseline` 本地／CI 跑次、升级脚本集成测试。
- 测试台登记：`not_registered`；若后续挂 `ci-workflow-contracts` 套件，另在 `docs/qa/uat/INDEX.md` 登记。

## 7. 关联

- 需求池：`REQ-030-108`
- 审阅：[2026-11-24-image-candidate-gate-review.md](../reviews/2026-11-24-image-candidate-gate-review.md) §5.1
- 姐妹条目：P1-86／REQ-030-107（镜像候选门禁，依赖 Q4 语义快照思路）
