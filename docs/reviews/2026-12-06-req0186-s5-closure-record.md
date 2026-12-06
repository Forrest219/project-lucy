# REQ-0186 Target-10k 规模档夹具与 ensure／check — S5 收口记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0186 Target-10k 规模档夹具与 ensure／check — S5 收口记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-06 |
| 撰写人 | Gemini |
| 委托人 | xingchen |
| 基于材料 | Spec／Plan v1.0；[UAT B1 隔离栈跑次](../qa/uat/suites/target-10k-scale-baseline/runs/2026-12-05-cursor-b1-t10k.md)；[Codex 审阅](../reviews/2026-12-04-req0186-target-10k-codex-review.md) |
| 适用范围 | 测试基建合同 S5 收口取证（消费者旅程另见 REQ-0187） |
| 输出位置 | docs/reviews/2026-12-06-req0186-s5-closure-record.md |
| 稳定 ID | REQ-0186 |

## 收口判定

对照隔离栈 `lucy-s4-target10k`（`2C／4Gi`，`UAT_T3M_RELAX_RESOURCE` 未设，镜像 `project-lucy:s4-uat-shared` `sha256:00f42ecf…`）跑次 `2026-12-05-cursor-b1-t10k`（必做 `T10K-R0`、`01–06` 全绿；可选 `T10K-07` SKIPPED）：

| SC | 用例 | 判定 | 证据摘要 |
|---|---|---|---|
| SC-01 | T10K-01 / T10K-04 | **PASS** | 未知 profile 退出 `2`；灌满后 `check --profile target-10k` 退出 `0` |
| SC-02 | T10K-03 / T10K-05 / T10K-06 | **PASS** | 首跑 `ensure` 退出 `0` 并写 `profile=target-10k` marker；二跑无 `--force` 跳过；`--force` 重灌后 `check` 仍退出 `0` |
| SC-03 | T10K-03 / T10K-04 | **PASS** | 发现表 `10001 ≥ 10000`；启用表 `8015 ≥ 8000`；宽 Role `uat_role_wide_5k` 显式授权 `5000 ≥ 5000` |
| SC-04 | T10K-02 | **PASS** | ensure 前未达水位时 `check --profile target-10k` 退出 `1` 并打印缺口 |
| SC-05 | T10K-R0 / T10K-06 | **PASS** | 容器资源记账 `NanoCpus=2000000000`（2C）、`Memory=4294967296`（4Gi） |
| SC-06 | 单测回归 | **PASS** | `uat:scale-baseline:test` 回归通过，未破坏既有 profile |
| SC-07 | 文档与入口 | **PASS** | `scale-baseline.md` §1.4、npm 入口与测试台 `UAT-SUITE-TARGET-10K-SCALE-BASELINE` 齐备 |

→ **UAT PASS 已收口（S5）**。

## 遗留（外挂，不阻塞本条）

- 可选 4C／8Gi 摸高（`T10K-07`）未跑，属合同允许可选项。
- 灌数后 2C／4Gi 冷启 HTTP health 易 flaky 与 XL 计数显示 0 已在跑次 Findings 记账，供下游消费者套件（`REQ-0187`）参考。
