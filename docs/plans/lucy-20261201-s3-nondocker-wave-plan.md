# S3 非 Docker 开发批次 · 多 Agent 执行计划

| 元数据 | 内容 |
|---|---|
| 文档名称 | S3 非 Docker 开发批次 · 多 Agent 执行计划 |
| 文档类型 | Plan（多 Agent 编排计划） |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Claude（kscc CLI） |
| 委托人 | xingchen |
| 基于材料 | docs/plans/lucy-20261201-s3-parallel-closure-multi-agent-plan.md（v1.1）；docs/reviews/2026-12-01-s3-wave1-coder-review.md；docs/reviews/2026-12-01-req0141-param-freeze-record.md；P1-75／REQ-0141／REQ-0145 Spec |
| 适用范围 | Wave 2 Docker 轨开跑前，不依赖 Docker 的开发工作与 coder review；每轨完成后过 Reviewer |
| 输出位置 | docs/plans/lucy-20261201-s3-nondocker-wave-plan.md |
| 状态 | v1.0 编排定稿；Phase 1 T1/T2 已完成，Phase 2 T3/R-ND 待执行 |
| 授权边界 | 见下节「授权边界」 |
| 验收 | T1 单测全绿＋tsc 无错；T2 事实源逐条核对一致；T3 三 lint 命令退出码 0；R-ND Reviewer 报告 PASS |

## 目标

完成 REQ-0141 越窗注入器扩展与探针 timing 透出、冻结参数写入断言、Spec 状态对齐文档修订、全量 lint 卫生，随后由非作者 Reviewer 出结构化 coder review。全程不启动任何 Docker 栈。

## 开工前置

委托人 2026-12-01 三项裁定确认（见上节）；R1 review（`docs/reviews/2026-12-01-s3-wave1-coder-review.md`）PASS；工作区已知遗留（AgentList 未提交改动、`_recon*.mjs`）登记不动。

## 委托人裁定（2026-12-01，已确认）

1. **D5**：越窗注入器扩展纳入本轮（列 W3-B 前置）。
2. **REQ-0141 冻结参数**：按冻结记录建议值采纳（630s 新鲜窗、750s/810s 宽限、watcher 失效 30s 重对账/35s 新鲜上限），同步写入验收断言与注入器默认值；P1-75 附录 A 宽限行补「REQ-0141 事件驱动对齐」修订指针。
3. **webui/_recon*.mjs 等 12 个未跟踪临时脚本**：保留不动，不作为本轮 diff 审查对象。

## 批次编排

### 并行轨路径互斥表

| 轨 | 触碰面 | 互斥声明 |
|---|---|---|
| T1（REQ-0141 代码） | 故障注入器（`scripts/` 测试面）＋ `webui/server` REQ-0141 相关文件（探针 timing 透出、冻结参数断言）＋配套单测 | 不碰 docs/；不碰 W1-C 五个 admin 页面；不碰 P1-75 banner 代码 |
| T2（文档对齐） | `docs/specs/lucy-20261123-interactive-read-resilience-spec.md`（头部状态行＋附录 A 修订指针）、`docs/reviews/2026-12-01-req0141-param-freeze-record.md`（裁定补记） | 纯文档；不改运行代码 |
| T3（lint 卫生） | 全量 lint 产物与非行为性偏差修复 | 在 T1/T2 合流后串行执行，避免审查中目标漂移 |

### Phase 1（T1／T2 并行）

| 轨 | 任务 | 验证方式 |
|---|---|---|
| T1 | ① 越窗注入器扩展（时钟注入或可续挂挡板，破 60s 扣留上限）＋单测；② 探针 timing 向 status 读面透出（F-R3-1 残余）＋单测；③ 冻结参数（630/750/810/30/35s）写入验收断言与注入器默认值 | `npm --prefix webui test -- server/__tests__/role-save-resilience.test.ts` 等相关测试全绿；新增面补单测全绿 |
| T2 | ① P1-75 Spec 头部状态行按现值改写（X2 报告已入库；X1 对账完成、09-A/09-B wave2 PASS＋12-01 补跑 BLOCKED）；② P1-75 附录 A 宽限行补 REQ-0141 事件驱动对齐修订指针；③ 冻结记录补记三项裁定结果 | `lint:spec-docs` 通过（Phase 2 复跑确认）；文档 diff 可逐行追溯到裁定内容 |

### Phase 2（串行）

| 步骤 | 任务 | 验证方式 |
|---|---|---|
| T3 | `lint:spec-docs`、`lint:inventory-stage`、`node scripts/uat/check-e2e-ledger.mjs` 全量跑，非行为性偏差修复 | 三命令退出码 0 |
| R-ND | Coder Review Gate：非作者 Reviewer 对 T1–T3 diff/证据做结构化审查，记录落 `docs/reviews/2026-12-01-s3-nondocker-wave-coder-review.md` | BLOCK 项回对应 Builder 修复复检；PASS 后放行 Wave 2 Docker 轨 |

## 验收

验收＝T1 单测全绿＋tsc 无错；T2 事实源逐条核对一致；T3 三 lint 命令退出码 0；R-ND Reviewer 报告 PASS 并落盘。

## 完成定义

完成定义＝T1–T3 验证方式全过＋R-ND Reviewer 报告 PASS 并落 `docs/reviews/2026-12-01-s3-nondocker-wave-coder-review.md`；此后本 Wave 关闭，Wave 2 Docker 轨放行。

## 风险

- T1 触碰 `webui/server` 运行代码，若单测回归需回滚到最小 diff；注入器上限常量若与既有 UAT 脚本假设冲突，以常量收口两处为准。
- T3 全量 lint 可能暴露本 Wave 之外文件的基线外违规——只修非行为性偏差，内容性缺口（如配对 Plan 缺失）登记待裁决，不代决。

## 授权边界

- **≠ git push**；**≠ 可上线**；不启动任何 Docker 栈，不触碰 W2-A/W2-B 环境作业。
- AgentList.tsx 未提交改动与 `_recon*.mjs` 临时脚本为既有遗留：本轮不修改、不删除，仅在 review 报告中提示。
- 本轮不改各条 Spec 的授权范围；REQ-0145 不动导航。

## 不可主张

- 本轮完成 ≠ P1-75 G1/G2 封存；≠ UAT PASS；≠ 功能合同收口；≠ 可上线。
- Wave 2 Docker 轨（W2-A 错峰、09-A/09-B 补跑、09-F 改前臂重建）仍以宿主负载窗与镜像重建为前置。
