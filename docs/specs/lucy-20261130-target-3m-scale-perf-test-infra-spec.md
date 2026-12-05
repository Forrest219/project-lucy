# Target-3M 规模基线扩档与 Role 页压测夹具基建 Spec（MVP）

| 元数据 | 内容 |
|---|---|
| 文档名称 | Target-3M 规模基线扩档与 Role 页压测夹具基建 Spec（MVP） |
| 文档类型 / 版本 | Spec（测试基建功能合同）／**v1.0** |
| 日期 / 目标版本 | 2026-11-30／`—`（可调；建议与规模敏感 P0 止血项同步） |
| 功能编号 / 优先级 | **REQ-0138**／**P0**。解锁 [REQ-0131](../backlog/entries/REQ-0131-large-catalog-role-config-ui-perf.md) `UAT-PDS-08`、[P1-75](lucy-20261123-interactive-read-resilience-spec.md) 09-C／G2，以及后续 REQ-0132／0133 等对 `target-3m` 的依赖 |
| 台账号 | 无。挂常青需求池 `REQ-0138` |
| 阶段 | **S5.func** |
| 状态 | **S5.func｜功能合同已收口**／**v1.0**（2026-11-30）。SC-01–SC-06 全绿：单测 49；`check`／幂等 ensure 在 **2C／2Gi 无 RELAX** 下 exit 0（[收口](../reviews/2026-11-30-req0138-s5-closure-record.md)；[回执](../../inbox/uat-0138-task8-2c2gi-receipt.md)）。配对 [Plan](../plans/lucy-20261130-target-3m-scale-perf-test-infra-plan.md)；**≠** 消费者 UAT PASS；**≠** 可上线 |
| 授权边界 | 测试基建已收口。本条仅改测试基建脚本／文档／npm 入口，**禁止**改 WebUI／Proxy／KTX 产品运行代码 |
| 需求来源 | 委托人 2026-11-30：未来 3 个月生产水位前置为规模敏感 Spec 收口防线；收口编排路径 A（先 0138 MVP 再压测） |
| 实施主体 | `scripts/uat/check-uat-scale-baseline.mjs`、`ensure-scale-baseline*.mjs`、相关 seed 脚本、`docs/qa/uat/scale-baseline.md` §1.3 指针、`package.json` npm 入口；复用既有 large-schema／access／wiki／audit 造数 |
| 配对计划 | [`docs/plans/lucy-20261130-target-3m-scale-perf-test-infra-plan.md`](../plans/lucy-20261130-target-3m-scale-perf-test-infra-plan.md)（S5｜v1.0） |
| 测试台 | 本条**不**新立独立 UAT Suite。验收＝脚本自测＋隔离栈 ensure／check 实测；消费者套件（`UAT-SUITE-PAGE-DOM-SCALE`／`UAT-PDS-08`、`UAT-SUITE-INTERACTIVE-READ-RESILIENCE` 等）在 profile 可用后解除「缺 target-3m」BLOCKED，其自身 PASS 另账 |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.1-draft | 2026-11-30 初稿：冻结 MVP＝`--profile target-3m` 断言＋ensure 扩档（§1.3 硬水位）＋幂等 marker；明确不做 ST-01／ST-05、`4C/8Gi` 自动化、产品运行代码；配对 Plan。终稿未确权；未获开发授权。 |
| v1.0 | 2026-11-30 **终稿确权＋开发授权**（委托人明示「授权执行开发」）；OQ-1 维持追踪行硬门禁；升 S3-in-progress。同日 Task 1–8＋「授权推进 138」完成 2C／2Gi 无 RELAX 实测 → **S5 功能合同收口**。 |

## 闭口层级

- 层级：功能合同
- 本条承诺：作为测试基建（不构成产品用户面承诺），在本机／隔离 Docker 上可通过幂等 ensure 将栈灌至 [`scale-baseline.md` §1.3](../qa/uat/scale-baseline.md#13-未来-3-个月目标生产规模档target-3m归属-req-0138) 的 `target-3m` 硬水位，并用 `--profile target-3m` 机器断言复核；至少提供 1 个显式授权 **2,500–3,000** 表的测试 Role（含 ≥100 张已配行权限）及 `catalog_bound`／小 Role 对照夹具，供 Role 页 DOM 压测与读韧性混压开跑。
- 本条出口：SC-01–SC-06（§5）。
- 不在本条出口：ST-01 并发运维风暴／ST-05 四小时混压耐力编排；`4C/8Gi` 测量档自动化与 REQ-0139 触发决策；page-dom-scale 全页扩档剧本正文（PDS-08 cases 已登记）；任何 WebUI／MCP／KTX **产品**行为变更；宣称消费者套件 UAT PASS 或可上线。
- 上线关系：本条收口不表示可上线；亦不表示 REQ-0131／P1-75 已收口。

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- 本条不新增任何用户可见产品术语、菜单或页面文案。`target-3m`、profile、marker 均为测试／运维工程标识。

## 交互合同

- **不适用（已登记）**：本条无 WebUI 路由、元素或导航变更；不触发导航 IA 独立确认。消费者套件的前台交互仍以各自 Spec／cases 为准。

## 受影响画像

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向补偿 |
|---|---|---|---|---|---|
| P1 问数方 | — | 在线问数主路径不被本条改动 | ＝ | 零产品代码 | — |
| P2 治理方 | 大 Role 压测夹具缺失，功能合同无法取证 | 具备可重复的 3,200 表／宽 Role 夹具，可开真实前台压测 | ↑ | SC-03／SC-04 | — |
| P3 运维方 | 规模敏感 UAT 缺统一 `target-3m` 断言／ensure | 一条命令 ensure＋check；与 §1／§1.1／§1.2 同族、不另起 SOT | ↑ | SC-01／SC-02／SC-05 | ensure 耗时长：须可 `--force`／marker 跳过；失败须非零退出并打印缺口项 |
| P4 管理层 | — | 不改概览／报表产品面 | ＝ | — | — |

## 第一性原理检查（主路径可用性优先）

| # | 问题 | 回答 |
|---|---|---|
| 1 | 最终用户原主任务是否仍可完成？ | 是。本条只扩展 opt-in 规模档；默认 lean demo 模板不变 |
| 2 | 拒绝／门禁是否有同部署逃生？ | `target-3m` 为显式 profile；未灌档的日常开发继续用 lean／§1 scale |
| 3 | 验收是否同时覆盖约束与合法成交？ | 是。SC 同时要求「水位达标」与「消费者套件不再因缺档 BLOCKED」；消费者功能 PASS 另账 |
| 4 | 是否避免宿主缺席写成 BLOCKED 冒充收口？ | 是。本条自身以 ensure／check 实测收口；禁止用文档宣称代替脚本退出码 0 |

## 1. 问题定义

| # | 现状 | 影响 |
|---|---|---|
| G1 | `check-uat-scale-baseline.mjs` 仅支持 `mcp-perf`／`customer-stability`，**无** `target-3m` | `UAT-PDS-08` 等依赖自动断言的用例只能手核或 BLOCKED |
| G2 | `ensure-scale-baseline.mjs` 只灌 §1 全局档（约 2,000 表等） | 达不到 §1.3 的 3,200 表／200 RLS／宽 Role／1,500 Token |
| G3 | REQ-0131 Task 1–4 与 P1-75 X3–X5 已落地，但压力 UAT 无法开跑 | 功能合同收口卡在测试基建，而非产品代码 |

水位数字与核验口径的**唯一 SOT**仍是 [`docs/qa/uat/scale-baseline.md` §1.3](../qa/uat/scale-baseline.md#13-未来-3-个月目标生产规模档target-3m归属-req-0138)；本 Spec 不另起第二套下限。

## 2. 功能合同与技术方案（MVP）

### 2.1 `--profile target-3m` 机器断言

1. 扩展 `scripts/uat/check-uat-scale-baseline.mjs`：
   - `PROFILES` 增加 `target-3m`；`--profile target-3m` 在 §1 基线之上**追加** §1.3 断言（不降低任何既有下限）。
   - 必检维度（与 §1.3 同码）：连接 ≥12／Schema ≥40；启用表 ≥3,200；RLS 受保护表 ≥200；Role ≥200／Agent ≥500／Token ≥1,500；Wiki ≥500／Skill ≥120；审计行 ≥1,000,000；追踪行 ≥550,000（若环境无法构造追踪存量，须在跑次元数据标明并经本条 OQ 裁定，**不得静默跳过硬表／RLS／宽 Role**）。
   - **宽 Role 夹具断言（冻结）**：至少 1 个可解析测试 Role，其显式授权表数 ∈ **[2500, 3000]**；另须可探测 `catalog_bound` 对照 Role 与 10–50 表小 Role 标识（命名约定写入 Plan／seed 常量）。
   - 资源门禁档：断言或跑次前置记录 Lucy 容器 `CPU ≤ 2`／`RAM ≤ 2Gi`（与既有 customer-stability／隔离栈口径一致）；不在本 MVP 内自动化切换 `4C/8Gi`。
2. 单测：为 profile 解析、下限常量与宽 Role 计数判定补 `node --test` 用例（对齐既有 `check-uat-scale-baseline.test.mjs`／customer-stability 测法）。

### 2.2 幂等 ensure 扩档

1. 扩展 `ensure-scale-baseline.mjs`（或等价入口）支持 `--profile target-3m`：
   - 先确保 §1 全局档达标（复用现有 seed 链），再执行 **增量** 扩档步骤直至 §1.3 硬水位。
   - 表数：在现有 MySQL／可选 Hive large-schema 之上补到跨源启用表 ≥3,200（优先扩展 `seed-large-schema-fixtures`／customer-stability 式连接补齐，避免第二套表命名体系）。
   - Access：扩展 `seed-scale-access`（或并列 seed）生成 ≥200 RLS 表策略覆盖、宽权限 Role（2,500–3,000 表，其中 ≥100 带行权限模板／策略）、`catalog_bound` 与小 Role；Token 总量 ≥1,500（可提高每 Agent token 数或 Agent 数，须仍满足 §1 Agent 下限）。
   - Wiki／Skill／审计：抬到 §1.3 下限（Wiki ≥500／Skill ≥120／审计 ≥1e6）；追踪行按 OQ-1。
2. Marker：写入独立或带 `profile=target-3m` 字段的卷内 marker；已达标且 marker 匹配则跳过；`--force` 强制重灌。
3. 失败：任一项复核失败 → 非零退出，stdout／stderr 打印 EXPECTED／ACTUAL 缺口，**禁止**写成功 marker。

### 2.3 npm／文档入口

1. `package.json` 增加或扩展入口，例如：
   - `uat:scale-baseline:check:target-3m` → `check … --profile target-3m`
   - `uat:scale-baseline:ensure` 接受 `--profile target-3m`（或并列 `uat:scale-baseline:ensure:target-3m`）
2. 更新 `scale-baseline.md` §4：写明 target-3m ensure／check 命令；§1.3 旁注「机器断言已属 REQ-0138 MVP」。
3. **可选（非 MVP 门禁）**：`demo:upgrade:scale` 接线 `--profile target-3m`；未接线时不得宣称 upgrade 默认灌满 3m。

### 2.4 与消费者套件的关系

- `UAT-PDS-08`／IRR 09-C 等：本条交付后，其「缺 target-3m」BLOCKED 条件解除；**套件 PASS 仍须各自真实压力跑次**。
- 本条 SC **不**包含 PDS-08 的 templates\*／DOM／Long Task 硬门禁（归 REQ-0131）。

## 3. 导航 IA 约束

- 不增删改一级／二级菜单或页内 Tab；无 IA 确认需求。

## 4. 非目标

- ST-01／ST-05 编排与 P1-78／P1-79 题组接线（可留后续切片）。
- `4C/8Gi` 测量档自动化、REQ-0139 触发。
- 修改产品运行代码或 KTX。
- 用 lean／§1（2,000 表）水位冒充 `target-3m`。
- 替代消费者功能合同收口。

## 5. 验收标准（SC）

| ID | 可打假验收条件 | 验证方式 |
|---|---|---|
| SC-01 | `node scripts/uat/check-uat-scale-baseline.mjs --profile target-3m` 在未知 profile 时报错退出；在已灌满隔离栈上退出码 **0**，并打印 §1.3 各硬项 EXPECTED／ACTUAL | 脚本自测＋隔离栈实测 |
| SC-02 | `ensure … --profile target-3m`（或等价）幂等：首跑灌满；二跑（无 `--force`）跳过且 check 仍 0；`--force` 可重灌 | 隔离栈实测 |
| SC-03 | ensure 后：启用表 ≥3,200；RLS ≥200；存在授权表数 ∈[2500,3000] 的测试 Role；可解析 `catalog_bound` 与 10–50 表小 Role | check 输出＋access／enabled_tables 抽样 |
| SC-04 | 资源门禁档记账：跑次／前置证明 Lucy **CPU≤2／RAM≤2Gi**；本 MVP 不要求自动改 compose 档，但缺证明不得主张消费者规模收口就绪 | compose／docker inspect 取证 |
| SC-05 | 相关单测（profile 解析、下限、宽 Role 判定、ensure marker 决策）`node --test` 全绿；不破坏既有无 profile／mcp-perf／customer-stability 行为 | CI／本地 `uat:scale-baseline:test` 等 |
| SC-06 | 文档与 npm 入口已写明命令；`UAT-PDS-08`／依赖套件 INDEX 或 suite 说明可改为「夹具可用，待跑」——**仍不得**把本条 SC 写成消费者 UAT PASS | 文档 diff＋INDEX 指针 |

## 6. 评审闭合项（v0.1-draft）

| ID | 裁定 |
|---|---|
| OQ-1 追踪行 ≥550,000 | **默认必检**。若本机 Docker 构造成本过高，须委托人在终稿确权前显式裁为「MVP 可 SKIPPED＋跑次标注」，否则保持硬门禁 |
| OQ-2 `demo:upgrade:scale` 默认是否灌 3m | **MVP 不强制**；ensure 显式 profile 为必做；upgrade 接线列为可选后续 |
| OQ-3 宽 Role 命名 | Plan 冻结稳定 id（如 `uat_role_wide_3k`／`uat_role_catalog_bound`／`uat_role_small`）；断言按 id 或标注字段解析 |
| OQ-4 全量 backlog（ST-01／ST-05／双档测绘） | **本 Spec 仅 MVP**；其余保留在需求池正文，另立切片或升版 |

## 核心流程（伪代码）

```text
ensure_target_3m(stack):
  assert containers_healthy(stack)
  ensure_global_scale_§1(stack)                 # existing ensure chain
  seed_extra_tables_and_connections_until(≥3200 enabled, ≥12 conn, ≥40 schema)
  seed_access_rls_and_wide_roles(rls≥200, wide_role_tables∈[2500,3000], catalog_bound, small)
  raise_wiki_skills_audit_to_§1_3()
  rc = check_uat_scale_baseline(--profile target-3m)
  if rc != 0: fail_without_marker()
  write_marker(profile="target-3m")
```
