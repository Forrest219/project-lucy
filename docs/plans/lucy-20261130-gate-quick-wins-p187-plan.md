# 门禁速赢四项 Implementation Plan（P1-87）

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan／**v0.1-draft** |
| 日期 / 目标版本 | 2026-11-30／产品线 `0.35.0`（分支 `lucy-v0.35`） |
| 阶段 | **S5.func** |
| 状态 | **S5.func｜v1.0**。配对 Spec 功能合同已收口（2026-11-30）；Q1–Q4 已落地；测试台 `not_registered`；≠ 可上线 |
| 主 Spec | [`docs/specs/lucy-20261130-gate-quick-wins-p187-spec.md`](../specs/lucy-20261130-gate-quick-wins-p187-spec.md) |
| 需求池 | **REQ-030-108**／**P1-87**；常青池 [条目](../backlog/entries/REQ-030-108-gate-quick-wins.md)（可选正文） |
| 授权边界 | 终稿确权 + 委托人 **分项** 开发授权前，禁止改 `.github/workflows`、`scripts/upgrade`（用户委派 wave 亦同）。允许同步 Spec／Plan／backlog 正文 |
| 验收 | Spec **SC-01–SC-04** ↔ 审阅 Q1–Q4 |
| 落位依据 | [`docs/governance/DEVELOPMENT.md`](../governance/DEVELOPMENT.md)「新增 Spec／Plan 的落盘清单」「功能闭口与发布取证」 |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.1-draft | 2026-11-30：薄 Plan；Task 0–4 映射 Q1–Q4；未开工 |

## 1. 目标（Context）

**问题**：集成列车 push 长期无 CI；发版性能锚点在临时目录；升级后 MCP 兼容常被跳过；升级保护对删行与扩展数据面几乎盲。

**目标**：按 Spec SC-01–SC-04 交付四项独立可收口改动，作为 P1-86 与发布取证的前置快修。

**明确不交付**：产品运行时修复、全页面 perf、镜像 L1 门禁、客户 K8s 路径变更。

## 2. 开工前置

1. Spec／Plan **终稿确权**（Codex CLI 或委托人明示）。
2. OQ-1…OQ-5 闭合写入 Spec 正式版。
3. 委托人按 Q1／Q2／Q3／Q4 **分别** 明示开发授权（允许一次授权全包，须在 Spec 状态行写明）。
4. Q1 若接通后 CI 红：另开缺陷条修红，**不** 在本 Plan 扩 scope。

## 3. Task 分解（未授权不得开工）

> **Task 0** 仅文档；**Task 1–4** 各对应 Q1–Q4，可并行、可独立收口。

### Task 0｜评审与定稿（仅文档）

**Steps**

1. 对照 DEVELOPMENT 落盘清单与审阅 §5.1 核对 SC-01–SC-04。
2. 闭合 OQ-1（基线目录）、OQ-2（schedule 平台约束）、OQ-3（Token 烟雾范围）。
3. 取得终稿确权；回写常青池阶段码镜像（**不强制**改 `docs/backlog/README.md` 链接列，可由后续 wave 补）。

**Expected**：Spec／Plan v1.0 状态句一致；无 workflow／upgrade 改动。

### Task 1｜Q1 — CI 列车与定时（SC-01）

**Files（授权后，预估）**

- Modify: `.github/workflows/lucy-ci.yml`（push 分支 `lucy-v0.35` + `schedule`）
- Modify: `.github/workflows/lucy-typecheck.yml` 等同列车触发（按 OQ-5 清单）
- Modify: CI workflow 契约测试与注释中的 `0.30` → `0.35` 列车措辞

**Steps**

1. 更新 push／`workflow_dispatch` 分支列表；添加每日 `cron`（UTC 取值写入 Spec）。
2. 跑 `npm run test:ci-workflow-contracts` 本地全绿。
3. 推送探针 commit 到 `lucy-v0.35`，确认 Actions 出现运行（全绿另账）。

**Expected**：SC-01 PASS。

### Task 2｜Q2 — 正式基线迁出 inbox（SC-02）

**Files（授权后，预估）**

- Create: `docs/qa/perf-baselines/formal/`（或 OQ-1 裁定目录）+ `LATEST` 指针 + 首份 `report.json`
- Modify: `webui/scripts/release-perf-baseline.mts`（默认 `--previous`）
- Modify: `scripts/release/seed-release-perf-formal.mjs`
- Modify: `docs/governance/test-layers-and-release-gates.md`、P1-13 相关指针（若 stale）

**Steps**

1. 从现有 `inbox/perf-baselines/formal/` 晋升小文件到 git 目录（不提交 trace 大包）。
2. 实现默认 previous 解析；保持显式 `--previous` 覆盖能力。
3. 空 `inbox/` 复测；`formal-seed` 写新路径。

**Expected**：SC-02 PASS。

### Task 3｜Q3 — 升级默认 MCP 兼容（SC-03）

**Files（授权后，预估）**

- Modify: `scripts/upgrade/upgrade-lucy.sh`、`scripts/e2e/mcp-compatibility-hook.sh`
- Modify: `scripts/upgrade/upgrade-lucy.test.mjs`

**Steps**

1. 默认开启 compat（未设 env → RUN）；`0` → SKIPPED + 醒目文案。
2. 补单测：默认 on／显式 off。
3. 文档：`upgrade-lucy.sh --help` 或 runbook 一句说明耗时与跳过方式。

**Expected**：SC-03 PASS；合法用户主路径不被 `0` 之外的隐式失败阻断。

### Task 4｜Q4 — 语义快照与 Token 烟雾（SC-04）

**Files（授权后，预估）**

- Modify: `scripts/upgrade/upgrade-lucy-lib.mjs`（快照采集／比对、路径扩展）
- Modify: `scripts/upgrade/upgrade-lucy.test.mjs`、可选 `scripts/upgrade/upgrade-preserve-semantic.test.mjs`
- Modify: 保护阶段调用 Token 烟雾（shell 或 lib；不伪造 MCP）

**Steps**

1. WAL checkpoint + per-table count／max(rowid)；扩展 `PRESERVE_REL_PATHS` 与目录树 hash。
2. 负控：删审计行 → 失败。
3. 正控：签发 Token → 升级 → MCP 最小调用成功。

**Expected**：SC-04 PASS。

## 4. 分项收口顺序（建议）

| 顺序 | 项 | 理由 |
|---|---|---|
| 1 | Q2 | 无 CI 依赖；立刻稳定 perf 锚点 |
| 2 | Q3 | 单脚本默认；抬高升级后 MCP 回归概率 |
| 3 | Q4 | 为 P1-86 L1 平滑升级铺路 |
| 4 | Q1 | 接通 CI 后可能暴露大量红；宜在有修红预算时最后或并行 |

委托人可改写顺序；每项 SC 独立 PASS 即可在 Spec 状态行分项记账。

## 5. 风险

| 风险 | 缓解 |
|---|---|
| Q1 接通后 CI 长期红 | 审阅已预警；单独立项修红；不以降级门禁冒充 SC-01 |
| Q3 默认 compat 拉长升级 | 文档 + `LUCY_MCP_COMPAT=0` 逃生；CI 仍可用 subset 模式 |
| Q4 快照误报（合法迁移） | OQ-4 表清单评审；版本升级迁移脚本白名单（若有）另批 |
| schedule 仅默认分支 | OQ-2 写明平台行为；必要时机迁 schedule 到 default branch workflow |

## 浏览器验证

不适用：本条为测试基建／CI／升级脚本功能合同，无用户可见 WebUI 表面（Spec 交互合同豁免已声明「不改变用户可见 WebUI 表面或 MCP 工具契约」）。

## 6. 完成定义

- 终稿确权 + 分项授权 + 对应 Task 完成 + SC 证据（日志／测试输出／Actions 链）→ 可在 Spec 标该项收口。
- 四项全 SC PASS → 可提请本条 **功能合同收口（S5）**；仍 ≠ UAT PASS ≠ 可上线。
