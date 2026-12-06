# 503／504 历史故障与高水位可复用压力测试基准 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | 503／504 历史故障与高水位可复用压力测试基准 Plan |
| 文档类型 / 版本 | 实施 Plan／**v0.1-draft** |
| 日期 / 关联需求 | 2026-12-06／**REQ-0202** |
| 配对 Spec | [`lucy-20261206-high-watermark-503-504-stress-suite-spec.md`](../specs/lucy-20261206-high-watermark-503-504-stress-suite-spec.md)（v0.1-draft） |
| 测试台 | [`UAT-SUITE-HIGH-WATERMARK-503-504-STRESS`](../qa/uat/suites/high-watermark-503-504-stress/suite.md) |
| 状态 | **S1｜v0.1-draft 草案**（2026-12-06 委托人授权建齐压测 Spec／Plan 与正式 UAT 套件供每次更新复用；不含运行代码授权；测试台 `NOT RUN`；≠ 功能合同收口；≠ 可上线） |
| 授权边界 | 仅编排每次更新后的隔离 Docker 压测执行顺序、资源档切换与 `runs/` 留档规范；**不修改任何产品运行代码与导航 IA** |

## 开工前置

1. 候选提交已完成本地编译或 `typecheck`；本机 Docker Desktop 可用，宿主空闲（无并行 `buildx`、无并行规模 `ensure` 或其他计时臂）。
2. 仓库外 `0600` 私有目录已备妥管理员登录口令与压测用独立 Agent 凭据（严禁把明文写入仓库或 `runs/`）。
3. 核对 [fixtures.md](../qa/uat/suites/high-watermark-503-504-stress/fixtures.md) 中 `lucy-retest-split` 与 `lucy-retest-10k` 的端口不与在途栈冲突。

## 目标

为每次代码更新或镜像重建提供一条**可重复、分层短路、低折腾**的 503／504 高水位压测执行流水线：一次构建镜像，分时跑完 `Gate 0 → Tier 1（Day-0）→ Tier 2（4C/4Gi vs 4C/8Gi 并发与故障混压）→ Tier 3（target-10k 万表冷启与批量写）`，并将证据持久化到 `runs/` 以便跨版本纵向对比。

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

## 验收

- 套件文档与台账通过 `lint:spec-docs`、`lint:status-vocab`、`lint:status-funnel`、`lint:inventory-stage`、`lint:terminology`、`lint:uat-verdict` 与 `pm:gaps:check`（本条不扩大 0.40 核心分母）。
- 实跑验收以 [cases.md](../qa/uat/suites/high-watermark-503-504-stress/cases.md) `HWS-R0`、`HWS-01`–`HWS-07` 与 `stability-sentinel.mjs --mode=gate` 退出码 `0` 为唯一准绳。

## 浏览器验证

不适用：本条为压测基准与 UAT 套件规范，不新增或修改任何 WebUI 代码与用户可见页面表面（Spec 已登记交互合同豁免）；正式执行配对 UAT 套件（`HWS-01`、`HWS-03`、`HWS-05`、`HWS-06`、`HWS-07`）时仍须按 [CONVENTIONS.md](../qa/uat/CONVENTIONS.md) 在 `runs/` 跑次中记录真实前台桌面 Chrome `1920×1080` 与 API 分列计时。

## 风险

- **宿主资源干扰**：若在跑 Tier 2／Tier 3 计时期间并行执行构建或其他 Compose 栈，会污染 P95／P99 与事件循环采样；必须宿主独占。
- **卷污染与忘记 `--no-build`**：直接 `docker compose up --build` 可能触发 BuildKit 探镜像源挂起；`target-10k` 必须落在独立 `lucy-retest-10k` 卷，严禁写入日常 demo 主卷。
- **过度推论**：本套件 `PASS` 证明当前镜像在本机隔离 Docker 高水位下无 503／504 回归，不替代单条功能 Spec 收口，亦不代表客户现场可上线。
