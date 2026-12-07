# 09-B 注入通道验证（demo 栈）— 通道 PASS

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-08（Asia/Shanghai） |
| 席位 | Cursor Agent |
| 套件 | `UAT-SUITE-INTERACTIVE-READ-RESILIENCE` — 09-B（注入通道验证，1 格 dry-run） |
| 候选 | `lucy-v0.40 @ aa368ae0`（`gitDirty=true`，demo 栈 `compose-lucy-1`） |
| 环境变更 | `LUCY_OPS_STEP_UAT=1` 重建容器 → dry-run → **已移除并重建恢复默认**（`printenv` 为空） |
| 判定 | **通道 PASS**（具名扣留可用）；≠ 09-B 正式判定；≠ 096 候选 A 封存 |

## 1. 流程与实测

| 步骤 | 实测 |
|---|---|
| 启用注入面 | `LUCY_OPS_STEP_UAT=1 docker compose -f deploy/compose/docker-compose.demo.yml up -d --force-recreate lucy`；health 200；容器内 `printenv`＝`1` |
| dry-run 命令 | `LUCY_UAT_PASSWORD=<env> node scripts/uat/uat-read-res-09-matrix.mjs --base-url http://127.0.0.1:55176 --admin-id xingchen --window 09-B --dry-run --headed=0 --out inbox/uat-096-wave2-09b-2026-12-08-r2` |
| 注入 | `09-B holds applied: build,metadata,digest @ 3000ms` → **200**（对比 12-06 的 404 `NOT_FOUND`） |
| 采样 | `X0-001 /overview` ready 939.37 ms；`navError=false`；`overBudget=false` |
| 判定 | `issueCodes {}`（无 A 类 503、无降级）；**exit 0** |
| 恢复 | 移除环境变量重建；health 200；`printenv LUCY_OPS_STEP_UAT` 为空 |

## 2. 解读

1. **注入通道恢复**：12-06 首跑时 `display-hold` 404（未启用），本次经 `LUCY_OPS_STEP_UAT=1` 后 `build/metadata/digest` 具名扣留 200，clear 正常，跑器 `--window 09-B` 的 apply→run→clear 闭环成立。
2. **一格未触发降级属预期**：dry-run 仅 X0-001 一格，且 `primaryReady` 939 ms 落在 3 秒扣留窗内的宽限／fresh 区间；正式 09-B 要求**全矩阵逐格**扣留臂（`metadata/build/digest` 分轴），由后续全量窗口覆盖。

## 3. 后置

| 项 | 说明 |
|---|---|
| 正式 09-B | 需在 `target-3m`／2C·4Gi 隔离栈、干净候选上跑全矩阵×扣留臂；demo 栈仅验证通道 |
| 09-C／09-F | 复用同一注入通道（`--window 09-C／09-F`）；混压与三臂对照另开性能窗 |
| 09-D | 以 09-C 混压结束后同 PID 观察为前置 |

## 4. 不可主张

≠ 09-B PASS；≠ SC-09 全绿；≠ G1／G2 封存；≠ 功能合同收口；≠ 可上线。本跑次只证明**注入通道可用**。
