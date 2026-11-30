# REQ-0138 Target-3M 规模基线扩档基建（MVP）—— 功能合同收口记录

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-30（Asia/Shanghai） |
| Spec | [`docs/specs/lucy-20261130-target-3m-scale-perf-test-infra-spec.md`](../specs/lucy-20261130-target-3m-scale-perf-test-infra-spec.md)（收口后 **v1.0／S5**） |
| Plan | [`docs/plans/lucy-20261130-target-3m-scale-perf-test-infra-plan.md`](../plans/lucy-20261130-target-3m-scale-perf-test-infra-plan.md) |
| 台账号 | **REQ-0138**（常青需求池；测试基建；不入核心分母） |
| 层级 | **功能合同**（测试基建） |
| 结论 | **SC-01–SC-06 均有证据**：单测 49／49；`check --profile target-3m` 与幂等 ensure 在 **2C／2Gi 无 RELAX** 下 exit 0；文档／npm 入口齐。本收口 **≠ 可上线**；**≠** `UAT-PDS-08`／IRR 等消费者 UAT PASS；全量池（ST-01／ST-05／`4C/8Gi`）另切片 |
| 授权链 | 路径 A（2026-11-30）→ 终稿确权＋开发授权（「授权执行开发」）→ Task 1–8 → 委托人「授权推进 138」完成 Task 8 → 功能合同收口 |

## 一、出口矩阵

| SC | 结果 | 证据落点 |
|---|---|---|
| SC-01 | 通过 | `npm run uat:scale-baseline:check:target-3m` exit 0；§1.3 硬项全 PASS（[回执](../../inbox/uat-0138-task8-2c2gi-receipt.md)；日志 `inbox/uat-0138-check-target-3m-2c2gi.log`） |
| SC-02 | 通过 | ensure 二跑 `decision=skip (baseline_ok_with_marker)` 且 check 仍 0（`inbox/uat-0138-ensure-target-3m-2c2gi.log`） |
| SC-03 | 通过 | 启用表 3229；RLS 200；宽 Role 2800；catalog_bound ok；small 20 |
| SC-04 | 通过 | `docker inspect` NanoCpus=2e9／Memory=2Gi；check 资源行 PASS（无 `UAT_T3M_RELAX_RESOURCE`） |
| SC-05 | 通过 | `npm run uat:scale-baseline:test` → **49 passed** |
| SC-06 | 通过 | `package.json` `uat:scale-baseline:*:target-3m`；`scale-baseline.md` §1.3／§4；INDEX／page-dom-scale 指针「夹具可用，待跑」 |

## 二、状态与镜像

- Spec／Plan／需求池正文＋README／plans／docs README／e2e 勾连：**S3-in-progress → S5**
- 测试台：本条**无**独立 Suite；消费者 `UAT-PDS-08` 仍 **NOT RUN**（夹具已解锁）

## 三、边界与遗留

- **≠ 可上线**；不改产品运行代码。
- 非 MVP：ST-01／ST-05、`4C/8Gi` 测量档、page-dom 全页扩档剧本正文——另立切片。
- 本机 demo 可保留 customer-stability 2C／2Gi 覆盖层供后续压测窗；去掉覆盖层 recreate 即恢复。
