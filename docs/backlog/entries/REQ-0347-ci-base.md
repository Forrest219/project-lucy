# REQ-0347 CI 事件与拟合并树基线同步

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0347 |
| 类型 | 跨版本工程治理 · P1 · 不入核心分母 |
| 阶段 | S1｜v0.1 独立草案 |
| 授权边界 | 查因、治理并恢复验证。保留原始失败和合同，未授权发布、合并主干或接受性能基线。 |

## 来源与背景

- 任务｜复核 REQ-0341 与 REQ-0339 的收口条件。
- 证据｜PR #293 连续同步后仍用旧事件基线，实际拟合并树父提交已改变。复核当前主干、事件、分支与合并树，拒绝非预期父提交。 见[专项记录](../../qa/uat/suites/mcp-inquiry-performance/runs/2026-12-28-req0341/report.md)、[远端运行](https://github.com/Forrest219/project-lucy/actions/runs/52285941158)。
- 决定｜继续。先做最小可区分对照，再按本项合同独立判定，不转移原需求阻断。

[Spec](../../specs/lucy-20261228-req0347-ci-base-spec.md) · [Plan](../../plans/lucy-20261228-req0347-ci-base-plan.md)
