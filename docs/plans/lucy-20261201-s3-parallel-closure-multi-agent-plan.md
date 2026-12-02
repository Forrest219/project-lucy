# S3 开发中批次收口 · 多 Agent 并行执行计划

| 元数据 | 内容 |
|---|---|
| 文档名称 | S3 开发中批次收口 · 多 Agent 并行执行计划 |
| 文档类型 | Plan（多 Agent 编排计划） |
| 版本 | v1.1 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Claude（kscc CLI） |
| 委托人 | xingchen |
| 基于材料 | 6 条 S3 需求的 Spec／配对 Plan（REQ-030-099／100／096／098、REQ-0141、REQ-0145）＋ 2026-12-01 探查报告（各 Plan 未完成项与环境触碰面盘点）＋ 委托人 2026-12-01 评审意见六条 |
| 适用范围 | 0.35 全部 S3（开发授权已获得／实现进行中）Spec 的批次化并行收口；每批次末 coder review 通过后推进下一批次 |
| 输出位置 | docs/plans/lucy-20261201-s3-parallel-closure-multi-agent-plan.md |
| 状态 | S3 批次编排定稿（v1.1，含委托人评审六条修订）。Wave 1 已过 Review Gate R1；Wave 2 及以后待各批次完成 |
| 授权边界 | 见下节「授权边界」 |
| 验收 | 各 Wave 末 Review Gate（R1–R3）PASS；Wave 4 汇总收口＝SC 逐条挂证＋`lint:spec-docs`／`lint:inventory-stage`／`check-e2e-ledger` 全绿 |

**Goal:** 将当前全部 7 份 S3 Spec（对应 6 条需求）的剩余未完成项按 4 个 Wave 并行推进完成；每个 Wave 结束执行 coder review，PASS 后放行下一 Wave；各条按各自 SC 达成情况推进阶段码与收口材料，全程遵守「≠ 功能合同收口；≠ UAT PASS；≠ 可上线」登记纪律。

> **v1.1 修订（2026-12-01，依委托人评审六条）**：新增 W1-E（REQ-0141 实现＋注入器轨）；W1-B 重写为 09-A/09-B＋X6 准备、X0 非作者复核移入 R1 门禁；补 G-SOAK／G-Task7 门与 W2-A 跑次顺序（SOAK → 同 runId LONG_FOLLOW）；新增「不可收口出口」；W3-A 显式绑定 P1-75 候选 A＝G1/G2 已封存；补墙钟／工程容量与并行轨路径互斥表；登记 P1-75 Spec 头部现值滞后。

## 开工前置

各轨开跑前置＝批次编排表中该轨的「任务」列所含前置（含 G-P79／G-SOAK／G-Task7 显式确认点与 W2-B 以 W1-B 就绪清单为前置等备注约束）＋共同冻结基线＋并行轨路径互斥表登记的触碰面不冲突。

## 授权边界

- 委托人 2026-12-01 授权：针对 S3 制定多 Agent 并行完成 task，每批次完成后 coder review，再推进下一批次；同日评审六条修订意见并入本 v1.1。
- **≠ git push**；**≠ 可上线**；REQ-0141 的发布候选与现场拓扑取证不在本轮范围（其 Spec 明示不在授权内）。
- **G-P79 显式确认点**：P1-79（REQ-030-100）Spec／Plan 一致登记「真实跑次与 UAT 执行仍未授权」。本计划将其排在 Wave 2，开跑前须委托人对当次跑次单独点头，不因本计划授权而默认放行。
- **G-SOAK 显式确认点**：P1-78 的 SOAK 此前由委托人明示暂缓（NOT RUN）。Wave 2 恢复执行 SOAK 前须委托人单独确认。
- **G-Task7 显式确认点**：P1-78 Task 7 ③（SC-01–SC-15 逐条挂证）④（实现 CR 与证据审计）进入 Wave 4 前须委托人确认审计口径（Reviewer 人选／是否引入 Codex 终审）。
- 各条不改彼此 Spec 的授权范围；REQ-0145 不改导航（navigation.ts 与 06-navigation-ia.md 不动）。

## 批次编排

分批依据＝代码触碰面互斥＋Docker 环境分时，而非需求编号顺序。

### 并行轨路径互斥表（同树并行的护栏；冲突即转 worktree）

| 轨 | 代码／文件触碰面 | 与其他轨的互斥声明 |
|---|---|---|
| W1-A | `scripts/e2e/**`、`scripts/uat/**`（P1-78 测试面） | 独占；不碰 webui／产品代码 |
| W1-B | 无代码；`docs/reviews/`＋`qa/uat/suites/interactive-read-resilience/**` 跑次记录 | 只新增记录文件 |
| W1-C | `webui` 5 个 admin 页面＋对应 admin 名单接口（`/admin/agents|tokens|roles|row-policies|ops-steps`） | 独占这些文件；不碰 P1-75 banner 代码、不碰导航 |
| W1-D | 仅 `docs/reviews/2026-12-01-req0141-param-freeze-record.md` 单文件 | 单文件独占 |
| W1-E | REQ-0141 服务端角色保存／探针／恢复相关代码＋隔离测试注入器 | 独占 REQ-0141 相关文件；不碰 W1-C 的 admin 接口；不碰 W1-A 的 scripts 测试面 |

### Wave 1（并行 5 轨）

| 轨 | 需求 | 任务 | 验证方式 | 触碰面 |
|---|---|---|---|---|
| W1-A | REQ-030-099（P1-78） | oracle 非 exact kind 实现（修复 LONG_FOLLOW pilot FAIL 根因之一）＋配套单测 | `node --test` 相关测试文件全绿；非 exact kind 新增单测 | 仅测试基建（scripts/e2e／uat），不改产品代码、不碰 WebUI |
| W1-B | REQ-030-096（P1-75） | ① X2 的 09-A／09-B 实测跑次；② 为 X6 做准备：宿主隔离预检、09-F 改前臂材料就绪（依 `09f-prechange-arm-rerun.md`）、负载判别力预检 | 跑次入 `qa/uat/suites/interactive-read-resilience/runs/`；X6 就绪清单落盘 | 不改代码；自有隔离 Docker（2C／2GiB） |
| W1-C | REQ-0145 | 实施顺序 1–6 运行代码（五个名单接口加页码、行权限当前页编译、运维步骤截断后切页、响应压缩、首屏并行、前台只画当前页） | `lint:design-system`、既有单测、构建通过 | 5 个 admin 页面＋对应服务端名单接口；不动导航；不动 P1-75 已落地 banner 代码 |
| W1-D | REQ-0141 | 文末四项参数冻结记录（新鲜窗／宽限值、独立上游确认数据源、改前基线压力阈值、诊断环容量） | 冻结记录落盘 `docs/reviews/2026-12-01-req0141-param-freeze-record.md`，逐项给出建议值＋合同对照依据 | 纯读＋写一份文档，不改运行代码 |
| W1-E | REQ-0141 | 实现＋注入器轨：补齐 RSR-01／02／04／05／06 开跑前置——故障注入器（隔离测试进程启用）、独立保存 API 分段验证面、诊断读面按 W1-D 冻结值落地 | 既有单测 72 项＋集成 21 项维持全绿；新增面补单测；write_pending 503-vs-200 分歧按 REQ-0132 合同补验响应头／等待体／授权不泄漏／释放恢复 | 服务端角色保存／探针／恢复代码；不碰 W1-C 文件 |

**Review Gate R1**：Reviewer（＝非作者）承担 ① 对 W1-A–E 的 diff／证据做结构化审查；② **X0 矩阵非作者复核对账**（对照附录 A 与代码 503 出口，通过后 P1-75 方可宣称 X1 对账完成）。记录落 `docs/reviews/2026-12-01-s3-wave1-coder-review.md`；BLOCK 项回对应 Builder 修复后复检；PASS 后开 Wave 2。

### Wave 2（环境重轨；墙钟 ≥2 天）

| 轨 | 需求 | 任务 | 验证方式 | 备注 |
|---|---|---|---|---|
| W2-A | REQ-030-099（P1-78） | 顺序：**SOAK（G-SOAK 确认后）→ 同 runId LONG_FOLLOW 正式跑次**（免重播种）→ 两次无人值守每日跑次（第二次引用第一次已接受基线） | UAT-MIP 套件＋双泳道台账＋`LATEST.json` | lucy-mip-uat 隔离栈独占；A 轨内串行；**墙钟 ≥2 夜**（无人值守跑次按每日 workflow 节奏） |
| W2-A2 | REQ-030-100（P1-79） | 长追问题组真实跑次（经 P1-78 LONG_FOLLOW 泳道） | SC-01–SC-06 逐条挂证（**挂消费方证据**，复用 W2-A 的 runId 与台账，不另起冲突重栈） | **G-P79 确认后**方可开跑 |
| W2-B | REQ-030-096（P1-75） | X6 全矩阵混压 UAT：09-F 改前臂先重跑（负载判别力），再跑降级关闭臂／开启臂＋10-D／10-E＋10-J | UAT-READ-RES-09／10 入 runs 并登记 INDEX | 自有隔离栈；与 W2-A 错峰；W1-B 就绪清单为前置 |
| W2-C | REQ-0145 | 本机 Docker 规模档（≥500 Agent／1500 Token／200 角色／2000+ 授权表）跑 SC-01–SC-08／ALP-01–08 | 测试台 `UAT-SUITE-ADMIN-LIST-FIRST-PAGE` | lean／腾讯云小数据不算通过 |

**Review Gate R2**：同 R1 协议，记录落 `docs/reviews/2026-12-01-s3-wave2-coder-review.md`。

### Wave 3（依赖前两 Wave 收敛）

| 轨 | 需求 | 任务 | 验证方式 | 依赖 |
|---|---|---|---|---|
| W3-A | REQ-030-098（P1-77） | live／PERF／MIX 三路证据：live 双宿主跑 `UAT-CTX-DEFAULT-R0/01–06`；PERF 复算三类题耗时对照；MIX 在 G2 50 路叠加实际上下文调用 | UAT-SUITE-CONTEXT-CONTENT 跑次＋判定器 | **硬前置：P1-75 候选 A＝G1／G2 已封存**（即 W2-B PASS 且 G1/G2 封存后）；PERF／MIX 复用 Wave 2 环境与候选镜像；MIX 门槛沿用 P1-75 |
| W3-B | REQ-0141 | UAT-SUITE-ROLE-SAVE-RESILIENCE（RSR-01–06）：旧版/改后对照、自然臂＋单变量故障臂、前台浏览器记录、独立保存 API 分段、引用 P1-78 对应 MCP 档跑次 | 测试台 suite／cases／runs＋INDEX | W1-D 四项参数已冻结＋W1-E 注入器就绪 |
| W3-C | REQ-0145 | 真实前台浏览器 1920×1080 逐 E 项断言（E1–E40）＋收口材料备料 | E 项记录＋`lint:design-system` | W2-C 已过 |

**Review Gate R3**：同 R1 协议，记录落 `docs/reviews/2026-12-01-s3-wave3-coder-review.md`。

### Wave 4（汇总收口，串行；G-Task7 确认后）

- 各条 SC 逐条挂证、实现 CR 与证据审计（P1-78 Task 7 ③④）。
- 收口记录草稿、Spec／Plan／常青需求池阶段码镜像推进（仅在各自收口瞬间改终态码；不足收口的如实保留 S3／S4 并写明缺口）。
- P1-75 Spec 头部现值修正：登记其状态行滞后于实际进度（X2 报告已入库），随本 Wave 一并按现值改写，避免中途多手改 Spec。
- `lint:spec-docs`、`lint:inventory-stage`、`node scripts/uat/check-e2e-ledger.mjs` 全量过一遍。

## 验收

验收＝每 Wave 末 Review Gate（R1–R3，记录落对应 `docs/reviews/` 文件）PASS 后放行下一 Wave；Wave 4 汇总收口按「Wave 4」节执行（SC 逐条挂证、实现 CR 与证据审计、三 lint 命令全绿、Spec／Plan／需求池阶段码镜像推进）。

## 不可收口出口（墙钟／波动）

- **宿主模型波动／墙钟不可得**（如宿主限流、额度耗尽、连续两夜无人值守跑次被环境干扰作废）时：**不强凑收口**。已达成项照常逐条挂证；未达成项如实保留 S3 并在 Spec 状态行写明缺口与归因（沿用 P1-78 既有的环境干扰归因口径），转为下一批次待办。
- oracle 机检（判定器/校验器）属纯代码工作，不受墙钟影响；其工程容量按 W1-A 单轨排期，若与 W1-E 撞人手，优先 W1-A（它挡 Wave 2 全链）。
- 任何轨不得以「重跑洗白」替代失败归因；FAIL 项按证据归因后才能决定重跑或登记缺口。

## 完成定义

- 每个 Wave 的 Track 勾选完整；三次 Review Gate 记录落盘且无未决 BLOCK。
- 各 Spec 状态行更新为与证据一致的现值；不越权宣称收口／可上线。

## 风险与对策

| 风险 | 对策 |
|---|---|
| mip-uat 隔离栈曾有三次被环境干扰作废史 | SOAK→LONG_FOLLOW 同 runId 免重播种；W2-A 与 W2-B 使用不同栈并错峰预约；跑次前先做宿主隔离检查 |
| Docker Desktop 本机多栈并发争抢 | 同一时刻至多一个重栈在跑；W1 各轨避免同时起栈（W1-B 起栈前预检） |
| REQ-0145 与 P1-75 都触角色／Agent 页 | P1-75 剩余工作为验证（无代码改动），REQ-0145 独占改页；R1 复核确认无漂移 |
| P1-79 真实跑次授权边界 | G-P79 显式确认点，不默认放行 |
| SOAK／Task 7 审计授权边界 | G-SOAK／G-Task7 显式确认点 |
| 宿主模型波动导致 LONG_REPEAT／性能判定失真 | 沿用 P1-78 已登记的宿主额度与波动归因口径，FAIL 项按证据归因而非直接重跑洗白；触发「不可收口出口」时如实登记 |
| 同树并行文件冲突 | 按「并行轨路径互斥表」执行；发现实际触碰面重叠即转 worktree 隔离 |

## 非目标

- 不宣称任何条目可上线；不 push；不出客户 amd64 包。
- 不开发 S1／S2 阶段的新条目（REQ-0128／0120／0121 等）。
- 不做 REQ-0141 发布候选与现场拓扑取证。
