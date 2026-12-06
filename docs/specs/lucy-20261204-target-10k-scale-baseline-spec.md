# Target-10k 规模档夹具与 ensure／check Spec（MVP）

| 元数据 | 内容 |
|---|---|
| 文档名称 | Target-10k 规模档夹具与 ensure／check Spec（MVP） |
| 文档类型 / 版本 | Spec（测试基建功能合同）／**v1.0** |
| 日期 / 目标版本 | 2026-12-04／`v0.40.0` |
| 功能编号 / 优先级 | **REQ-0186**／**P0**（0.40 核心·波次 2·规模闸） |
| 台账号 | 无。挂常青需求池 `REQ-0186` |
| 阶段 | **S5** |
| 状态 | **S5｜UAT PASS 已收口**（2026-12-06，[收口记录](../reviews/2026-12-06-req0186-s5-closure-record.md)）。终稿已确权（2026-12-04）；**开发授权已获得**（2026-12-05）；Task 7 隔离栈 UAT **PASS**（[2026-12-05-cursor-b1-t10k](../qa/uat/suites/target-10k-scale-baseline/runs/2026-12-05-cursor-b1-t10k.md)）。消费者旅程另见 REQ-0187 |
| 授权边界 | 测试基建合同已收口（S5）；仍禁止改产品运行代码 |
| 需求来源 | [REQ-0186](../backlog/entries/REQ-0186-target-10k-scale-baseline.md)；[0.40 核心方向](../roadmap/lucy-20261204-lucy-0-40-core-direction.md) §4.3／§5.2；承 [REQ-0138](../backlog/entries/REQ-0138-target-3m-scale-perf-test-infra.md) `target-3m`（S5） |
| 实施主体 | `docs/qa/uat/scale-baseline.md` §1.4、`scripts/uat/check-uat-scale-baseline.mjs`、`ensure-scale-baseline*.mjs`、`seed-target-10k.mjs`、`package.json` npm 入口；复用 XL／access／wiki／audit 造数 |
| 配对计划 | [`docs/plans/lucy-20261204-target-10k-scale-baseline-plan.md`](../plans/lucy-20261204-target-10k-scale-baseline-plan.md) |
| 测试台 | [`UAT-SUITE-TARGET-10K-SCALE-BASELINE`](../qa/uat/suites/target-10k-scale-baseline/suite.md) |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.1-draft | 2026-12-04：委托人授权创 Spec／Plan／UAT；冻结 B 档三硬门槛与边界；OQ 待裁定。未获开发授权。 |
| v0.2 | 2026-12-04：Codex R1 有条件定稿后关 H-1／H-2，吸收 M-1～M-3；OQ-1～OQ-5 终稿裁定写入 §6。待 R2。未获开发授权。 |
| v1.0 | 2026-12-04：Codex R2 **可定稿** → 终稿确权；升 S2。**未获开发授权**。 |
| v1.0（S4） | 2026-12-05：开发授权已获得；check／ensure／seed／npm／单测落地；升 **S4｜实现已落地，待验收**。UAT NOT RUN。 |
| v1.0（S4-B1） | 2026-12-05：Task 7 隔离栈 UAT **PASS**（[2026-12-05-cursor-b1-t10k](../qa/uat/suites/target-10k-scale-baseline/runs/2026-12-05-cursor-b1-t10k.md)）；开发台仍 S4。 |
| v1.0（S5） | 2026-12-06：依据 B1 隔离栈 UAT PASS 跑次与 SC-01–SC-07 核验补齐[收口记录](../reviews/2026-12-06-req0186-s5-closure-record.md)，推进至 **S5**。 |

## 闭口层级

- 层级：功能合同
- 本条承诺：作为测试基建（不构成产品用户面承诺），在本机／隔离 Docker 上可通过幂等 ensure 将栈灌至 [`scale-baseline.md` §1.4](../qa/uat/scale-baseline.md) 的 `target-10k` 硬水位，并用 `--profile target-10k` 机器断言复核；至少提供 1 个显式授权 **≥5,000** 表的测试宽 Role，供 0.40 规模闸与体验闸（REQ-0187）开跑前置。
- 本条出口：SC-01–SC-07（§5）。
- 不在本条出口：产品运行代码升档（0162 B 档写韧性、0133／0134／0156 后台有界等——可挂本夹具复验，但各自另 Spec／授权）；`4C/8Gi` 测量档自动化与 REQ-0139；REQ-0187 旅程 PASS；宣称可上线。
- 上线关系：本条收口不表示可上线；亦不表示 0.40 核心完成或体验闸通过。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- 本条不新增任何用户可见产品术语、菜单或页面文案。`target-10k`、profile、marker 均为测试／运维工程标识。

## 交互合同

- **不适用（已登记）**：本条无 WebUI 路由、元素或导航变更；不触发导航 IA 独立确认。消费者套件的前台交互仍以各自 Spec／cases 为准。

## 受影响画像

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向补偿 |
|---|---|---|---|---|---|
| P1 问数方 | — | 在线问数主路径不被本条改动 | ＝ | 零产品代码 | — |
| P2 治理方 | B 档夹具缺失，规模闸／宽角色旅程不可测 | 具备可重复的万表发现／8k 启用／5k 宽 Role 夹具 | ↑ | SC-03 | ensure 失败须非零退出并打印缺口 |
| P3 运维方 | 仅有 `target-3m`，无法判定 0.40 B 水位 | 一条命令 ensure＋check；与 §1／§1.3 同族 | ↑ | SC-01／SC-02／SC-06 | 耗时长：marker 跳过；推荐隔离卷 |
| P4 管理层 | — | 不改概览／报表产品面 | ＝ | — | — |

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 最终用户原主任务是否仍可完成？ | 是。本条只扩展 opt-in 规模档；默认 lean／§1／`target-3m` 不变 |
| 2 | 拒绝／门禁是否有同部署逃生？ | `target-10k` 为显式 profile；未灌档日常开发继续用 lean／scale／3m |
| 3 | 验收是否同时覆盖约束与合法成交？ | 是。SC 要求水位达标且不得用 lean／3m 冒充；消费者旅程 PASS 另账（0187） |
| 4 | 是否避免宿主缺席写成 BLOCKED 冒充收口？ | 是。本条以 ensure／check 实测＋测试台跑次收口；禁止文档宣称代替退出码 0 |

## 1. 问题定义

| # | 现状 | 影响 |
|---|---|---|
| G1 | `check-uat-scale-baseline.mjs` 最高 profile 为 `target-3m`（启用 ≥3,200／宽 Role ≤3,000） | 0.40 B 档（发现 ≥10k／启用 ≥8k／宽角色 ≥5k）不可机器断言 |
| G2 | `ensure-scale-baseline` 无 `target-10k`；XL 12k 表钩子未接线 ensure／check | 不得用 `target-3m` 或 lean 关闭规模闸 |
| G3 | REQ-0187 与升档复验（0162／0133／0134／0156 等）串行依赖 B 夹具 | 体验闸与规模闸判定卡在测试基建 |

水位数字与核验口径的**唯一 SOT**为 [`docs/qa/uat/scale-baseline.md` §1.4](../qa/uat/scale-baseline.md)（本 Spec 定稿实施时写入；草案数字见 §2，不得在套件 fixtures 另起第二套）。

## 2. 功能合同与技术方案（MVP）

### 2.1 B 档硬水位（核心 check；与方向 §4.3 同码）

| 维度 | 下限 | 计数口径（草案；终稿可微调措辞不得降低数字） |
|---|---:|---|
| 跨源发现／目录可见表 | **≥ 10,000** | 跨源物理表合计（见 OQ-1）；优先 `uat_scale_mysql_xl`（默认 12,000）；**若 XL 缺席则扩主库／等价夹具库直至 ≥10,000**（M-1） |
| 正式启用表（跨源） | **≥ 8,000** | `ktx.yaml` `enabled_tables` 全集 |
| ≥1 宽角色显式关联表 | **≥ 5,000** | `access.yaml` 测试 Role 的 `tableSelectors.names` 去重计数（**不计** `prefix`；对齐 0138） |

叠加下限（不降低 §1／§1.3）：连接／Schema／Role／Agent／Token／Wiki／Skill／审计／追踪至少满足 `target-3m`（§1.3）；**不强制**再抬 Wiki／Skill／审计／追踪（OQ-2 已裁）。

资源门禁：正式 ensure／check 跑次须 **CPU ≤ 2／RAM ≤ 4Gi**（`docker-compose.customer-stability.yml`；勿设 `UAT_T3M_RELAX_RESOURCE` 类放松）。推荐摸高 `4C/8Gi` 仅测量，不改 Helm 客户默认。

### 2.2 `--profile target-10k` 机器断言

1. 扩展 `scripts/uat/check-uat-scale-baseline.mjs`：
   - `PROFILES` 增加 `target-10k`；在 §1 之上追加 §1.4（并隐含已满足或先断言 `target-3m` 叠加面，见 Plan）。
   - 必检：发现 ≥10,000；启用 ≥8,000；宽 Role id（冻结见 Plan）显式表数 ≥5,000；资源 ≤2C／4Gi。
   - 用 `target-3m` 水位不得对 `target-10k` 退出 0。
2. 单测：profile 解析、下限常量、宽 Role ≥5k 判定、未知 profile 报错。

### 2.3 幂等 ensure 扩档

1. `ensure-scale-baseline.mjs --profile target-10k`（或 `uat:scale-baseline:ensure:target-10k`）：
   - 先确保 §1 与 §1.3 下限已满足（可调用既有 `target-3m` 链，或等价增量直灌——见 OQ-5），再增量至 §1.4。
   - 发现：优先 `UAT_SCALE_XL=1`／`uat_scale_mysql_xl`；缺席则扩主库／等价库至 ≥10k（不得静默 SKIPPED 冒充发现达标）。
   - 启用：`enabled_tables` ≥8,000。
   - Access：宽 Role id **`uat_role_wide_5k`** 显式 ≥5,000；复用 `uat_role_catalog_bound`／`uat_role_small`。
2. Marker：独立字段 `profile=target-10k`；与 `target-3m` marker **可并存**；check／ensure 判定 **只认本 profile 字段**，不要求 3m marker 存在（M-2）。已达标则跳过；`--force` 重灌；失败不写成功 marker。

### 2.4 npm／文档入口

- `uat:scale-baseline:check:target-10k`
- `uat:scale-baseline:ensure:target-10k`
- `uat:scale-baseline:seed:target-10k`（可选直连 seed）
- 更新 `scale-baseline.md` §1.4／§4；INDEX／依赖套件注明「夹具可用≠旅程 PASS」

### 2.5 与消费者／下游的关系

- REQ-0187：无本条 ensure／check 退出 0，不得打体验闸核心 PASS。
- 0162／0133／0134／0156 等：B 档复验入口挂本夹具；产品合同另账。
- 本条 SC **不**包含任何 WebUI 旅程预算或 MCP 问数性能（归各自套件／MIP）。

## 3. 导航 IA 约束

- 不增删改一级／二级菜单或页内 Tab；无 IA 确认需求。

## 4. 非目标

- 修改 WebUI／Proxy／KTX 产品运行代码。
- 用 lean／§1／`target-3m` 冒充 `target-10k`。
- 替代 REQ-0187 或消费者功能合同收口。
- ST-01／ST-05、`4C/8Gi` 自动化、多副本 HA（0139）。

## 5. 验收标准（SC）

| ID | 可打假验收条件 | 验证方式 |
|---|---|---|
| SC-01 | `check … --profile target-10k`：未知 profile 非零；已灌满隔离栈退出 **0**，打印发现／启用／宽 Role EXPECTED／ACTUAL | 单测＋隔离栈／UAT |
| SC-02 | ensure `--profile target-10k` 幂等：首跑灌满；二跑无 `--force` 跳过且 check 仍 0；`--force` 可重灌 | 隔离栈／UAT |
| SC-03 | ensure 后：发现 ≥10,000；启用 ≥8,000；存在显式授权 ≥5,000 的测试宽 Role | check 输出＋抽样 |
| SC-04 | 仅达 `target-3m`（或更低）时，`check --profile target-10k` **必须**非零 | 对抗臂／UAT |
| SC-05 | 资源门禁档记账：Lucy **CPU≤2／RAM≤4Gi**；缺证明不得主张 B 档基建就绪 | docker inspect／compose |
| SC-06 | 相关单测全绿；不破坏无 profile／mcp-perf／customer-stability／target-3m | `uat:scale-baseline:test` |
| SC-07 | 文档与 npm 入口已写明；测试台套件可跑；**不得**把本条 SC 写成 0187／消费者 UAT PASS | 文档＋INDEX |

## 6. 评审闭合项（v0.2；OQ 已裁 — 关闭 H-1）

| ID | 终稿裁定 | 修订出口／备注 |
|---|---|---|
| OQ-1 发现计数 | **跨源物理表合计**达标即可；**不强制** Hive 计入本条。允许 XL 满足发现、启用表在主连接／主库落齐 | Hive 未起 → 发现计数可不含 Hive，但合计仍须 ≥10k；不得用「Hive SKIPPED」放宽发现门槛 |
| OQ-2 Wiki／Skill／审计／追踪 | **继承 §1.3 `target-3m` 下限**，本条不强制再抬 | 若需更高 Wiki／Skill／审计档，**另开 REQ**，不阻塞本条 SC |
| OQ-3 宽 Role | 冻结 id＝`uat_role_wide_5k`；显式 `names` **≥5,000**（不计 prefix） | 带 RLS 子集 **非**本条硬门槛（可选对齐 3m 风格 ≥100，不进 SC 失败条件） |
| OQ-4 `demo:upgrade:scale` | **不**默认灌 10k；显式 `ensure --profile target-10k` 为必做入口 | 后续接线属可选增强，另任务；不挡本条收口 |
| OQ-5 与 target-3m | 可先跑 3m 链再增量；**允许**在 §1.3 下限已满足时跳过 3m marker 直灌 10k | marker **必须**独立写 `profile=target-10k`；check 10k 不依赖 3m marker 文件存在 |

## 核心流程（伪代码）

```text
ensure_target_10k(stack):
  assert containers_healthy(stack)
  ensure_global_and_or_target_3m(stack)   # 不降低既有下限
  seed_discovery_tables_until(≥10000)     # XL 或扩主库
  seed_enabled_tables_until(≥8000)
  upsert_wide_role_explicit(≥5000)        # uat_role_wide_5k
  rc = check_uat_scale_baseline(--profile target-10k)
  if rc != 0: fail_without_marker()
  write_marker(profile="target-10k")
```
