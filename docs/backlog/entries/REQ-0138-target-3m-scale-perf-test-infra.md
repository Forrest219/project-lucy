# REQ-0138：Target-3M 规模基线扩档、双档容量测绘与 Role 页 DOM 压测基建

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0138` |
| 类型 | `需求`（测试基建与发布取证扩展；不改产品运行代码） |
| 优先级 | `P0` |
| 阶段 | `S1`（仅方向入池；待起草 Spec；终稿未确权；未获开发授权） |
| 目标版本 | `—`（可调；建议与 P0 止血项同步推进） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。新增规模档预算须严格遵守 P1-78 D13，与产品优化提交分离 |

## 来源与背景

- 提出日期／来源：2026-11-30／委托人（xingchen）；P1-78 测试基建与 CI 接线已落地，但现行 `scale-baseline` 与 `page-dom-scale` 尚未覆盖 **3,200 启用表 × 200 张 RLS 表 × 1,500+ Token × Role 配置页** 这一未来 3 个月目标水位，且缺 `2C/2Gi` 与 `4C/8Gi` 双档容量测绘。

## 期望方向（非实现承诺）

- 扩展 `docs/qa/uat/scale-baseline.md` 与 `scripts/uat/check-uat-scale-baseline.mjs` 支持 Target-3M 档（12+ 连接 / 40+ Schema / 3,200 启用表 / 200 RLS 表 / 200 Role / 500 Agent / ≥1,500 Token / 500 Wiki / 120 Skills / 100 万审计存量）。
- 扩展 `page-dom-scale` 套件至 Target-3M 水位，并新增 Role 配置页（2,000–3,000 表 + 行权限面板）Playwright 用例。
- 编排 ST-01（并发运维风暴）与 ST-05（4 小时混压耐力），严格区分 `2C/2Gi` 门禁档与 `4C/8Gi + 50Gi` 测量档，直接复用 P1-78 冻结预算、D8 相对回退与 P1-79 21 轮长链题组。

## 受影响画像

- `P3 运维方 ↑`、`P4 管理层 ↑`、`P1/P2 ＝`（不触碰在线用户主路径）。

## 非目标与边界

- 不修改任何产品运行代码；不另起第二套性能门禁 SOT；不替代 P1-78/P1-79 既有 owner。

## 关联

- 关联：[P1-78](../../specs/lucy-20261123-mcp-inquiry-performance-baseline-spec.md) · [P1-79](../../specs/lucy-20261123-long-followup-question-pack-spec.md) · [scale-baseline](../../qa/uat/scale-baseline.md) · [`page-dom-scale`](../../qa/uat/suites/page-dom-scale/cases.md)
- 常青需求池：[docs/backlog/README.md](../README.md)
