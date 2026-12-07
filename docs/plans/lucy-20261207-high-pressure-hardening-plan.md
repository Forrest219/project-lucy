# 高压稳定性加固实施 Plan

| 字段 | 内容 |
|---|---|
| 文档类型 | 实施 Plan |
| 版本 / 日期 | v0.2 / 2026-12-07 |
| 状态 | S3｜实施部分落地（B2 候选 `621fa6aa` 已完成 ksxc 审阅与隔离 Docker 取证；B3–B4 待委托人确权；≠ 功能合同收口；≠ UAT PASS；≠ 可上线） |
| 授权边界 | 委托人 2026-12-07 选定「逐批明示确权，确权一批、落地一批」。主代理写 Spec 套件、拆交接单、审查与集成，并独占串行 Docker 压测；Builder 与 Tester 由 Sonnet 5.5 子代理在独立 worktree 执行；Reviewer 首选 Codex CLI。子代理只在特性分支本地 commit，不 push、不合入 `lucy-v0.40`，合入另等委托人指示 |
| 验收 | [Spec](../specs/lucy-20261207-high-pressure-hardening-spec.md) `SC-01`–`SC-12`；测试台 [UAT-SUITE-HIGH-PRESSURE-HARDENING](../qa/uat/suites/high-pressure-hardening/suite.md)；`npm --prefix webui run typecheck`、`npm --prefix webui run test:equivalence`、`lint:spec-docs`；UAT PASS ≠ 功能合同收口 ≠ 可上线 |

## 目标

把 12 项高压场景分 4 批落地，每批有明确确权关口、文件白名单与可核对出口，并保证同批并行任务互不改同一文件、同文件任务分在不同批次。第 7～11 项的合同由原 Spec 承载，本 Plan 只负责编排。

```mermaid
flowchart LR
  B0["B0 Spec 套件"] --> B1
  subgraph B1 [B1 止血与诊断]
    T1["T1 前端重试 SC-01"]
    T2["T2 截止准入合并 SC-02到04"]
    T3["T3 推断补算复测 SC-11"]
    T4["T4 RSS 诊断 SC-12"]
  end
  B1 --> B2
  subgraph B2 [B2 写路径与冷启动]
    T5["T5 D171-07 SC-07"]
    T6["T6 D171-06 SC-08"]
  end
  B2 --> B3
  subgraph B3 [B3 预览计算与上游]
    T7["T7 预览摘要化 SC-09"]
    T8["T8 上游分道准入 SC-06"]
  end
  B3 --> G["HWS Tier1-2 数据闸"]
  G --> B4
  subgraph B4 [B4 数据门控]
    T9["T9 编译移 worker SC-05"]
    T10["T10 快确认 SC-10"]
  end
```

## 开工前置

1. 本 Plan 与 Spec 终稿经委托人对对应批次明示确权；`REQ-0213` 已入池（本批已登记）。
2. 每批开工前核对工作树：当前 `lucy-v0.40` 有他人未提交改动，子代理一律从干净提交派生独立 worktree，不在主工作树改文件。
3. 压测前确认宿主机负载、端口不与在途栈冲突；Docker 只由主代理串行执行，环境固定为独立 Compose、`target-3m`、`2C/4Gi`。
4. 首批开工前冻结 Spec 草案阈值：请求预算、交互重活通道上限、`408` 状态码选择。

## 实施步骤

### 交接单模板（每个任务一份）

- 任务编号与 Spec 小节；
- 允许修改的文件白名单（超出即越权）；
- 禁止事项：导航 IA、供应商依赖、KTX 源码、其他任务的文件、私改 Spec；
- 验收命令与 `HPH`／`HWS` 用例编号；
- 交付物：worktree `inbox/IMPLEMENTATION_NOTES.md`；发现 Spec 缺口写 `SPEC_GAP_REPORT.md` 交回主代理；自愈最多 3 次，仍失败写 `IMPLEMENTATION_BLOCKER.md`。

### B1 止血与诊断（4 个任务并行，文件互不重叠）

| 任务 | Spec | 文件白名单 | 验收 |
|---|---|---|---|
| T1 前端重试 | `SC-01` | `webui/src/lib/rowPolicyPreview.ts`、`webui/src/components/RoleRowPolicyPanel.tsx`、`webui/src/lib/rowPolicyTemplateBatch.ts`、`webui/src/pages/admin/RoleDetail.tsx`（仅保存前 `confirmationOnly` 预览失败的用户显式恢复）及对应测试 | 单测断言 504／503／焦点切换只发 1 次、未改草稿可恢复保存；`HPH-01` 前台 Chrome |
| T2 截止、准入、同键合并（含 H-C 暂停拦重 POST／写） | `SC-02`～`SC-04` | `webui/server/admin/row-policy-routes.ts`、`webui/server/admin/routes/row-policy.ts`、`webui/server/runtime/heavy-work-capacity.ts`（新增独立通道，不改现有三类上限）、`webui/server/runtime/interactive-heavy.ts`、`webui/server/index.ts`（仅 split `controlAdmissionPaused` 与诊断收集门控）、`webui/server/access-store/types.ts`、`webui/server/access-store/wal-reader.ts`（轻量 `peekAuthorityVersion`）及对应测试 | `HPH-02`～`HPH-04` |
| T2b 写尾 helper 静默窗与 RSS 软门控（H-B，2026-12-07 确权增补） | `SC-12` | `webui/server/runtime/heavy-write-activity.ts`、`webui/server/runtime/background-slot.ts`、`webui/server/runtime/start-split-test-plane.ts`、`webui/server/index.ts`（`beginHeavyWrite` 冷却参数）及对应测试 | 单测＋`HPH-12` 写尾观测 |
| T3 推断补算复测 | `SC-11` | 无运行代码；只跑 HWS-05 的推断补算部分并写 `runs/` | `HPH-11` |
| T4 RSS 诊断 | `SC-12` | 无运行代码；`inbox/` 内诊断脚本与报告 | `HPH-12` 报告 |

### B2 写路径与冷启动（REQ-0171，顺序合入 T5 后 T6）

| 任务 | Spec | 文件白名单 | 验收 |
|---|---|---|---|
| T5 D171-07 | `SC-07` | `webui/server/admin/roles.ts`、`webui/server/runtime/split-wal-write-runtime.ts`、`webui/server/admin/access-roles-agent-concurrent-edit.ts`、coldProof 读取侧 | `HPH-07`（HWS-01／02） |
| T6 D171-06 | `SC-08` | 启动预热路径（`commitSplitReadOnlyPolicy`、`reloadCatalog` 调用点） | `HPH-08`（HWS-06） |

### B3 预览计算与上游（并行）

| 任务 | Spec | 文件白名单 | 验收 |
|---|---|---|---|
| T7 预览摘要化 | `SC-09` | `webui/server/proxy/row-policy-preview.ts` 及对应测试（依赖 T2 已合入） | `HPH-09`；暖预览 P95 ≤ 1.5 秒 |
| T8 上游分道准入 | `SC-06` | `webui/server/proxy/mcp-proxy.ts` 及对应测试 | `HPH-06`（HWS-04） |

B3 出口：完整跑 REQ-0202 Tier 1–2，作为 B4 数据闸。

### B4 数据门控

- T9 编译移 worker（`SC-05`）：仅当 B3 后 HWS-05 的 `eventLoop.p99Ms` 仍 > 250 ms 才开工。
- T10 快确认（`SC-10`）：仅当 B2 后 HWS-02 并发写仍排队超时且有真实发布基线夹具才开工，按[快确认 Plan](lucy-20261207-row-policy-fast-confirm-authority-plan.md) 执行。
- 不满足判据则登记「不开工，附数据」。

## 浏览器验证

不适用：本条复用现有行级策略页的加载态、错误态与「重试」按钮，不改变用户可见 WebUI 表面（Spec 已登记交互合同豁免）；正式 UAT 仍按 `DEVELOPMENT.md`「验证策略：浏览器测试约束」在测试台跑次中记录真实前台浏览器（1920×1080）与 API 分列计时，`HPH-01`、`HPH-02`、`HPH-03` 必须有前台 Chrome 臂。

## 验收

- 每批出口命令：`npm --prefix webui run typecheck`、`npm --prefix webui run test:equivalence`，再由主代理串行跑对应 `HPH`／`HWS` 用例并落 `runs/`。
- 文档门禁：`node scripts/lint-spec-docs.mjs --file <path>`、`npm run lint:e2e-ledger`。
- 每批结束同步三台账（Spec 状态行、需求池阶段码、测试台 `runs/` 与 `INDEX.md`），再请委托人确权下一批。

## 完成定义

- `SC-01`–`SC-12` 每项均有判定：`PASS`、`PASS WITH GAP`、`FAIL`、`BLOCKED`，或数据门控项的「不开工，附数据」。
- 开发台、需求台、测试台同码镜像一致；主张 UAT 的内容均挂测试台。
- 收口只表示功能合同；不表示可上线，也不表示 0.40 核心完成。

## 风险

- **同文件冲突**：T2 与 T7 都改预览相关代码，分在 B1、B3；T5 与 T10 都改 `roles.ts`，T10 放在最后。
- **压测计时污染**：Docker 只串行跑；宿主机负载超标的轮次作废重跑。
- **准入副作用**：草案上限偏紧可能误伤合法单用户；每个用例必含「单用户一次通过」臂。
- **子代理越权**：交接单白名单之外的改动在集成审查时整体退回；Spec 缺口走 `SPEC_GAP_REPORT.md`，不私改。
- **工作树不干净**：主工作树已有无关未提交改动，集成只 cherry-pick 子代理分支提交，不整体 `git add`。
