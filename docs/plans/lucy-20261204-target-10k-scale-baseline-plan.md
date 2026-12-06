# Target-10k 规模档夹具基建 Implementation Plan（MVP）

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan／**v1.0** |
| 阶段 | **S5** |
| 状态 | **S5｜UAT PASS 已收口**（2026-12-06，[收口记录](../reviews/2026-12-06-req0186-s5-closure-record.md)）。Task 1–8 已落地；Task 7 隔离栈 UAT **PASS**（[2026-12-05-cursor-b1-t10k](../qa/uat/suites/target-10k-scale-baseline/runs/2026-12-05-cursor-b1-t10k.md)）。消费者旅程另见 REQ-0187 |
| 主 Spec | [`docs/specs/lucy-20261204-target-10k-scale-baseline-spec.md`](../specs/lucy-20261204-target-10k-scale-baseline-spec.md) |
| 授权边界 | **开发授权已获得**：允许执行 Task 1–8 改 `scripts/uat/*` 测试基建与文档入口；仍禁止改产品运行代码 |
| 验收 | Spec SC-01–SC-07；测试台 [`UAT-SUITE-TARGET-10K-SCALE-BASELINE`](../qa/uat/suites/target-10k-scale-baseline/suite.md) |
| 参考范式 | [REQ-0138 Plan](lucy-20261130-target-3m-scale-perf-test-infra-plan.md)（S5 已收口） |

## 目标

交付可重复的 `target-10k` ensure＋`--profile target-10k` 断言，使 0.40 B 档硬水位（发现 ≥10k／启用 ≥8k／宽角色 ≥5k）可测；零产品运行代码。

## 开工前置

- [x] 需求入池 REQ-0186（2026-12-04）
- [x] 委托人授权创 Spec／Plan／UAT（2026-12-04）
- [x] Spec／Plan **终稿确权**（2026-12-04，Codex CLI 两轮可定稿）
- [x] **测试基建开发授权**（2026-12-05，委托人批准计划并推进到 S4）
- [x] 隔离资源门禁：customer-stability 覆盖层 **2C／4Gi**（2026-12-05 B1 跑次已证）

## 冻结常量（OQ 已裁；与 Spec §6 同码）

| 标识 | 约定 |
|---|---|
| 宽权限 Role | `uat_role_wide_5k`（显式授权表数 **≥ 5,000**；不计 prefix） |
| 目录绑定对照 | 复用 `uat_role_catalog_bound`（若缺则 seed 补齐） |
| 小 Role | 复用 `uat_role_small`（10–50 表） |
| 发现库 | 优先 `uat_scale_mysql_xl`（`MYSQL_XL_TABLES` 默认 12000） |
| Marker profile 字段 | `profile=target-10k` |
| SOT | `docs/qa/uat/scale-baseline.md` §1.4 |
| npm | `uat:scale-baseline:ensure:target-10k`／`check:target-10k`／`seed:target-10k` |

## 任务分解

> **未获开发授权前：仅 Task 0（文档／UAT 登记）视为本授权已完成；Task 1–8 待开发授权后执行。**

### Task 0：合同与测试台登记（本授权范围）— 进行中／本批交付

1. Spec／Plan v0.1-draft 落盘并对齐编号。
2. UAT 套件 `target-10k-scale-baseline`：`suite.md`／`cases.md`／`fixtures.md`；INDEX **NOT RUN**；`suite-faces.json`；`e2e-ledger`；需求池阶段同码；docs 索引。
3. `scale-baseline.md` §1.4 **草案指针**（数字与 Spec §2 同码；注明机器断言待开发授权后落地）。

### Task 1：断言 profile（需开发授权）

- 修改：`scripts/uat/check-uat-scale-baseline.mjs`
- `PROFILES`＋`TARGET_10K` 常量；`--profile target-10k` 断言发现／启用／宽 Role／资源。
- 验收：SC-01／SC-04／SC-06。

### Task 2：单测（需开发授权）

- 修改：`scripts/uat/__tests__/check-uat-scale-baseline.test.mjs`
- profile 解析、下限、宽 Role ≥5k、3m 不足时 10k FAIL。
- 验收：SC-06。

### Task 3：发现／启用造数（需开发授权）

- **新增** `scripts/uat/seed-target-10k.mjs`（**并列**于 `seed-target-3m.mjs`，不改写 3m 文件的默认导出常量）。
- 可 **import／调用** 3m 的纯函数或 ensure 子步骤以补齐 §1.3 下限；表／Role／marker 命名空间用 `t10k_`／`uat_role_wide_5k`／`profile=target-10k`，避免与 `uat-target-3m`／`uat_role_wide_3k` 重入覆盖。
- 发现：XL 优先，缺则扩主库 ≥10k；启用 ≥8k。
- 验收：SC-03。

### Task 4：宽 Role Access seed（需开发授权）

- 在 `seed-target-10k.mjs` 写入 `uat_role_wide_5k` 显式 ≥5k names；保留／复用 catalog_bound／small，不删除 `uat_role_wide_3k`。
- 验收：SC-03。

### Task 5：ensure 编排＋marker（需开发授权）

- 修改：`ensure-scale-baseline.mjs`／`ensure-scale-baseline-lib.mjs`
- `--profile target-10k`；幂等／`--force`；失败不写 marker；**只认** `profile=target-10k`（不要求 3m marker 存在）。
- 验收：SC-02。

### Task 6：npm＋文档定稿（需开发授权）

- `package.json` 入口；`scale-baseline.md` §1.4／§4 去「待实施」草案标记；INDEX 指针更新。
- 验收：SC-07。

### Task 7：隔离栈实测（需开发授权）— **DONE 2026-12-05**

- **2C／4Gi** 无 RELAX：ensure→check 退出 0；回执 `inbox/uat-0186-b1-t10k-20261205-041907/`。
- 跑测试台套件必做用例，INDEX **PASS**：[runs/2026-12-05-cursor-b1-t10k.md](../qa/uat/suites/target-10k-scale-baseline/runs/2026-12-05-cursor-b1-t10k.md)。
- 验收：SC-01–SC-05（经 T10K-01–06）。

### Task 8：回归既有 profile（需开发授权）

- 确认无 profile／mcp-perf／customer-stability／target-3m 行为不被破坏。
- 验收：SC-06。

## 文件地图（预估；关闭 H-2）

| 文件 | 职责 | 与 0138／3m 关系 |
|---|---|---|
| `docs/qa/uat/scale-baseline.md` §1.4 | B 档水位 SOT | 叠加 §1.3，不替换 |
| `scripts/uat/check-uat-scale-baseline.mjs` | 增 `TARGET_10K`／`--profile target-10k` | 保留 `target-3m` 分支不变 |
| `scripts/uat/__tests__/check-uat-scale-baseline.test.mjs` | 10k 单测＋3m 回归 | 不删 3m 用例 |
| `scripts/uat/seed-target-10k.mjs` | **新建**发现／启用／宽 Role 造数 | **不修改** `seed-target-3m.mjs` 默认行为；可调用其导出纯函数；seedTag／Role id 独立 |
| `scripts/uat/ensure-scale-baseline.mjs`／`ensure-scale-baseline-lib.mjs` | 增 profile 分支与 marker | `global`／`target-3m` 路径行为不变（Task 8 回归） |
| `scripts/uat/seed-large-schema-fixtures.sh` | XL 复用（已有 `UAT_SCALE_XL`） | 只读复用入口，不改默认 1200 表路径 |
| `package.json` | `ensure/check/seed:target-10k` | 并列于既有 `*:target-3m` |
| `docs/qa/uat/suites/target-10k-scale-baseline/*` | 测试台 | 独立套件 |

## 验收

- Spec SC-01–SC-07 均有可打假证据（单测退出码／隔离栈 ensure→check／UAT 跑次／文档入口）。
- 不得主张 REQ-0187 或消费者套件 UAT PASS／可上线。
- 不得改 WebUI／Proxy／KTX 产品运行代码。

## 完成定义

终稿确权 → 开发授权 → Task 1–8 → SC-01–SC-07 全绿 → 可提请本条功能合同收口（S5）≠ 可上线 ≠ 0187 PASS ≠ 0.40 核心完成。

## 风险

| 风险 | 缓解 |
|---|---|
| 8k–12k 表＋5k 显式授权耗时长／占盘 | 隔离卷；marker 跳过；文档标明预算；造数可用摸高档、门禁仍 2C／4Gi |
| 宽 Role YAML 过大拖垮编译 | 分批写／重启健康等待；与 0132／0172 问题隔离记账 |
| Hive 造数慢／未起（M-3） | 本条 **不强制** Hive 计入发现（OQ-1）；超时则跳过 Hive 路径并仍须用 MySQL／XL 凑满 ≥10k |
| 破坏 target-3m ensure | 并列 seed／独立 marker；Task 8 回归 |
| 用 3m 冒充 10k | SC-04 对抗臂强制 |

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.1-draft | 2026-12-04 | 随 Spec 立 Plan；授权创 Plan／UAT；Task 0 本批；Task 1–8 待开发授权 |
| v0.2 | 2026-12-04 | Codex R1：关 H-2 FileMap／seed 共存；吸收 M-3 Hive 风险；待 R2 |
| v1.0 | 2026-12-04 | Codex R2 **可定稿** → 终稿确权；升 S2。未获开发授权 |
| v1.0（S4） | 2026-12-05 | 开发授权已获得；Task 1–6／8 落地；升 S4；Task 7 隔离栈待跑 |
| v1.0（S4＋Task7） | 2026-12-05 | Task 7 隔离栈 UAT PASS；测试台 PASS；开发台仍 S4 待功能合同收口 |
