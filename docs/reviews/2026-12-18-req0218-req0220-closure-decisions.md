# REQ-0220 / REQ-0218 收口推进：Q1–Q6 裁决记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0220 / REQ-0218 收口推进 Q1–Q6 裁决单 |
| 文档类型 / 版本 | 裁决记录 / v1.0（已确认） |
| 撰写日期 | 2026-12-18 |
| 撰写人 | MiniMax Code |
| 委托人 | xingchen |
| 状态 | **已确认**（委托人 2026-12-18 确认 Q1–Q6 全部推荐方案 A）；作为正式裁决记录 |
| 确认记录 | 2026-12-18 委托人回复：「确认 Q1–Q6，同意全部推荐方案，按此推进文档口径修订和后续执行。」 |
| 核查基线 | `main` @ `5e8207f3`（工作树干净；本地比 `origin/main` 领先 1 提交）；`v0.43.0` tag @ `f55b9b68` |
| 范围 | 仅口径裁决；不改运行代码、不改冻结证据、不启动 Docker／UAT |
| 已收到的委托人指示 | 2026-12-18：**本次测试使用 mcode cli**（已纳入 Q4） |

## 速览（已确认）

| 编号 | 议题 | 推荐结论 | 委托确认 |
|---|---|---|---|
| Q1 | REQ-0220 在 0.43 的收口分母 | 方案 A：只把 `ATU-10` 移出本版；0.43 必做＝ATU-R0、01–09、11–13、ATU-D、ATU-E（15 项） | ✅ 确认方案 A（2026-12-18） |
| Q2 | 2026-12-17 subset-real 跑次处置 | 方案 A：标注为「非验收参考记录」，INDEX 改回 `NOT RUN`，不删文件；用真实 manifest 严格重跑 | ✅ 确认方案 A（2026-12-18） |
| Q3 | 测试基建批量授权 | 方案 A：一次性批 REQ-0218＋REQ-0220 两份隔离测试基建清单 | ✅ 确认方案 A（2026-12-18） |
| Q4 | IQC-12 真实宿主与模型冻结 | 方案 A：固定为本机 **mcode cli 0.8.8**；先适配参数与日志解析；Base/候选同宿主同模型 | ✅ 确认方案 A（2026-12-18） |
| Q5 | 候选与改前基线镜像 | 方案 A：统一候选＝`v0.43.0` @ `f55b9b68` 的真实镜像 digest；改前 Base 分别冻结并登记 | ✅ 确认方案 A（2026-12-18） |
| Q6 | 夹具档与规模前置 | 方案 A：REQ-0220 用 **scale 档**（`uat:scale-baseline`=0＋7 天 `inferred_turns ≥ 10,000`），**不抬 target-10k**；REQ-0218 用 lean | ✅ 确认方案 A（2026-12-18） |

---

## Q1：REQ-0220 在 0.43 的收口分母（ATU-v043 哪些 case 是本版必做）

### 冲突口径

- `docs/qa/uat/suites/audit-inquiry-trace-upgrade/suite.md`：必做 16 项＝ATU-R0、ATU-01–13、ATU-D、ATU-E（E1–E20）；判定纪律「任一必做 FAIL／BLOCKED／SKIPPED／NOT RUN，整套不得 PASS／PASS WITH GAP」；附录又写「真实矩阵执行仍需起隔离 compose 栈并达 **target-10k** 规模档」。
- 同文件 ATU-10 判据：规模档断言未过或推断问询不足 10,000 时记 `BLOCKED`；环境行要求本机 Docker 规模档（`uat:scale-baseline` 退出 0 且默认 7 天 `inferred_turns ≥ 10,000`，与 `UAT-SUITE-ADMIN-AUDIT-TURNS-FIRST-PAGE` 同条件）。
- Spec/Plan v1.3.1 头部：阶段 `S4.1`，`ATU-v043` 仍 `NOT RUN`；本条出口写 SC-01–SC-13＋测试台 suite。
- `docs/releases/v0.43.0-scope.md`（2026-12-17「本版范围裁剪（委托人批准）」）：`target-10k` 不跑记 `BLOCKED`；`ATU-v043` 功能子集 5/5 `PASS WITH GAP`；**ATU-10／ATU-D／ATU-E 本版 NOT RUN**，理由写「需 20k 表规模档」。
- `docs/qa/uat/INDEX.md` REQ-0220 行：判 **`PASS WITH GAP`**（「ATU-v043 功能子集 5/5…未跑 ATU-10 规模／ATU-D 契约／ATU-E 元素，待完整 target-10k」）。
- 事实核对：ATU-D 是契约工件／工程交付核对（Dto），ATU-E 是 E1–E20 元素清单的派生汇总（用 Em／Ff／Dl／Tr 等小夹具即可），**只有 ATU-10 依赖规模档计时**；把 ATU-D／ATU-E 与 20k 表绑在一起在判据上不成立。

### 可选方案

| 方案 | 内容 | 代价／风险 |
|---|---|---|
| **A（推荐）** | 只把 **ATU-10** 移出本版 0.43 分母（延至 v0.44 后续或独立任务；不抬 target-10k）。本版必做＝`ATU-R0、ATU-01–09、ATU-11–13、ATU-D、ATU-E`（15 项）；保留 ATU-D／ATU-E 在本版。同步修订 Spec／Plan／suite／scope／INDEX 五处，并更正「ATU-D／E 需 20k 表」的错误理由。 | 最小必要裁剪；保留契约与元素核对；需修订五处文档并与 Q6 的 scale 前置一致 |
| B | 完全按 12-17 裁剪把 ATU-10、ATU-D、ATU-E 一起移出；本版必做＝`ATU-R0、ATU-01–09、ATU-11–13`（13 项）。 | 最快收口，但丢掉 Dto 契约核对与 20 条元素清单核对，缺口大于必要 |
| C | 维持 16 项全集本版全跑（含 ATU-10）；需先澄清规模档用 scale 还是 target-10k，且不抬档。 | 最完整；工期最长，依赖规模档可用性 |
| D（不推荐） | 不改合同口径，维持 INDEX `PASS WITH GAP` 与 NOT RUN 并存。 | 与 suite 判定纪律冲突，复核必打回 |

### 推荐结论：A

只移出 ATU-10。确认后动作：修订 Spec v1.3.1／Plan v1.3.1／suite.md／`v0.43.0-scope.md`／INDEX 行，写明 0.43 必做 15 项与 ATU-10 的后续归属；单文件 `lint-spec-docs` 复核。

---

## Q2：2026-12-17 subset-real 跑次的处置与 INDEX 口径

### 冲突口径

- `docs/qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-17-v043-atu-subset-real/README.md`：判定 `SUBSET_PASS`（strict，partialSelection）；候选镜像 `project-lucy:v0430-rel-93c5a3c8`，提交 `93c5a3c8`（dirty=false）；Chrome 1920×1080 计时 首屏 928 ms／列表 5 ms／抽屉 344 ms。
- 同目录 `result.json`：`candidate.imageDigest = sha256:bbbb…bbbb`（占位）；`expected.json` 的 `seedPlanSha256 = aaaa…`（占位）；各 case `browserTimingMs`／`apiTimingMs` 为 `null`；`evidence-index.json` 指向仓库外 `inbox/atu-subset-run/…`；`runtime-evidence.json` 把 ATU-02/03/07/08/09/10/11/12、ATU-D、E1–E20 全标 `PASS`（与 12-17 裁剪的 NOT RUN 矛盾）。
- 代码时间线：`93c5a3c8` 早于 `scripts/uat/atu-browser-evidence.mjs`、`atu-seed.mjs` 的交付提交（`64510673`、`6c755124`），当时不具备该证据生成入口；且 `atu-suite-runner.mjs` 不驱动断言，只消费外部 `runtime-evidence.json` 的结论。
- `atu-browser-evidence.mjs` 只覆盖 4 个粗步骤（首屏、列表、抽屉、调用流水页签），不等于 ATU-01／04／05／06／13 的完整判据。
- INDEX 行把这份记录当作 `PASS WITH GAP` 依据，而 Spec／Plan 头部仍写 `NOT RUN`。

### 可选方案

| 方案 | 内容 | 代价／风险 |
|---|---|---|
| **A（推荐）** | 把该 run 目录（以及 12-17 Wave 3 checkpoint）标为**非验收参考记录**（README／report 顶部加注：占位摘要、非严格证据、不构成验收证据、不用于收口）；INDEX 行改回 `NOT RUN`／「子集草稿，非 PASS」；保留文件作历史不删。正式收口用真实 resolved manifest（真实 imageDigest、真实 oracle/expected、逐案证据）严格重跑。 | 保留审计痕迹；需同步改 INDEX／scope 措辞 |
| B | 删除该 run 目录（git 历史可恢复），INDEX 改 `NOT RUN`，全部重跑。 | 干净但丢失对照痕迹 |
| C | 当作正式子集证据，仅补全 imageDigest／expected 字段。 | 不推荐：事后回填冻结件破坏证据纪律，也解释不了未跑 case 的 PASS 结论 |

### 推荐结论：A

其中 INDEX 不再把子集写成 `PASS WITH GAP`，统一改 `NOT RUN／待严格重跑`，待新跑次替换。

---

## Q3：测试基建批量授权

### 冲突口径

- Plan 开工前置（REQ-0220 第 6 条／REQ-0218 第 5 条）：测试基建授权与运行代码授权分开申请；未获授权或未就绪的基建夹具 → 依赖用例 `BLOCKED`，整套不得 PASS。
- `docs/qa/uat/suites/inquiry-question-capture/fixtures.md` 状态行仍是「新增脚本与故障点待实现」；`iqc-fixtures.mjs seed` 只写 `seed-metadata.json` 不真写库；`iqc-suite-runner.mjs` 对 IQC-01..12 固定 BLOCKED（无 live driver）；新增故障名（预算状态读取失败、active begin 插入失败）未证明。
- REQ-0220 的 Ff／Gap／Exp／Wm／Em／Tr／Dl／Dto 等夹具多在 suite 中标注「基建」或「待实现」。
- 两需求均不新增导航项：REQ-0220 §7 导航提案不随本批（须另行独立确认）。

### 可选方案

| 方案 | 内容 | 代价／风险 |
|---|---|---|
| **A（推荐）** | 一次性批两份隔离测试基建清单（仅隔离 compose 项目／卷、显式项目名、结束 `down` 保卷、故障默认关闭并有合法查询正控）：**REQ-0218**＝上游请求只读观测 U；审计表／选表旅程时间回填（364／366 天）与清理手动触发 T；参与度／begin 权限／Agent 停用／budget off 的运行态切换；预算状态读取失败与 active begin 插入失败故障点；专项工具测程 runner M；mcode cli 宿主调用日志采集。**REQ-0220**＝Ff 故障点（列表接口失败、列表与抽屉延迟、facets 延迟后成功、facets 单项超时、单步详情失败）；Gap 副本（写入失败、预先漏记键、未结算窗口、补记／对账手动触发、淘汰日志副本、不足一年无淘汰副本、触顶淘汰副本）；Exp 导出夹具（N／N+1、大文件阈值、迟到行钩子、响应延迟）；Wm 水位竞态夹具 A–N 的独立写入口；Em／Tr／Dl／Dto；规模档夹具扩展（按 Q6）。 | 一次申请减少来回；需清单里每项逐条列授权格 |
| B | 分批：先批 REQ-0220 清单，IQC 清单等 live driver 设计确定后再批。 | 更审慎，但 IQC 多一个来回 |
| C | 不批。 | 相关 case 必 BLOCKED，无法收口 |

### 推荐结论：A

（若倾向审慎可选 B；建议至少先批 REQ-0220 清单。）

---

## Q4：IQC-12 真实宿主与模型冻结

### 冲突口径

- `fixtures.md`：「本批首选本机 Codex CLI；文档检查时已观测 codex-cli 0.175.0」；`host` 必填实际二进制版本／摘要、明确 model 字符串、配置摘要与 instructions 摘要；Base／候选相同；不得以 `default/latest` 代替模型身份。
- `scripts/uat/iqc-host-capture.mjs`：`buildHostArgs` 默认拼 Codex 参数（`exec`、`exec resume`、`--json`、`--sandbox read-only`、`--cd`、`--output-last-message`、`--model`），日志解析按 Codex JSONL 事件（单测「parses Codex-style JSONL tool calls」）；支持 manifest `host.invocation` 数组覆盖命令。
- 委托人本轮指示：**本次测试使用 mcode cli**。本机已核实：`/Users/zhangxingchen/.minimax-code/bin/mcode`，`mcode --version` = `0.8.8`。
- IQC-12 判据：3 次尝试内至少一次走参数路径、每题调用次数相对 H 基线差值为 0；宿主未传原文＝FAIL，宿主缺席／不可用＝BLOCKED。

### 可选方案

| 方案 | 内容 | 代价／风险 |
|---|---|---|
| **A（推荐，按你的指示）** | 真实宿主固定为 **mcode cli 0.8.8**（记录二进制路径／摘要、model 字符串、配置与 instructions 摘要）；Base 与候选同宿主同模型。开工前做两项适配：① 用 manifest `host.invocation` 定义 mcode 非交互调用参数；② 让 `iqc-host-capture.mjs` 解析 mcode 的输出／工具调用日志并补单测。同步修订 `fixtures.md` 的「首选 Codex CLI」为「本轮 mcode cli」。 | 需一次只读 smoke 验证 mcode 非交互参数、模型标识与日志格式 |
| B | 维持 Codex CLI。 | 与你本轮指示冲突，不采用 |
| C | 双宿主都跑（mcode＋Codex）。 | 成本翻倍，仅在需跨宿主稳健性时选 |

### 推荐结论：A

若 mcode cli 无法导出可解析的逐工具调用日志，IQC-12 只能记 `BLOCKED`（不得用脚本替身）；开工前先做只读 smoke 核实。

---

## Q5：候选镜像与改前基线镜像

### 冲突口径

- `docs/releases/v0.43.0.json`：`releaseTag v0.43.0` @ `f55b9b68`，`releasedAt 2026-12-18`，`deliveryPackage null`，`productionReady=false`；两需求目标列车均为 v0.43.0。
- 12-17 历史 run 分别用 `1804c98a`、`93c5a3c8`；当前 `main` 已到 `5e8207f3`（比 tag 后 12 个提交；`webui/` 运行代码相对 `f55b9b68` 无差异，差异在 docs、release 脚本与 v0.44 文档）。
- 两套件要求同候选（commit＋镜像 digest），不得用 tag／版本号代替 digest；REQ-0218 Base 需改前镜像（开发起点已含采集／IO 时不能冒充改前，即 pre-`5e1cc4f8`）；REQ-0220 需改前镜像用于 ATU-09 `Leg` 旧行与（若保留）ATU-10 基线；改前／候选只能换镜像，其余数据／配置／宿主保持可比。
- 0.43 台账注明 0.43 是 scoped Git release，无客户 amd64 交付包。

### 可选方案

| 方案 | 内容 | 代价／风险 |
|---|---|---|
| **A（推荐）** | 统一候选＝`v0.43.0` 提交 `f55b9b68`（与已发布 tag／台账对齐），在隔离 compose 项目内构建或确认镜像并记录真实 digest、`gitDirty=false`。REQ-0218 Base＝`5e1cc4f8` 之前的已发布基线或指定 pre-capture SHA；REQ-0220 改前 Base＝同族上一版。两套件各自独立隔离 compose 项目／卷／端口，不碰 `demo` 卷。 | 与发布台账一致；Base 具体 SHA 需开工时冻结并登记 |
| B | 候选＝最新 `main`（`5e8207f3`；运行代码与 `f55b9b68` 相同，仅多文档／发布脚本）。 | 可行，但需在收口记录写明与 tag 的关系 |
| C | 继续复用旧本地镜像 `project-lucy:v0430-rel-93c5a3c8`。 | 旧提交、缺 12-17 后交付的 scripts 与修复，不推荐 |

### 推荐结论：A

本裁决只定原则；Base 的具体 SHA／digest 在开工时按「pre-`5e1cc4f8` 的已发布或可构建提交」确认后登记，不在此臆造。

### 冻结结果（2026-12-18，Q5 执行）

- 候选 `v0.43.0` @ `f55b9b68`：`sha256:2d1eb4bc359d84b215c2e4bdfab822889f80b36458feee2c842df94074461d42`（arm64，`project-lucy:uat-candidate-arm64-0.43.0-20261218-f55b9b68`）。
- REQ-0218 改前 Base：`954e7d14`（`5e1cc4f8` 第一父，VERSION 0.41.0，pre-capture；`v0.41.0` tag 已含采集故不采用）：`sha256:e12be06b5c07b7c13b71a05c250e9136946c6842a2aa3feab68c7149a60c9988`（arm64，`project-lucy:uat-baseline-iqc-arm64-0.41.0-20261218-954e7d14`）。
- REQ-0220 改前 Base：`v0.42.3` @ `cdca3651`（VERSION 0.42.3，同族上一发布版，无 trace-read）：`sha256:41db0cccfa936186c7eb18edcdd378fa23716e0be6c7306eaf23ee458aa135d3`（arm64，`project-lucy:uat-baseline-atu-arm64-0.42.3-20261218-cdca3651`）。
- 三张均 arm64 本机 `--load` 构建、`gitDirty=false`、`/app/BUILD_REVISION` 与 commit 一致、KTX 0.16.0／uv 0.11.21 一致；仓库 Dockerfile 未改，受限网络下的 overlay 与证据见 [Q5 镜像冻结记录](2026-12-18-req0218-req0220-image-freeze.md) 与 `docs/reviews/evidence/2026-12-18-req0218-req0220-image-freeze/`。未启动 compose／UAT、未推 registry；两套件仍 `NOT RUN`。

---

## Q6：夹具档与规模前置

### 冲突口径

- `suite.md` 环境行：REQ-0220 需本机 Docker **规模档**（`uat:scale-baseline` 退出 0 且默认 7 天 `inferred_turns ≥ 10,000`，与 AAT 同条件）；ATU-10 未过规模档或推断问询不足 10,000 记 `BLOCKED`，不得改默认时间范围凑数。
- 同文件附录：「真实矩阵执行仍需起隔离 compose 栈并达 **target-10k** 规模档」。
- `v0.43.0-scope.md` 12-17：**target-10k（20k 表＋100 万审计行）不跑，记 `BLOCKED`**（治理禁止抬档、客户包门禁不含、历史先例）。
- `scale-baseline §0`：**禁止抬档**（合同只要 lean／scale／target-3m 时不得默认 target-10k）；scale 档下限＝500 Agent／200 角色／2000 表／300 Wiki／100 Skill／窗内 20 万·全历史 100 万审计；优先复用已有 named volume，先 `check`，仅资源限额 FAIL 不得重灌。
- `REQ-0218 fixtures.md`：最低充分档 lean，小批量身份／来源，隔离卷独立克隆；性能对比同机同夹具、单变量镜像。

### 可选方案

| 方案 | 内容 | 代价／风险 |
|---|---|---|
| **A（推荐）** | REQ-0220 定在 **scale 档**（不是 target-10k）：独立隔离 compose 项目复用既有 scale named volume 克隆／按 §0 check→仅数据缺口才 ensure；断言 `uat:scale-baseline`=0 且默认 7 天 `inferred_turns ≥ 10,000`；不抬 target-10k；修订 suite 附录「target-10k」措辞。REQ-0218 按 lean＋独立卷。 | 与 12-17 不抬档一致；需确认 scale 卷现有水位与推断问询数达标 |
| B | 坚持 target-10k。 | 与 12-17 裁决及 `scale-baseline` 禁止抬档冲突，不推荐 |
| C | 降到 lean／小夹具。 | 违反 suite 环境与判定纪律，不推荐 |

### 推荐结论：A

若 Q1 选 A／B（ATU-10 移出），仍建议保留 suite 环境行的 scale＋`≥10,000 推断问询` 前置（scale 档可复用）。若你希望进一步降低本版数据门槛，可在 Q1 同步把环境行改写为「scale 档（`uat:scale-baseline`=0）」并注明理由——这属于进一步偏离已确权合同，需你明示。

---

## 确认后的执行安排

1. **文档口径（本 worktree 正在执行）**：按 Q1／Q2／Q4／Q6 修订 Spec／Plan／suite／scope／fixtures／INDEX／e2e-ledger／README 镜像与 12-17 记录标注；单文件 `lint:spec-docs` 与相关门禁复核。
2. **测试基建（Q3）**：按一次性批量授权清单在隔离 compose 项目立项；按 Q4 先做 mcode cli 0.8.8 只读 smoke 与 `iqc-host-capture.mjs` 适配（manifest `host.invocation`＋日志解析）。
3. **镜像与环境（Q5／Q6）**：冻结候选 `v0.43.0` @ `f55b9b68` 真实镜像 digest 与改前 Base（**Q5 已冻结**，见[Q5 镜像冻结记录](2026-12-18-req0218-req0220-image-freeze.md)）；准备独立隔离 compose 项目与 scale 卷 check（REQ-0218 用 lean）待开工。
4. **再进入执行阶段**：REQ-0220 证据整改＋真实 resolved manifest 重跑；REQ-0218 live driver 交付＋全量跑次。

执行分支：`docs/trace-closure-req0218-req0220`（worktree `.worktrees/docs-trace-closure-req0218-req0220`，基于 `main` @ `5e8207f3`）。

---

*本文件为 2026-12-18 已确认的正式裁决记录（`docs/reviews/2026-12-18-req0218-req0220-closure-decisions.md`）；Q1–Q6 均按方案 A 生效，修订与执行按上节推进。*
