# REQ-0138：Target-3M 规模基线扩档、双档容量测绘与 Role 页 DOM 压测基建

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0138` |
| 类型 | `需求`（测试基建与发布取证扩展；不改产品运行代码） |
| 优先级 | `P0` |
| 阶段 | **S5｜功能合同已收口**（MVP；2026-11-30） |
| 目标版本 | `—`（可调；建议与 P0 止血项同步推进） |
| 授权边界 | MVP 功能合同已收口。仅测试基建；≠ 消费者 UAT PASS；≠ 可上线；全量池（ST-01／ST-05／`4C/8Gi`）另切片 |

> 2026-12-31 委托人确认新合同按[资源与夹具选型](../../qa/uat/scale-baseline.md#new-contracts)执行。下文保留当时的容量测绘目标与跑次。新 Spec 按需选用 `target-3m`，不继承历史低内存门禁。在途合同与验收状态保持原样。

## 来源与背景

- 提出日期／来源：2026-11-30／委托人（xingchen）；P1-78 测试基建与 CI 接线已落地，但现行 `scale-baseline` 与 `page-dom-scale` 尚未覆盖 **3,200 启用表 × 200 张 RLS 表 × 1,500+ Token × Role 配置页** 这一未来 3 个月目标水位，且缺 `2C/2Gi` 与 `4C/8Gi` 双档容量测绘。
- 2026-11-30：收口编排路径 A 裁定——先落地 **MVP**（`--profile target-3m`＋ensure 扩档），再跑 REQ-0131／P1-75 真实压力 UAT。
- 2026-11-30：委托人「授权推进 138」完成 Task 8（2C／2Gi 无 RELAX）→ [S5 收口](../../reviews/2026-11-30-req0138-s5-closure-record.md)。

## 期望方向（非实现承诺）

### MVP（现行 Spec 范围）— **已收口**

- 扩展 `docs/qa/uat/scale-baseline.md` 与 `scripts/uat/check-uat-scale-baseline.mjs` 支持 `--profile target-3m`（§1.3 硬水位＋宽 Role 夹具断言）。
- 扩展 `ensure-scale-baseline` 幂等灌档至 3,200 表／200 RLS／宽 Role 2,500–3,000 表等；独立 marker。
- **不**改产品运行代码；不另起第二套性能门禁 SOT。

### 全量池（非 MVP；另切片）

- 扩展 `page-dom-scale` 全页 Target-3M 扩档剧本（PDS-08 cases 已登记，夹具归 MVP）。
- 编排 ST-01／ST-05；严格区分门禁档与测量档；复用 P1-78／P1-79。**现行 UAT 门禁（2026-12-03）**：`2C/4Gi`；推荐／摸高：`4C/8Gi`（Helm 客户默认仍 `2C/2Gi`）。历史收口证据为 `2C/2Gi`。

## 受影响画像

- `P3 运维方 ↑`、`P2 治理方 ↑`（夹具可用性）、`P1/P4 ＝`（不触碰在线用户主路径产品代码）。

## 非目标与边界

- 不修改任何产品运行代码；不另起第二套性能门禁 SOT；不替代 P1-78/P1-79 既有 owner；MVP 不含 ST-01／ST-05／`4C/8Gi` 自动化。

## 关联

- Spec：[docs/specs/lucy-20261130-target-3m-scale-perf-test-infra-spec.md](../../specs/lucy-20261130-target-3m-scale-perf-test-infra-spec.md)（**S5**｜v1.0）
- Plan：[docs/plans/lucy-20261130-target-3m-scale-perf-test-infra-plan.md](../../plans/lucy-20261130-target-3m-scale-perf-test-infra-plan.md)（**S5**｜v1.0）
- 收口：[docs/reviews/2026-11-30-req0138-s5-closure-record.md](../../reviews/2026-11-30-req0138-s5-closure-record.md)
- 收口编排：[docs/plans/lucy-20261130-req0131-p175-stress-uat-closure-plan.md](../../plans/lucy-20261130-req0131-p175-stress-uat-closure-plan.md)
- 关联：[P1-78](../../specs/lucy-20261123-mcp-inquiry-performance-baseline-spec.md) · [P1-79](../../specs/lucy-20261123-long-followup-question-pack-spec.md) · [scale-baseline](../../qa/uat/scale-baseline.md) · [`page-dom-scale`](../../qa/uat/suites/page-dom-scale/cases.md) · [REQ-0131](REQ-0131-large-catalog-role-config-ui-perf.md)
- 常青需求池：[docs/backlog/README.md](../README.md)
