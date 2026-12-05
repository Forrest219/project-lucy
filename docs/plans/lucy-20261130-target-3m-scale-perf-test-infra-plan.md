# Target-3M 规模基线扩档基建 Implementation Plan（MVP）

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan／**v1.0** |
| 阶段 | **S5.func** |
| 状态 | **S5.func｜功能合同已收口**｜v1.0。Task 1–8 全绿；2C／2Gi 无 RELAX check／ensure exit 0（[收口](../reviews/2026-11-30-req0138-s5-closure-record.md)）；≠ 消费者 UAT PASS；≠ 可上线 |
| 主 Spec | [`docs/specs/lucy-20261130-target-3m-scale-perf-test-infra-spec.md`](../specs/lucy-20261130-target-3m-scale-perf-test-infra-spec.md) |
| 授权边界 | **开发授权已获得**（2026-11-30）。仅测试基建；禁止改产品运行代码 |
| 验收 | Spec SC-01–SC-06 |

## 目标

交付可重复的 `target-3m` ensure＋`--profile target-3m` 断言，解除规模敏感 UAT 的夹具 BLOCKED；零产品运行代码。

## 开工前置

- [x] MVP 范围委托人确认（2026-11-30，路径 A）
- [x] Spec／Plan **终稿确权**（2026-11-30，随「授权执行开发」）
- [x] **测试基建开发授权**（委托人明示「授权执行开发」）
- [x] 隔离资源门禁：customer-stability 覆盖层 2C／2Gi（2026-11-30 Task 8；与 demo 同卷，非第二产品栈）

## 冻结常量（OQ-3）

| 标识 | 约定 |
|---|---|
| 宽权限 Role | `uat_role_wide_3k`（显式授权表数 ∈[2500,3000]；≥100 张带行权限） |
| 目录绑定对照 | `uat_role_catalog_bound` |
| 小 Role | `uat_role_small`（10–50 表） |
| Marker profile 字段 | `profile=target-3m` |
| SOT | `docs/qa/uat/scale-baseline.md` §1.3 |

## 任务分解

1. **断言 profile**：`check-uat-scale-baseline.mjs` 增加 `target-3m`；§1.3 常量与宽 Role／RLS／连接断言；错误文案列出合法 profile。验收：SC-01／SC-05。
2. **单测**：扩展 `scripts/uat/__tests__/check-uat-scale-baseline.test.mjs`（及 ensure lib 测若需）。验收：SC-05。
3. **表／连接扩档 seed**：扩展 `seed-large-schema-fixtures.sh` 与／或复用 `seed-customer-stability.mjs` 模式，使启用表≥3,200、连接≥12、Schema≥40。验收：SC-03。
4. **Access／RLS／宽 Role seed**：扩展 `seed-scale-access.mjs`（或 `seed-scale-target-3m-access.mjs`）生成冻结 Role id、200 RLS、Token≥1500。验收：SC-03。
5. **Wiki／Skill／审计抬档**：扩展既有 wiki-skills／audit seed 至 §1.3；追踪行按 Spec OQ-1。验收：SC-01。
6. **ensure 编排＋marker**：`ensure-scale-baseline.mjs` 支持 `--profile target-3m`；幂等／`--force`；失败不写 marker。验收：SC-02。
7. **npm＋文档**：`package.json` 入口；`scale-baseline.md` §4；INDEX／page-dom-scale／IRR suite 指针（夹具可用≠套件 PASS）。验收：SC-06。
8. **隔离栈实测**：`2C/2Gi` 记账；ensure→check 退出 0；摘录写入 `inbox/` 临时回执。验收：SC-01–SC-04。

## 文件地图（预估）

| 文件 | 职责 |
|---|---|
| `scripts/uat/check-uat-scale-baseline.mjs` | `target-3m` profile 断言 |
| `scripts/uat/__tests__/check-uat-scale-baseline.test.mjs` | 单测 |
| `scripts/uat/ensure-scale-baseline.mjs`／`ensure-scale-baseline-lib.mjs` | profile 编排与 marker |
| `scripts/uat/seed-large-schema-fixtures.sh` 与／或 customer-stability／新 seed | 表与连接 |
| `scripts/uat/seed-scale-access.mjs` 或并列 seed | RLS／宽 Role／Token |
| `scripts/uat/seed-scale-wiki-skills.mjs`／`seed-scale-audit-rows.mjs` | 抬档 |
| `package.json` | npm 入口 |
| `docs/qa/uat/scale-baseline.md` | 命令与指针 |

## 验收

- Spec SC-01–SC-06 均有可打假证据（单测退出码／隔离栈 ensure→check／文档入口）。
- 不得主张消费者套件（`UAT-PDS-08`／IRR 09-C 等）UAT PASS 或可上线。
- 不得改 WebUI／Proxy／KTX 产品运行代码。

## 完成定义

终稿确权 → 开发授权 → Task 1–8 → SC-01–SC-06 全绿 → 可提请本条功能合同收口（S5）≠ 可上线 ≠ 消费者 UAT PASS。

## 风险

| 风险 | 缓解 |
|---|---|
| 造数过久占满磁盘／阻塞 demo | 隔离卷；marker 跳过；文档标明耗时 |
| 宽 Role 写入拖垮 access 编译 | 分批写／重启健康等待；与 0132 写窗问题隔离记账 |
| 追踪行构造失败 | OQ-1 终稿前裁定 |
| 破坏既有 §1 ensure | 无 profile 路径行为不变；回归 `ensure-scale-baseline.test.mjs` |

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1-draft | 2026-11-30 | 随 Spec MVP 初稿立 Plan；未获开发授权 |
| v1.0 | 2026-11-30 | 终稿确权＋开发授权；Task 1–8；同日 2C／2Gi 无 RELAX 实测 → S5 |
