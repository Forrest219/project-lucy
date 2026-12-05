# 满量重建负载下探针预算 Plan

| 元数据 | 内容 |
|---|---|
| 状态 | S5.func｜v0.2；功能合同已收口（2026-11-22，漏斗底端分批收口·批次 1）。与 Spec 同句：终稿已确权、开发已授权；代码已实现（allocate 分块 25＋块间 yield；v0.7 削峰：写片 2–8、`write_slice`／窗口 DELETE／PASSIVE off-thread）；vitest 5／5＋P1-45 回归 20／20；SC-01–SC-10 通过；测试台＝PASS（shave2-default，RPB-09＝3／3）；不入核心分母；≠ 可上线 |
| 主 Spec | [`docs/specs/lucy-20261118-rebuild-probe-budget-spec.md`](../specs/lucy-20261118-rebuild-probe-budget-spec.md) |
| 总账 | **P1-47**／REQ-030-068（前方报告 P0-01）；**不入核心分母** |
| 授权边界 | **开发已授权（委托人 2026-11-18「授权定稿」）。** 限 `proxy/audit.ts` 前置同步段分块／让出、必要时 `page-budget`／`yield-slices` 与 vitest／UAT。**不得**以放宽 Helm timeout 或缩小数据关单。Wave 顺序：在 P1-45 合入后再改同一重建路径 |
| 验收 | Spec SC-01–SC-07；测试台 `UAT-SUITE-REBUILD-PROBE-BUDGET` |

## 目标

满量／慢盘下稳态探针达门槛；客户 3s 观察器连续失败 &lt; 6。

## 开工前置

- 已入总账；Spec／本 Plan／测试台已挂。
- 终稿确权／开发授权：已取得（委托人 2026-11-18「授权定稿」）。
- 改前对照：前方 E18 部分复现；本仓跑次归档。
- 依赖：与 P1-45 同改 `audit.ts` 重建路径 → **Wave 2**（P1-45 合入后开工）。

## 步骤

| 步骤 | 内容 | 验证 |
|---|---|---|
| 0 | 改前基线 RPB-01–03（满量夹具） | 跑次入 `runs/` |
| 1 | 裁定 OQ-1（编号分块与抢号） | 写入 Spec |
| 2 | 分块前置 DELETE／allocate + 让出 | vitest／诊断 |
| 3 | 候选构建满量 UAT | INDEX；连续失败 &lt; 6 |

## 浏览器验证

不适用：不改变用户可见 WebUI 表面。

## 验收

Spec 门槛 + 测试台；不得缩数据／放宽超时关单。

## 完成定义

文档同句；UAT 必做 PASS；**≠ 可上线**；真实 K8s 摘端点归发布取证（RPB-04）。

## 风险

| 风险 | 处理 |
|---|---|
| 部分复现导致改前偶绿 | 固定满量夹具与慢盘；多次复跑 |
| 与 P1-45 水位交叉 | 先或并行 P1-45，避免完整覆盖用户空转重建放大负载 |
