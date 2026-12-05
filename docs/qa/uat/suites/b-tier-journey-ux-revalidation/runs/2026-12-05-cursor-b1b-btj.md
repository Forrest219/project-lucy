# UAT-SUITE-B-TIER-JOURNEY-UX-REVALIDATION — 2026-12-05 B1b 跑次

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-05（Asia/Shanghai） |
| 执行 | Cursor Auto；编排 [S4 共用镜像分批 UAT](../../../../../plans/lucy-20261205-s4-shared-image-batched-uat-plan.md) **B1b** |
| 授权 | 委托人明示「继续跑 B1b」 |
| Suite | `UAT-SUITE-B-TIER-JOURNEY-UX-REVALIDATION`／**REQ-0187** |
| 判定 | **PASS**（必做 BTJ-R0、01–04；可选 BTJ-05 已归档） |
| sharedImageTag | `project-lucy:s4-uat-shared` |
| imageId | `sha256:00f42ecf4571cdd58fc2d77a7d2d928534b60e48097299864cf365417c5665e0` |
| gitSha | `fbde2b25e4493099b6ffa2577d8ad4058d6c7057` dirty＝是（见 B0 镜像卡） |
| 正例栈 | `lucy-s4-target10k`（2C／4Gi；承接 B1 0186 水位） |
| 对抗栈 | `compose-lucy-1` demo（未限流／未达 10k 启用与 wide_5k） |
| 前置 | REQ-0186 [B1 PASS](../../target-10k-scale-baseline/runs/2026-12-05-cursor-b1-t10k.md)；本窗 gate `check --profile target-10k`＝0 |
| 原始日志 | `inbox/uat-0187-b1b-btj-20261205-103500/` |

## 用例结果

| ID | 结果 | 证据 |
|---|---|---|
| BTJ-R0 | **PASS** | 隔离栈可探测；check／preflight 脚本在树；Docker health=`unhealthy` 但脚本面可执行（见 Findings） |
| BTJ-01 | **PASS** | `--dry-map`：governance／ops／publish 均 ≥1；`SC-01 OK`（`btj-01.out`） |
| BTJ-02 | **PASS** | `npm run uat:b-tier-journey-ux:preflight` → exit **0**；`SC-02 OK`＋`DISCLAIMER: master_gate_ok ≠ consumer_uat_pass`（`btj-02.out`） |
| BTJ-03 | **PASS** | 指向 demo `compose-lucy-1` 跑 preflight → exit **1**；启用＜8k／缺 `uat_role_wide_5k`／资源未限制（`btj-03.out`） |
| BTJ-04 | **PASS** | suite／cases／INDEX／preflight 含「总册≠消费者 UAT PASS」／`consumer_uat_pass`（`btj-04.out`） |
| BTJ-05 | **PASS**（可选） | `btj-05-face-map.json` 已归档 |

## Findings

1. 正例隔离栈 Docker health 仍为 **unhealthy**（B1 已知 flaky）；本套件 MVP **无 WebUI 必做臂**，门禁以 `target-10k` check／preflight 退出码为准，不据此改 FAIL。
2. **总册 PASS ≠ 任一消费者套件 UAT PASS**；未跑浏览器旅程。

## 边界

- ≠ 功能合同收口（开发台仍 S4）
- ≠ 消费者 INDEX 回填绿
- ≠ 可上线 ≠ 0.40 核心完成

## 复现

```bash
export UAT_LUCY_CONTAINER=lucy-s4-target10k-lucy-1
export UAT_DEMO_DB_CONTAINER=lucy-s4-target10k-demo-db-1
export LUCY_DEMO_WEBUI_HOST_PORT=55476
npm run uat:b-tier-journey-ux:preflight   # expect 0

# 对抗
export UAT_LUCY_CONTAINER=compose-lucy-1
export UAT_DEMO_DB_CONTAINER=compose-demo-db-1
export LUCY_DEMO_WEBUI_HOST_PORT=55176
npm run uat:b-tier-journey-ux:preflight   # expect nonzero
```
