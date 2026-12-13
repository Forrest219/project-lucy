# IFF-16 出口清单核对（2026-12-13）

| 元数据 | 内容 |
|---|---|
| 候选 | `38545b73`／`uat-0259`，最终产品修复提交 `0d5c51f8`、`d04dfbda` |
| 跑次 | [report.md](report.md) |
| 结论 | 出口清单已逐行核对；全部必做臂 PASS，15A/B 为宿主 Finding；套件 **PASS WITH FINDINGS（S5）**。 |

## 1. 逐臂状态

| 用例 | 状态 | 证据 |
|---|---|---|
| IFF-R0 | PASS | [r0-manifest.md](r0-manifest.md) · [r0-legal-path.log](r0-legal-path.log) |
| IFF-01 A/B/C | PASS | [iff-0102-arms.json](iff-0102-arms.json) |
| IFF-02 A/B/C | PASS | 同上 |
| IFF-02 D 权限编译不可用 | PASS | [iff-02d-compile-failure.json](iff-02d-compile-failure.json)（正式夹具 `fixtures/02d-duplicate-schema.yaml`＋runner `scripts/uat/inquiry-feedback-02d.mjs`；403／-32003／中文治理回执；清理后恢复 200） |
| IFF-03 A/B/C/D | PASS | [iff-0304-arms.json](iff-0304-arms.json) · [iff-03d-fixed.json](iff-03d-fixed.json) |
| IFF-04 A/B/C/D | PASS | [iff-04a-required-filter.json](iff-04a-required-filter.json) · [iff-0304-arms.json](iff-0304-arms.json) |
| IFF-05 A/B | PASS | [iff-08-12-fake-upstream.json](iff-08-12-fake-upstream.json) |
| IFF-06 A/B/C | PASS | [iff-06-budget-stop.json](iff-06-budget-stop.json) · [iff-06-continuation.json](iff-06-continuation.json) · [iff-06b-hard-stop.json](iff-06b-hard-stop.json) |
| IFF-07 A/B | PASS | [iff-07a-capacity.json](iff-07a-capacity.json) · [iff-07a-recovered.json](iff-07a-recovered.json) · [iff-07b-circuit.json](iff-07b-circuit.json) · [iff-07b-recovered.json](iff-07b-recovered.json) |
| IFF-08 A–E | PASS | [iff-07b-08a-connection.json](iff-07b-08a-connection.json) · [iff-08b-timeout.json](iff-08b-timeout.json) · [iff-08-12-fake-upstream.json](iff-08-12-fake-upstream.json) |
| IFF-09 A/B/C | PASS | [iff-09-read-source.json](iff-09-read-source.json) · [iff-real-stack-arms.json](iff-real-stack-arms.json) |
| IFF-10 | PASS | [iff-08-12-fake-upstream.json](iff-08-12-fake-upstream.json)（SQL/路径/主机/凭据/堆栈/注入均无泄漏） |
| IFF-11 A–D | PASS | [iff-08-12-fake-upstream.json](iff-08-12-fake-upstream.json) |
| IFF-12 A–E | PASS | [iff-08-12-fake-upstream.json](iff-08-12-fake-upstream.json)（SSE 归一 JSON、CL 正确、投影失败中文兜底、撤权沿用 03D） |
| IFF-12 F 通知/长流/已断开 | PASS | [iff-12f-notifications.json](iff-12f-notifications.json)（通知 202 空体；SSE GET/断开请求干净中止） |
| IFF-13 A/B/D/E | PASS | [iff-real-stack-arms.json](iff-real-stack-arms.json) · [iff-15c-partial.json](iff-15c-partial.json) |
| IFF-13 C 数据列名/值含 error | PASS | [iff-13c-error-literal.json](iff-13c-error-literal.json)（segment 合法值 error，golden 3339.5657，跑后还原） |
| IFF-14 A/C | PASS | [iff-real-stack-arms.json](iff-real-stack-arms.json) |
| IFF-14 B 动态指引失败回退 | PASS | [iff-14b-fallback.json](iff-14b-fallback.json)（上游 initialize 传输故障→本地协议回退，含 feedback 规则） |
| IFF-15 A/B/C | PASS WITH FINDING | [iff-15a-burst/](iff-15a-burst/) · [iff-15b-permission.json](iff-15b-permission.json) · [iff-15c-partial.json](iff-15c-partial.json) |
| IFF-16 出口清单 | PASS（本文件） | 逐行核对完成，未说明漏项 |

## 2. 三台与证据分工

| 台账 | 内容 |
|---|---|
| 开发台 | 产品修复 `0d5c51f8`（安全 reason 映射）、`d04dfbda`（decoded failure reason 传递）；ksxc 适配器修复 `86962ecc`（REQ-0223） |
| 测试台 | 本目录 runs；INDEX `UAT-SUITE-INQUIRY-FAILURE-FEEDBACK` **PASS WITH FINDINGS**（S5） |
| 审查 | 出口覆盖 [2026-12-12-req0259-failure-exit-coverage.md](../../../../../reviews/2026-12-12-req0259-failure-exit-coverage.md)；缺口 [2026-12-13-req0259-s4-gap-record.md](../../../../../reviews/2026-12-13-req0259-s4-gap-record.md) |

## 3. 复现边界

- 第三次镜像重建包含 09B 与第一版 reason 映射；09A 的最终
  `finalizeDecodedFailure` reason 传递（`d04dfbda`）是在第三次重建后用
  `docker cp` 热更新验证的。镜像与提交一致的重建留待下一次发布窗口。
- 本条不以此热更新主张“镜像可复现”，只主张代码与真实进程行为；
  因此 IFF-16 不把本条标为 S5。
- KTX 索引陈旧导致的 `Circular dependency detected: total_sales` 已用
  `ktx admin reindex --force` 修复，属 fixture 问题，不是产品回归。

## 4. 结论

出口清单已核对，全部必做臂通过；15A/B 为宿主侧 Finding，不构成 gap。
按 DEVELOPMENT 的 S5 门槛，REQ-0259 晋级 **`S5`（PASS WITH FINDINGS）**。
≠ 可上线；≠ 发布取证。
