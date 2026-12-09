# REQ-0221／0222 一期补齐 + 双套完整 UAT

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0221／0222 一期补齐与完整 UAT 执行计划 |
| 文档类型 | Checklist |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-10 |
| 撰写人 | Cursor Auto |
| 委托人 | xingchen |
| 基于材料 | 产品 Plan／Spec v0.4；Day-0 证据 `inbox/day0-0221-0222-20261209-235133/`；分支 `day0/req-0221-0222` @ `2e2dd002` |
| 适用范围 | 一期剩余实现 → 两套完整 UAT；**≠ 功能合同收口 ≠ 可上线**；二期 `require` 不在范围；未经另行授权不合主线 |
| 输出位置 | `docs/superpowers/plans/2026-12-10-req0221-0222-phase1-complete-and-uat.md` |

**Goal:** 补齐 REQ-0221 Task 2–4 与 REQ-0222 Task 3–4（一期），再在隔离 lab 上跑通两套完整 UAT 并回写测试台。

**Architecture:** 继续在合成分支 `day0/req-0221-0222`（worktree `.worktrees/day0-0221-0222`）上串行合入：先完成 `batchHint`／指导／兼容（0221），再叠加 `partition_guard`＋`partitionScan`（0222，冻结顺序依赖 0221）。验证栈复用 `lucy-doris-sim`＋`project-lucy:day0-0221-0222` 演进标签；纯 MCP，无浏览器。

**Tech Stack:** Lucy WebUI server（TypeScript）、MCP Proxy、vitest、本机 OrbStack Docker、Doris 2.0.14 Hive 外部表夹具、可选 `ksxc`。

## Global Constraints

- 开发授权已有；**不合主线**除非委托人另发合入授权。
- 0222 **一期仅 `off`／`warn`**；`require` 禁止实现与验收。
- fail-closed／不 fail-open；无自动恢复；禁止 `--fresh`／`down -v`／误删 `debug-main`／改写 `project-lucy:demo`。
- host-native 重建：`DOCKER_HOST=OrbStack sock`、`BUILDX_BUILDER=default`（禁 `lucy-builder`／`lucy-amd64`）。
- lab 端口：**WebUI `55178`、MCP `57883`**（`57882` 被 `lucy-demo` 占用）；`LUCY_PUBLIC_MCP_URL` 同步。
- 套件纪律：任一必做 FAIL／BLOCKED → 整套不得 PASS／PASS WITH GAP。
- T-H 高分区基数：按产品 Plan 冻结，仅空分区目录；若基建未齐，该臂如实 BLOCKED（不得用少分区冒充）。
- Iceberg／Hudi／Paimon 样本：一期 UAT 记 NOT RUN（Spec D1），不改为已覆盖。

### 已完成基线（勿重做）

| 项 | 状态 |
|---|---|
| 0221 Task 1 `rowCap` | 已合入 `3eb4ff93`；Day-0 SC01／SC03 PASS |
| 0222 Task 1–2 白名单＋`partition_keys` 预览 | 已合入 `a3e4420b`／`437ac65e`；Day-0 `detail_dt` PASS |
| Day-0 证据 | `inbox/day0-0221-0222-20261209-235133/DAY0-EVIDENCE.md` |

### 文件地图（剩余）

| 区域 | 主要文件 |
|---|---|
| 0221 batchHint | `webui/server/proxy/row-cap-disclosure.ts`、`answer-verifiability.ts`、`mcp-proxy.ts`、`detail-grain.ts`、对应 `__tests__/` |
| 0221 指导 | `webui/config/data-qa-instructions.md`、`mcp-proxy.ts`（`staticCoreRuleLines`）、`webui/docs/09-lucy-r1-mcp-tool-contract.md`、`docs/user-guide/mcp-reference.html`、`data-qa-instructions-contract.test.ts` |
| 0222 模式入口 | 连接私有键 `partition_guard`；管理员 API + `withKtxYamlWriteLock` + `bumpDisplayGeneration(["D","P"])`（OQ-5 冻结） |
| 0222 披露 | `answer-verifiability.ts`（`partitionScan`）、`mcp-proxy.ts`（`originalUserFilters` 判定）、目录投影 D10 |
| UAT | `docs/qa/uat/suites/mcp-row-cap-disclosure/`、`doris-external-hive-partition-guard/`（补 `runs/`）；`INDEX.md`／`e2e-ledger.md` 回写 |

---

## Task A — REQ-0221 Task 2：`batchHint`（TDD）

**覆盖 SC：** SC-04；SC-06 负控（`composite_key`／无键）；与 Day-0 `rowCap` 共存。

- [ ] A1. 扩展 `row-cap-disclosure` 类型：Full 载荷允许可选 `batchHint`／`batchHintUnavailable`（解除 Task1 的 `never` 预留）。
- [ ] A2. 先写失败 vitest：`grainOrigin==="manifest_pk"` 且单列 → 有 `batchHint`；治理 grain／overlay 单列 → `batchHintUnavailable="key_not_declared_primary"`；复合键 → `"composite_key"`；聚合／无键 → 无 hint；标识符超长 → `"identifier_too_long"`。
- [ ] A3. 实现 hint 生成：字段必须来源限定名、可见且可过滤；游标值取上页末行原值；文案口径「从首屏升序重新开始」（冻结 OQ）。
- [ ] A4. 接线 `mcp-proxy`：仅明细成功路径注入；失败仍 fail-soft 为 `{mayHaveMore:null}`，不拖垮成交。
- [ ] A5. 跑定向 vitest + `tsc`；host 复验 5 页＋空终止页主键对账脚本（oracle 独立算，不抄接口）。

**验证：** vitest 绿；纯 MCP 游标 5+1 页与 oracle 一致。

---

## Task B — REQ-0221 Task 3：运行时指导与文档

**覆盖 SC：** SC-05、SC-08。

- [ ] B1. 同批改 `data-qa-instructions.md` 与 `staticCoreRuleLines`（触顶不得称完整；单列 pk 游标；跨分区汇总／去重／Top-N 保留原查询；预算约束）。
- [ ] B2. 同步 `09-lucy-r1-mcp-tool-contract.md`；`mcp-reference.html` **新增** answer_verifiability／rowCap 小节。
- [ ] B3. 补／扩 `data-qa-instructions-contract.test.ts`；候选镜像上捕获 `initialize.result.instructions`（完整／基础／回退）。
- [ ] B4. 确认 `CLAUDE.md` 无数据问答正文回归。
- [ ] B5. `ksxc` 行为：新指导下 3 次内不把截断当完整（RCD-05）；`ksxc` 不可用则该用例 BLOCKED，另报纯 MCP 子集——**不得脚本冒充载体**。

**验证：** initialize 文本含新指导；合同测绿。

---

## Task C — REQ-0221 Task 4：兼容、背压、回归

**覆盖 SC：** SC-07、SC-09（及 Task1 已覆盖的 SC-01–03／06 回归）。

- [ ] C1. 跑 `scripts/smoke/lucy-r1-mcp-contract-smoke.mjs` 必过项；REQ-0205 已知失败原样记录。
- [ ] C2. 宽行临界 P-W：上游 body 阈值两侧行为与基线错误合同一致；减小 `limit` 可重试。
- [ ] C3. 逻辑字段体积：单载体 ≤600、三载体 ≤1800 字节断言（与 Spec／既有测对齐）。
- [ ] C4. `tools/list` 与基线无差异；旧解析脚本容忍未知可选字段。

**验证：** smoke／安全回归命令输出落盘。

---

## Task D — REQ-0222 Task 3：`off`／`warn`＋`partitionScan`

**前置：** Task A–C 已合入同分支（冻结：`partitionScan` 叠在 `rowCap`／AV 块上）。

**覆盖 SC：** SC-05、SC-06、SC-07、D10。

- [ ] D1. 连接级私有键 `partition_guard: off|warn`（缺省／非法＝`off`）；管理员专用 API 写入（`withKtxYamlWriteLock` + `bumpDisplayGeneration(["D","P"])`）；不进导航／无 WebUI 控件。
- [ ] D2. 开工核对：KTX 对未知连接键容忍度 + 仓库既有私有连接设置先例；冲突则**停手回报**，不硬写。
- [ ] D3. 判定输入＝注入前 `originalUserFilters`；保守规则按 Spec SC-07（`or`／表达式／别名／segments／空 IN／多级／多来源最弱 → `unknown`；顶层合取比较 → `filtered`）。
- [ ] D4. AV 可选字段 `partitionScan` 三载体投影；`off` 无块；`warn` 下 `unfiltered`／`filtered`／`unknown`；不回显过滤值／分区取值；限权身份只给 `status`。
- [ ] D5. D10：mysql 类型连接目录投影裁剪；`lucy_catalog`／缓存臂回归。
- [ ] D6. **禁止**任何新增拒绝（一期零新增拒绝）。

**验证：** 定向 vitest；Day-0 级 MCP：`off` 同请求无块；`warn` 带／不带 `dt` 披露正确且成交。

---

## Task E — REQ-0222 Task 4：零退化与文档

**覆盖 SC：** SC-08、SC-09、SC-10。

- [ ] E1. 安全回归 + Hive 直连回归全绿。
- [ ] E2. 上游调用次数：`warn` 与基线 B 同请求次数相等（独立语句日志 L）。
- [ ] E3. 文档：支持矩阵 §4.2 备注、`09-lucy-r1-mcp-tool-contract.md`、数据源手册；明写二期边界与 11 月 Spike 承接；**不写组合 verified**。
- [ ] E4. `lint:spec-docs`／`lint:terminology`／相关静态门禁。

**验证：** 命令输出 + 文档 diff 可复核。

---

## Task F — Lab 夹具补齐（UAT 前置）

Day-0 已暴露：`detail_dt_hh`／`dim_plain` DESCRIBE missing；完整 UAT 缺则整套 BLOCKED。

- [ ] F1. 核对 Doris／Hive 夹具：T-1 四分区 500／1k／5k／20k；T-2 两级＋特殊字符；T-0 非分区；T-E 空分区；P-A 已发布单列 `pk=id`。
- [ ] F2. 补 P-C 复合键源、P-N 无键源、行策略 R、ID-G integration 令牌、ID-V 限权身份（按套件表）。
- [ ] F3. 基线镜像 B：保留改前／对照标签（可用 `req0232-lab-pre-day0-*` 或显式 `project-lucy:uat-0221-0222-baseline`）；候选＝重建后的 day0／uat 标签。
- [ ] F4. T-H：按冻结数量建空分区目录；做不到则 PGD-04 高基数臂 BLOCKED 并写明。
- [ ] F5. Oracle O：库直查脚本（行数／有序主键切片），不取自被测 MCP。
- [ ] F6. 重建候选镜像（default builder + 端口 55178／57883），验后：镜像 ID、healthy、health 真实 ready、卷保留、主机／镜像文件一致性。

**验证：** R0 清单全绿后方可开正式用例。

---

## Task G — 完整 UAT 执行与回写

顺序（套件正文）：

**0221：** R0 → RCD-01…04／06 Day-0 部分 → RCD-08 → RCD-05 → RCD-07 → RCD-09  
**0222：** R0 → PGD-01／02／05／06 Day-0 → PGD-03／07／08／09／10 → PGD-04（第二梯队）

- [ ] G1. 建跑次目录：`docs/qa/uat/suites/mcp-row-cap-disclosure/runs/2026-12-10-<id>/` 与 `doris-external-hive-partition-guard/runs/2026-12-10-<id>/`（report + evidence）。
- [ ] G2. 逐用例全真 MCP／管理 API 执行；即时计时；FAIL／BLOCKED 保留原因，不放宽判据。
- [ ] G3. 两套均无必做 FAIL／BLOCKED 时才可写 **PASS**；否则保持 FAIL／BLOCKED（禁止 PASS WITH GAP）。
- [ ] G4. 回写：`suite.md` 结果行、`docs/qa/uat/INDEX.md`、`docs/governance/e2e-ledger.md`；常青池阶段码仅按 DEVELOPMENT 镜像（UAT PASS ≠ 合同收口，不擅自升 S4）。
- [ ] G5. 交付摘要：WebUI／MCP 实址、镜像 ID、gitSha、两套判定、缺口列表。

---

## 执行节奏建议

```text
A (batchHint) → B (instructions) → C (compat)
        ↓
D (partition_guard + partitionScan) → E (docs/regression)
        ↓
F (fixtures + rebuild) → G (full UAT + INDEX)
```

每完成 A／B／C／D／E 各做一次：**定向 vitest + 最小 Docker 烟测**；F 后再 G。大任务可用 Builder／Tester 分派；合入主线另等授权。

## 明确不在本计划

- 0222 二期 `require`
- 合入 `main`／发版／客户出包
- 恢复本机缺失的 `project-lucy:debug-main`（另单；Day-0 已记 GAP）
- 用 CR／单测冒充 UAT PASS
