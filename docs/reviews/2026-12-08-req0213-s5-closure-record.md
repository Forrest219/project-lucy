# REQ-0213 高压稳定性加固 — S5 收口记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0213 高压稳定性加固 — S5 收口记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-08 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | [Spec v0.3](../specs/lucy-20261207-high-pressure-hardening-spec.md) · [快赢计划](../qa/uat/suites/high-pressure-hardening/runs/2026-12-08-0dd5bb6a-b3-qw/evidence/20261208-1213-req0213-quickwin-s5-plan.md) · [B3 快赢跑次](../qa/uat/suites/high-pressure-hardening/runs/2026-12-08-0dd5bb6a-b3-qw/report.md) · B1/B2 既有 runs |
| 适用范围 | `REQ-0213` 功能合同 S5（快赢路径）。≠ 0.40 核心完成；≠ 规模闸关门；≠ 可上线；≠ 合入 `lucy-v0.40` |
| 输出位置 | `docs/reviews/2026-12-08-req0213-s5-closure-record.md` |

## 收口判定

委托人 2026-12-08 批准快赢路径，并裁定叉口 **A**（`ECONNRESET`／`upstream unavailable` 记 FINDING、不挡 HWS-04 阶梯）。B4 按数据门控双不开工。

测试台 [`UAT-SUITE-HIGH-PRESSURE-HARDENING`](../qa/uat/suites/high-pressure-hardening/suite.md) 最近跑次 [2026-12-08-0dd5bb6a-b3-qw](../qa/uat/suites/high-pressure-hardening/runs/2026-12-08-0dd5bb6a-b3-qw/report.md) 总判定 **PASS WITH FINDINGS**。

| SC／用例 | 判定 | 证据 |
|---|---|---|
| SC-01～04、11、12／HPH-01～04、11、12 | **PASS** | B1 `f83fa719` |
| SC-07／HPH-07＋HWS-01/02 | **PASS** | B2 `621fa6aa`；B3 tip Tier1 复验 PASS |
| SC-08／HPH-08＋HWS-06 | **PASS WITH FINDINGS** | B2 运行时主路径过线；脚本误判不重做 |
| SC-09／HPH-09 | **PASS** | `0dd5bb6a` P95 655 ms，p99 225.8 ms |
| SC-06／HPH-06＋HWS-04 | **PASS WITH FINDINGS** | C20、保有率 102.98%、5xx=0；fork A＋sentinel 强杀豁免 |
| HWS-05（Tier2 数据闸） | **PASS WITH FINDINGS** | coalesce=10 FINDING；pages 200；p99 84.7；maxMs≈2.5s FINDING |
| SC-05／HPH-05（T9） | **不开工，附数据** | p99 84.7≤250 |
| SC-10／HPH-10（T10） | **不开工，附数据** | HWS-02 无排队超时开工判据 |

→ **`REQ-0213` 升 S5**。

## 候选

B3 tip：`feat/hph-b3-int` @ `0dd5bb6a40e4f85461051a815c9b12dbb99ab4be`，镜像 `project-lucy:hph-b3-0dd5bb6a` `sha256:09937de476ca9f4472d39c0e3b3ef71001ee8ab2364bd87c89db6dfae32f7650`。本地候选，**未 push／未合入 `lucy-v0.40` 产品代码**（台账／跑次／收口文书另见下方提交登记）。

## 台账／提交登记

| 项 | 内容 |
|---|---|
| 台账提交分支 | `lucy-v0.40`（本机，ahead of origin） |
| 台账提交 SHA | `a294dfc2eb42cece76d98ac0bd0a2be93dff111a`（短 `a294dfc2`） |
| 提交说明 | `docs(REQ-0213): close high-pressure hardening to S5 via quick-win UAT` |
| 登记范围 | Spec／Plan／常青池／INDEX／e2e-ledger／UAT 跑次／收口记录／术语标准（REQ-0213 相关文案） |
| 产品代码 | 仍在 `feat/hph-b3-int` @ `0dd5bb6a`；台账提交**不含**合入主干 |

## Findings（跟踪，不挡本条 S5）

| Finding | 建议归属 |
|---|---|
| 跨 Token 无全局 query 上限 + 上游 `ECONNRESET` | SC-06 残余／后续 REQ |
| `catalog-cache` 无 single-flight（catalogBuilds=10） | `REQ-0173` 类 |
| audit 冷读 `event_loop_max` ~2.5 s | 既有错题族；非 T9 开工（p99 未过 250） |
| HPH-08 脚本 RestartCount／卷外 token |  harness／夹具债 |

## 边界声明

- ≠ 可上线
- ≠ 0.40 核心完成
- ≠ 规模闸／`REQ-0202` 整套 S5
- ≠ 合入主干授权
