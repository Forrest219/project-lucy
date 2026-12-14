# 503／504 历史故障与高水位可复用压力测试基准 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | 503／504 历史故障与高水位可复用压力测试基准 Plan |
| 文档类型 / 版本 | 实施 Plan／**v1.2** |
| 日期 / 关联需求 | 2026-12-06／**REQ-0202** |
| 配对 Spec | [`lucy-20261206-high-watermark-503-504-stress-suite-spec.md`](../specs/lucy-20261206-high-watermark-503-504-stress-suite-spec.md)（v1.2） |
| 测试台 | [`UAT-SUITE-HIGH-WATERMARK-503-504-STRESS`](../qa/uat/suites/high-watermark-503-504-stress/suite.md) |
| 状态 | S3｜v1.2（2026-12-14 文档复评）。HWS-02 补丁栈通过，07 可写单进程复测通过，未覆盖 split 写入。Tier 1 未全绿，整套 FAIL。 见[测试台](../qa/uat/INDEX.md)。本轮未重建或复跑。 |
| 授权边界 | 仅编排按风险触发的隔离 Docker 压测执行顺序、资源档切换与 `runs/` 留档规范；**不修改任何产品运行代码与导航 IA** |

## 开工前置

1. 候选提交已完成本地编译或 `typecheck`；本机 Docker Desktop 可用，宿主空闲（无并行 `buildx`、无并行规模 `ensure` 或其他计时臂）。
2. 仓库外 `0600` 私有目录已备妥管理员登录口令与压测用独立 Agent 凭据（严禁把明文写入仓库或 `runs/`）。
3. 核对 [fixtures.md](../qa/uat/suites/high-watermark-503-504-stress/fixtures.md) 中 `lucy-retest-split` 与 `lucy-retest-10k` 的端口不与在途栈冲突。

## 目标

以下步骤用于完整基准。日常按[联验规则](lucy-20261213-req0143-req0202-combined-uat-plan.md#增量验证与证据复用)选择受影响分项，共享同候选和已达标卷。完整跑次从 Gate 0 开始，Tier 1 未通过不得进入高压层。

## 实施步骤

| 阶段 | 执行内容 | 产出与阻断条件 |
|---|---|---|
| **Step 0 · Gate 0** | 运行 `npm run demo:upgrade:split` 构建单一候选镜像；以 `--no-build` 叠加 `split-wal` + `customer-stability`（`2C/4Gi`）；执行 `check:target-3m` 退出 `0`；后台挂载 `stability-sentinel.mjs --mode=gate`。 | 镜像 `imageId`、`gitSha`、三进程树与 `target-3m` 预检通过（`HWS-R0`）。未过记 `BLOCKED`。 |
| **Step 1 · Tier 1（15–20 min）** | 串行执行 `HWS-01`（宽角色保存＋零进程替换＋写窗零 503＋同窗问数）、`HWS-02`（重叠写排队＋超队 409＋零 OOM）、`HWS-03`（行级策略 Tab 零 504＋公开 MCP 长 SSE >35s 零 504）。 | **一票否决**：任一项 FAIL 或哨兵退出非 0 → 立即停跑落盘 `runs/`，不进 Tier 2／Tier 3。 |
| **Step 2 · Tier 2（45–60 min）** | 复用同一镜像与 `target-3m` 卷，分时叠加 `4C/4Gi` 与 `4C/8Gi` 资源 override，执行 `HWS-04`（`C20→C35→C50` 并发问数叠加控制面高压与强杀重启）与 `HWS-05`（20 路冷穿透去重＋使用概况／访问日志冷进入）。 | 数据面 `502/503/504=0`，故障窗吞吐保有率 ≥90%，产出两档 RSS／P95／P99 对照。 |
| **Step 3 · Tier 3（30–40 min）** | 切换至独立 `lucy-retest-10k` 卷（仍复用同一镜像 `--no-build`），`check:target-10k` 退出 `0` 后执行 `HWS-06`（冷重启稳态＋5,000 表宽角色打开）与 `HWS-07`（2,000–5,000 表批量启用写韧性）。 | 万表冷启零 `webui-replace`／`startup_deadline`，批量写零 `504` 且同窗问数零 `503`。 |
| **Step 4 · 归档与回写** | 复制 [runs/README.md](../qa/uat/suites/high-watermark-503-504-stress/runs/README.md) 模板落盘 `runs/YYYY-MM-DD-<executor>-<tag>.md`，并同步更新 [INDEX.md](../qa/uat/INDEX.md) 最近跑次与判定。 | 符合 `lint:uat-verdict` 强门禁（含前台浏览器＋分列计时与 `UAT-MIP` 关联）。 |

## 完成定义

- 每次执行均在 `docs/qa/uat/suites/high-watermark-503-504-stress/runs/` 留存不可变跑次报告，含 `gitSha`、`imageId`、哨兵 `summary.json`、浏览器与 API 分列计时及逐项判定。
- 仅执行 Tier 1（Day-0）时如实标注覆盖范围与未跑缺口，不得将整套标为全量 `PASS`。

## 首次推进至 S5（2026-12-07 核查与执行建议）

### 2026-12-07 历史进展（现值见头部和测试台）

- 开发台为 `S2`，Spec v1.0 已确权。`REQ-0202` 已纳入 0.40 核心波次 2 的规模闸。测试台为 `NOT RUN`，套件 `runs/` 仅有模板。[Spec](../specs/lucy-20261206-high-watermark-503-504-stress-suite-spec.md) · [测试台](../qa/uat/INDEX.md) · [版本范围](../releases/v0.40.0-scope.md)
- 批 1 的 Gate A 服务端排雷已有进展。`fix/control-plane-rss-watermark` 的 `rss-fix5`（`39c2db18`）在独立栈取得 21/21 次写入 `200`，循环峰值 522 MiB，零替换。证据来自控制面工作树的本地报告 `inbox/rss/20261207-gate-a-rerun-report.md`，批 2A 的干净集成候选、前台宽角色保存及 HWS-01 同窗证据仍待验证。首跑沿用批次草案的顺序，先完成既有 Gate A，再接批 2A，批 4 完成 HWS 全量。[批次草案](../roadmap/lucy-20261206-v040-s5-batch-plan.md)
- `REQ-0162` 已在 `target-10k` / `2C/4Gi` 取得 2,000–5,000 表正式通过证据并登记 S5，万表冷启修复已随 `160e5945` 合入。HWS-06、HWS-07 在最终候选上仍需实测。规模闸另外跟踪 ≥8,000 表批量写升档合同、后台进程有界及 `REQ-0172` 的 5,000 表宽角色复验。[BTO 跑次](../qa/uat/suites/bulk-table-onboard/runs/2026-12-07-cursor-bto-r2/report.md) · [规模闸](../roadmap/lucy-20261206-v040-s5-batch-plan.md)

### 现在可做的准备

1. **对齐开工范围。** 当前可维护套件文档、编排首跑和归档证据。按 `S2 → S3 → S4.1 → S5` 登记，`S3` 记录套件实施开工的范围与授权依据，`S4.1` 记录套件交付待测或正在实测。若现有确权和维护范围不足以支撑 `S3` 登记，补齐的授权只覆盖套件实施与隔离实跑。产品缺陷回对应 REQ 按独立授权修复。 [阶段规则](../governance/DEVELOPMENT.md#功能闭口与发布取证)
2. **把夹具启动顺序写进可复跑步骤。** 首跑前核对 `fixtures.md`，新隔离卷按「先灌 legacy → 一次性 `stage-access-wal` → 切换 WAL 权威 → 复核 `.lucy-access` 实际角色／Agent／Token 计数」准备。显式传入两个隔离容器名和对应 URL，验收每档 `check` 返回 0，并校验实际宽角色引用、业务表真值和审计水位。Tier 3 另核对可启用表池，确保达到 ≥8,000 张已启用表后仍能执行 2,000–5,000 张表的新增启用。[夹具](../qa/uat/suites/high-watermark-503-504-stress/fixtures.md) · [WAL 灌数复盘](../lessons/2026-12-06-gday0-uat-runbook-findings.md)
3. **准备测量环境和取证。** 当前 Docker VM 可见 5 核、约 7.75 GiB，且有其他运行中的 Compose 项目。为 `4C/8Gi` 选用有余量的 Docker VM 或调整容量，给数据库和 VM 留出额外内存，约定独占计时窗口。复用 `scripts/e2e/run-mcp-inquiry-performance.mjs` 的纯 MCP 客户端及题组，先验证多枚独立 Token 和事实行。固定 `C20/C35/C50` 每档的并发、到达节奏、时长及有效吞吐计数方法，登记两档共用的工作负载配置。前台 Chrome `1920×1080`、独立凭据与证据文件命名随跑次一并准备。[UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md) · [跑次模板](../qa/uat/suites/high-watermark-503-504-stress/runs/README.md)
4. **先试跑哨兵的重启窗口。** 按候选核对 HWS-04 控制面子进程重启是否会触发哨兵的全局 `uptimeS` 判定。若预期重启也触发非零，起跑前对齐 Spec 例外与测试工具口径，保留全程原始采样、目标 PID 和注入时间戳。HWS-06 独立留存从重启开始的日志与探针，严格核对就绪后 5 分钟的硬哨兵。每档输出各自的 JSONL、`summary.json` 和退出码。[哨兵实现](../../scripts/uat/stability-sentinel.mjs) · [用例](../qa/uat/suites/high-watermark-503-504-stress/cases.md)

### 运行与晋级

| 时点 | 执行动作 | 退出证据 |
|---|---|---|
| 批 2A 候选就绪 | 在干净 checkout 跑 `npm run demo:upgrade:split`，冻结 `gitSha`、`gitDirty=0` 和 `imageId`，后续 `--no-build` 切档时逐次核对容器镜像。批 2A 的 WRC → CDP → LCR → RWD 串行后，用同镜像跑 `HWS-R0`、Tier 1 和 Tier 2。 | `HWS-R0` 记录进程树和规模检查。Tier 1 验宽角色保存、写窗读、排队与可重试 409、行级策略、SSE 保活／撤权，以及合法纯 MCP。Tier 2 在 `4C/4Gi`、`4C/8Gi` 配对取样，验故障窗有效吞吐 ≥ 同档健康基线的 90%、数据面零 `502/503/504`、20 路冷读只共建一次及管理页前台冷读。归档首次排雷，Tier 3 标为待测。 |
| 批 4 最终候选 | 冻结最终候选的提交与镜像，从 `HWS-R0` 起以同一候选串行验证 Tier 1 → 2 → 3。Tier 3 在独立 `target-10k` / `2C/4Gi` 卷运行 HWS-06/07。 | `check:target-10k` 退出 0，冷启一次就绪且无异常替换，5,000 表宽角色与 `/tables` 前台正常渲染。批量启用有进度与回执、单次受控生效、同窗纯 MCP 事实行成功率 100%。全部必做项逐项 PASS，各档哨兵退出 0。 |
| 测试发现阻断 | 环境或夹具未达标记 `BLOCKED`，留在 `S4.1`。候选实测硬指标失败，落盘 `FAIL`／`NOT PASS`，进入 `S4.2`，停止后续层级并挂对应 REQ。修复进入新候选后回 `S4.1`，重新执行本套件验收。 | 报告写明首个失败编号、证据、负责 REQ 与复验触发点。 |
| 同次流程收口 | 将脱敏后的规模预检、前台截图与分列计时、纯 MCP 真值、负载／故障窗及各档哨兵报告随跑次持久化。`INDEX.md` 登记同一候选全套 `PASS` 并挂跑次链接。补齐 `docs/reviews/YYYY-MM-DD-req0202-s5-closure-record.md`，再更新 Spec、配对 Plan／现有索引、需求池同码镜像及 e2e ledger，推进 `S5`。 | 收口记录逐条回链 `SC-01`–`SC-07` 和 `HWS-R0`。运行下文 lint 与 `node scripts/uat/check-e2e-ledger.mjs`，复核 `pm:gaps` 中本条状态及规模闸剩余项。 |

套件三层净执行约 **90–120 分钟**。候选构建、夹具初始化、环境准备及返工复验另计。批 2A 首轮有 Tier 3 缺口时，本条仍在 `S4.1`。批 4 使用最终候选取得严格全套 `PASS` 后即办理 `S5`。

## 验收

- 套件文档与台账通过 `lint:spec-docs`、`lint:status-vocab`、`lint:status-funnel`、`lint:inventory-stage`、`lint:terminology`、`lint:uat-verdict` 与 `pm:gaps:check`（本条已纳入 `v0.40.0` 核心分母·波次 2·规模闸）。
- 实跑验收以 [cases.md](../qa/uat/suites/high-watermark-503-504-stress/cases.md) `HWS-R0`、`HWS-01`–`HWS-07` 与 `stability-sentinel.mjs --mode=gate` 退出码 `0` 为唯一准绳。

## 浏览器验证

不适用：本条为压测基准与 UAT 套件规范，不新增或修改任何 WebUI 代码与用户可见页面表面（Spec 已登记交互合同豁免）；正式执行配对 UAT 套件（`HWS-01`、`HWS-03`、`HWS-05`、`HWS-06`、`HWS-07`）时仍须按 [CONVENTIONS.md](../qa/uat/CONVENTIONS.md) 在 `runs/` 跑次中记录真实前台桌面 Chrome `1920×1080` 与 API 分列计时。

## 风险

- **宿主资源干扰**：若在跑 Tier 2／Tier 3 计时期间并行执行构建或其他 Compose 栈，会污染 P95／P99 与事件循环采样；必须宿主独占。
- **卷污染与忘记 `--no-build`**：直接 `docker compose up --build` 可能触发 BuildKit 探镜像源挂起；`target-10k` 必须落在独立 `lucy-retest-10k` 卷，严禁写入日常 demo 主卷。
- **过度推论**：本套件 `PASS` 证明当前镜像在本机隔离 Docker 高水位下无 503／504 回归，不替代单条功能 Spec 收口，亦不代表客户现场可上线。
