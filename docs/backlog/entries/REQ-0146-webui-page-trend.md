# REQ-0146：WebUI 页面趋势基线

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0146` |
| 类型 | `需求`（测试基建；不改产品运行代码） |
| 优先级 | `P1`（不入既有核心分母） |
| 阶段 | `S4`（以 Spec 头部「阶段」为事实源） |
| 目标版本 | `—` |
| 授权边界 | 2026-12-01 委托人明示「批准定稿」。2026-12-01 委托人以 Claude Code 开发提示词授权开发；实现已落地（scripts/uat/page-trend／根 package.json 四条转发命令），单测通过。测试台 **PASS**（[2026-12-05 lean isolate seed](../../qa/uat/suites/webui-page-trend/runs/2026-12-05-cursor-wpt-lean-isolate-seed.md)；正式基线已晋升）。≠ S5；≠ 可上线 |

## 来源与背景

- 提出日期／来源：2026-12-01／委托人（xingchen）。要求对 WebUI 一级、二级页面和页内 Tab 的加载速度做可重复测量，留存并对比每次更新后的变化；常用新增和存量变更同样计入。
- 同日确认三条补充：场景可按模块追加；主指标是浏览器实测速度，接口耗时分列；每次多轮，记录 avg、p50、p95、p99。
- 同日对抗评审后，委托人接受裁定并授权把套件修订到 v0.2。
- 同日复审后，委托人明示「批准定稿」。套件升为 v1.0，阶段 S2。终稿已确权。未获开发授权。
- 仓库已有 `perf:entry`、`perf:release-baseline`、`sweep:event-loop`、`page-dom-probe`。它们各自覆盖一条路径，没有一条命令能按导航清单反复测量并留下趋势序列。

## 期望方向（非实现承诺）

- 对着正在运行的本机 Docker demo，用前台浏览器测量页面就绪毫秒。
- 页面、Tab、写操作以模块文件追加，跑分核心不写死名单。
- 每条序列预热 1 轮后默认再测 20 轮，汇总 n、min、avg、p50、p95、p99、max，并保留原始毫秒。
- 小报告晋升到 git 内趋势目录，可与上一份正式报告对比。第一版只警告，不进 CI 硬失败。

## 非目标与边界

- 不改 WebUI、Proxy、KTX 产品运行代码，不改导航。
- 不替代 Spec 174、`REQ-030-034`、`UAT-SUITE-PAGE-SWEEP`、P1-67。
- 不把接口耗时当成页面速度。
- 默认 20 轮。100 轮只在需要把 p99 与最慢一轮分开时显式打开。

## 关联

- Spec：[docs/specs/lucy-20261201-webui-page-trend-spec.md](../../specs/lucy-20261201-webui-page-trend-spec.md)（**S4**｜v1.0，实现已落地）
- Plan：[docs/plans/lucy-20261201-webui-page-trend-plan.md](../../plans/lucy-20261201-webui-page-trend-plan.md)（**S4**｜v1.0，实现已落地）
- 测试台：[UAT-SUITE-WEBUI-PAGE-TREND](../../qa/uat/suites/webui-page-trend/suite.md) · [2026-12-05 lean isolate seed](../../qa/uat/suites/webui-page-trend/runs/2026-12-05-cursor-wpt-lean-isolate-seed.md)（前跑 [wpt-r4](../../qa/uat/suites/webui-page-trend/runs/2026-12-01-cursor-wpt-r4.md)）
- 常青需求池：[docs/backlog/README.md](../README.md)
