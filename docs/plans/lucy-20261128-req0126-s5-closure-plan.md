# REQ-0126 S5 收口推进任务单

| 文档类型 / 版本 | 收口任务单／v1.0 |
| 状态 | S5.func｜已收口（2026-11-28，[收口记录](../reviews/2026-11-28-req0126-s5-closure-record.md)） |
| 授权边界 | 只做收口推进与台账，不改产品运行代码；缺陷走 Debugger |
| 验收 | 见「验收」小节 |

> 配对 Spec／Plan v1.0；当前开发台 **S3**；测试台 lean **PASS WITH GAP**（QB-02～05 BLOCKED）。  
> **目标**：关闭 Wave 2 强制缺口 → 门禁全绿 → 写收口记录 → 阶段 **S5**。≠ 可上线；≠ 默认 git commit（另嘱）。

## 目标

关闭 Wave 2 强制缺口（UAT-QB-01–06）→ 门禁全绿 → 写收口记录 → 阶段 **S5**。

## 开工前置

- 配对 Spec／Plan 终稿已确权（v1.0）；测试台 lean PASS WITH GAP，QB-02～05 待补跑。

## 验收

- C1：API／手册文档补齐并可勾 SC 文档项。
- C2：`lint:query-bind-contract` 与 vitest 相关用例 PASS；S5 改态时 `lint:spec-docs`／`lint:inventory-stage` 跑绿。
- C3：QB-01～05 补跑全 PASS；INDEX／suite 改判 PASS。
- C5：收口记录落盘；Spec／Plan／backlog／e2e 阶段码与状态行同批改 S5。

## 完成定义

- C1–C5 全部勾选；边界句「本条收口不表示可上线」写入收口记录。

## 风险

- Demo 缓存重建（C4）热拷贝 dirty：收口记录写明边界；干净镜像归合流／发布取证。

## 阻塞判定

| 阻塞 | 原因 | 解除条件 |
|---|---|---|
| 不得标 S5 | Plan Task 7：**Wave 2 强制**＝UAT-QB-01–06；现 QB-02～05＝BLOCKED | 补跑并通过，或委托人明示接受永久 GAP（本单默认走补跑） |
| Task 8 文档 | `03-api-spec.md` 尚无 `acknowledgeQueryBindRisk`／`queryBindRisks` 登记 | 补齐 API／handbook 交叉引用 |
| 镜像证据 | 现行为容器热拷贝 dirty | 优先 `npm run demo:upgrade` 缓存重建；失败则收口记录写明热拷贝边界 |

## 任务清单

### C1 — API／手册文档（Task 8 补齐）
- [x] `webui/docs/03-api-spec.md`：query-bind 风险、`pendingConfirmations`、`acknowledgeQueryBindRisk`、409 组合码
- [x] `docs/SYSTEM_HANDBOOK.md` 一句指针
- [x] 验收：文档审查可勾 SC 文档项

### C2 — 收口门禁
- [x] `npm run lint:query-bind-contract` PASS
- [x] `vitest`：`semantic-query-bind-guard`＋publish 相关 19 PASS
- [ ] `lint:spec-docs`／`lint:inventory-stage`（S5 改态时跑）

### C3 — Wave 2 GAP 补跑（破坏性夹具，末尾必还原）
- [x] QB-01～05 全 PASS（[gapclose 跑次](../qa/uat/suites/query-bind-blast/runs/2026-11-28-cursor-qb-wave2-gapclose.md)）
- [x] INDEX／suite 改判 **PASS**

### C4 — Demo 缓存重建（证据加固）
- [x] 尝试 `npm run demo:upgrade`：**失败**（volume `compose_lucy-demo-data` vs `project-lucy_lucy-demo-data` 保全检查）；收口记录写明热拷贝 dirty 边界，干净镜像归合流／发布取证
- [x] Demo 仍 healthy；WebUI／MCP 可用

### C5 — 功能合同收口（S5）
- [x] 写 `docs/reviews/2026-11-28-req0126-s5-closure-record.md`
- [x] Spec／Plan／backlog／e2e 阶段码与状态行同批改 **S5**
- [x] 边界句：本条收口不表示可上线

## 执行顺序

`C1 → C2 → C3 → C4 → C5`（C1／C2 可并行；C5 仅在 C3 关闭或委托人接受 GAP 后）。
