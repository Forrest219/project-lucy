# REQ-0259 数据问询失败解释与恢复 S5 收口记录

| 元数据 | 内容 |
|---|---|
| 文档类型 | S5 收口记录（功能合同） |
| 稳定 ID | REQ-0259 |
| 日期 | 2026-12-13 |
| 结论 | **S5｜PASS WITH FINDINGS**。全部必做臂取得真实进程证据；04A/06/07/08/09/10/11/12/13/14/15/16 全部通过，15A/B 为宿主 Finding，不构成 gap。 |
| 边界 | 功能合同收口；≠ 可上线；≠ 发布取证；≠ 客户现场。 |

## 1. 跑次与候选

- 跑次：[2026-12-13-iff-38545b73](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/report.md)
- 候选：`38545b73`／`uat-0259`；最终产品修复 `0d5c51f8`、`d04dfbda`
- 镜像：第三次重建 `project-lucy:uat-0259`；09A 最终 reason 传递在第三次重建后以 `docker cp` 热更新验证
- 宿主：kscc 1.3.8（真实 Claude Code）；ksxc 1.10.1（REQ-0223 agent 臂）

## 2. 必做臂结果

| 用例 | 结果 | 证据 |
|---|---|---|
| IFF-R0 | PASS | [r0-manifest](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/r0-manifest.md) · [r0-legal-path](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/r0-legal-path.log) |
| IFF-01 | PASS | [iff-0102-arms](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/iff-0102-arms.json) |
| IFF-02 A/B/C | PASS | 同上 |
| IFF-02 D | PASS | [iff-02d-compile-failure](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/iff-02d-compile-failure.json)（403／-32003／`source_map_compile_failed`／中文治理回执；正式夹具 `fixtures/02d-duplicate-schema.yaml`＋runner `scripts/uat/inquiry-feedback-02d.mjs`） |
| IFF-03 A/B/C/D | PASS | [iff-0304-arms](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/iff-0304-arms.json) · [iff-03d-fixed](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/iff-03d-fixed.json) |
| IFF-04 A/B/C/D | PASS | [iff-04a-required-filter](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/iff-04a-required-filter.json) · [iff-0304-arms](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/iff-0304-arms.json) |
| IFF-05 A/B | PASS | [iff-08-12-fake-upstream](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/iff-08-12-fake-upstream.json) |
| IFF-06 A/B/C | PASS | [iff-06-budget-stop](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/iff-06-budget-stop.json) · [iff-06-continuation](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/iff-06-continuation.json) · [iff-06b-hard-stop](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/iff-06b-hard-stop.json) |
| IFF-07 A/B | PASS | [iff-07a-capacity](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/iff-07a-capacity.json) · [iff-07a-recovered](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/iff-07a-recovered.json) · [iff-07b-circuit](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/iff-07b-circuit.json) · [iff-07b-recovered](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/iff-07b-recovered.json) |
| IFF-08 A–E | PASS | [iff-07b-08a-connection](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/iff-07b-08a-connection.json) · [iff-08b-timeout](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/iff-08b-timeout.json) · [iff-08-12-fake-upstream](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/iff-08-12-fake-upstream.json) |
| IFF-09 A/B/C | PASS | [iff-09-read-source](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/iff-09-read-source.json) · [iff-real-stack-arms](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/iff-real-stack-arms.json) |
| IFF-10 | PASS | [iff-08-12-fake-upstream](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/iff-08-12-fake-upstream.json)（SQL/路径/主机/凭据/堆栈/注入均无泄漏） |
| IFF-11 A–D | PASS | 同上 |
| IFF-12 A–F | PASS | [iff-08-12-fake-upstream](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/iff-08-12-fake-upstream.json) · [iff-12f-notifications](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/iff-12f-notifications.json) |
| IFF-13 A–E | PASS | [iff-real-stack-arms](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/iff-real-stack-arms.json) · [iff-13c-error-literal](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/iff-13c-error-literal.json) · [iff-15c-partial](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/iff-15c-partial.json) |
| IFF-14 A/B/C | PASS | [iff-real-stack-arms](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/iff-real-stack-arms.json) · [iff-14b-fallback](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/iff-14b-fallback.json) |
| IFF-15 A/B/C | PASS WITH FINDINGS | [iff-15a-burst](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/iff-15a-burst/) · [iff-15b-permission](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/iff-15b-permission.json) · [iff-15c-partial](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/iff-15c-partial.json) |
| IFF-16 | PASS | [iff-16-exit-checklist](../qa/uat/suites/inquiry-failure-feedback/runs/2026-12-13-iff-38545b73/iff-16-exit-checklist.md) |

## 3. Findings（不构成 gap）

1. **15A 宿主容量恢复**：6 个真实 kscc 并发跑次中 5 个直接 golden；1 个命中 `active=1/max=1` 并按 `retry_after_ms=1000` 重试后仍失败，最终交出追踪编号；另 1 个恢复 golden。宿主确实消费了容量反馈，失败跑次按规范不编造数字。
2. **15B 权限拒绝**：停用 QA Agent 后 kscc initialize 被拒，宿主中文说明“无可用 Lucy 入口”，不编造数字；未见未授权数据。该臂是 initialize 级拒绝，不是工具调用级反馈。
3. **KTX 互操作**：`lucy_query.measures` 用字符串成功；用 `{expr,name}` 对象时 KTX 0.16.0 报 `Circular dependency detected: total_sales`。工具说明已要求语义度量用字符串；后续可在 Lucy 代理层规范化或 KTX 侧修复。
4. **13C fixture**：为证明合法 `error` 字面量不误判，临时把 `superstore_orders.segment` 改为 `error`，查询 golden 3339.5657 后已还原；不是产品数据变更。

## 4. 三台与证据

- 开发台：产品修复 `0d5c51f8`（安全 reason 映射）、`d04dfbda`（decoded failure reason 传递）；ksxc 适配器修复 `86962ecc`（REQ-0223）。
- 测试台：本目录 runs；INDEX `UAT-SUITE-INQUIRY-FAILURE-FEEDBACK` **PASS WITH FINDINGS**。
- 审查：出口覆盖 [2026-12-12-req0259-failure-exit-coverage.md](2026-12-12-req0259-failure-exit-coverage.md)；S4.1 缺口记录 [2026-12-13-req0259-s4-gap-record.md](2026-12-13-req0259-s4-gap-record.md)。

## 5. 结论

全部必做臂通过；15A/B 为宿主侧 Finding，不改变服务端合同。REQ-0259 从 `S4.1` 晋级 **`S5`**。≠ 可上线；≠ 发布取证。
