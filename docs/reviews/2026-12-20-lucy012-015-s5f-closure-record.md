# LUCY-012～015 Track 2 收口记录（2026-12-20）

| 字段 | 内容 |
|---|---|
| 批次 | Wave 2 Track 2（`LUCY-012`～`LUCY-015` 四个 FDE 合同 Spec） |
| 日期 | 2026-12-20（Asia/Shanghai） |
| 基线 | 分支 `uat/lucy-wave1-20261220`，基于 `main` @ `c4b60e02`（`main` 未改） |
| 收口依据 | 2026-12-20 `Wave 1/2` 回归真实执行（Node v24.14.1）＋既有 FDE 修复跑次与各 Spec 既有 UAT 证据；本轮未改运行代码 |
| 总体结论 | `LUCY-012` **S5｜scoped**（N26，G6 延期边界保留）；`LUCY-013`／`014`／`015` **S5.func**（scoped，保留各自 D5／O3／G6 等边界）；均 ≠ 可上线 |

## 1. 逐条收口

| 编号 | Spec | 阶段 | 证据摘要 | 保留边界 |
|---|---|---|---|---|
| `LUCY-012` | [v2p5 审计增量 Spec](../specs/lucy-20261020-v2p5-audit-increment-spec.md)（§18.19 N26） | **S5｜scoped** | 2026-12-20 `audit-export-n26.test.ts` **9/9 PASS**（0 failed／0 skipped，exit 0）；原 N26-6 起点／截止补证与错误起点 mutation 检出保留；原 12 个 CSV／ZIP 变体通过 | G6 正式完整导出基线缺口延期（原完整范围 FDE 实测 FAIL 保留、保持失败关闭）；D6 未授权；≠ 可上线 |
| `LUCY-013` | [外部目录单表读字段 Spec](../specs/lucy-20261113-external-catalog-column-read-spec.md)（EC-01–17） | **S5.func** | 2026-12-20 `external-catalog-ec14-17.test.ts` **7/7 PASS**（exit 0）；既有 [FDE 修复跑次](../qa/uat/suites/fde-packcheck-3b1c62af/runs/2026-11-19-codex-p157-fix-retest.md) `FIX-02 PASS（D5 受控降级）`：真实 Hive 自然 `DESC` 读 60 列、慢拒绝回退 7325ms；`UAT-SUITE-CATALOG-SCAN` 2026-11-19 hive-jd rerun（EXT-03-DUAL／EXT-05 lab PASS） | D5 受控降级边界；G6 正式完整导出延期；原完整范围 FDE 实测 FAIL 保留；客户生产 SelectDB 兼容归发布取证；≠ 可上线 |
| `LUCY-014` | [推断问询补算让出事件循环 Spec](../specs/lucy-20261117-inferred-turn-rebuild-yield-spec.md)（§8 SC-11–16） | **S5.func** | 2026-12-20 `inferred-turn-sc11-16.test.ts` **6/6 PASS**（exit 0）；FDE 修复跑次 §2／4：完整窗口 ≥20 万调用、三轮默认冷启动、3163 行原用户 50 级闭包收敛通过，真实 35s 两路径详情与流水编号一致、IRR 真实 SIGKILL、COLD R0／01–05 全通过 | 主体 v0.2-draft；O3 存量批量标脏未授权；P3 ↓ 与 SC-16 补偿受测范围边界；G6 延期／D5 边界；≠ 可上线 |
| `LUCY-015` | [大 Schema 接入 Spec](../specs/lucy-20261115-large-schema-ingestion-spec.md)（LS-01–24＋LS-26–30） | **S5.func** | 2026-12-20 `large-schema-ls19-24.test.ts` **6/6**、`prepare-schema-progress.test.ts` **17/17**（LS-26～29）、`schema-client-http.test.ts` **2/2**（LS-19/30 与 LS-20/26）、`schema-structure-batch.test.ts` **39/39**、`large-schema-ingestion-ls24.test.mjs` **6/6**；[UAT-SUITE-LARGE-SCHEMA](../qa/uat/suites/large-schema-ingestion/runs/2026-11-19-codex-p157-ff8e9c05.md) PASS（历史跑次）；FDE 修复跑次 `FIX-03／04／06 PASS（受控降级 D5）` | D5 边界（真实 MySQL 混合权限受控降级）；G6 延期；原完整范围 FDE 实测 FAIL 保留；历史 SCALE-09 偶发超时未归因；`UAT-SCALE-13` 历史 BLOCKED；≠ 可上线 |

## 2. 回归执行记录（2026-12-20）

```text
cd webui && PATH=/Users/forrest/.local/node-current/bin:$PATH npx vitest run \
  server/__tests__/audit-export-n26.test.ts \
  server/__tests__/external-catalog-ec14-17.test.ts \
  server/__tests__/inferred-turn-sc11-16.test.ts \
  server/__tests__/large-schema-ls19-24.test.ts \
  src/__tests__/prepare-schema-progress.test.ts \
  server/__tests__/schema-client-http.test.ts \
  src/__tests__/prepare-schema-structure.test.ts \
  server/__tests__/schema-structure-batch.test.ts
Test Files  8 passed (8) · Tests  96 passed (96) · exit 0

PATH=/Users/forrest/.local/node-current/bin:$PATH node --test scripts/uat/large-schema-ingestion-ls24.test.mjs
pass 6 · fail 0 · exit 0
```

逐文件：`audit-export-n26` 9／`external-catalog-ec14-17` 7／`inferred-turn-sc11-16` 6／`large-schema-ls19-24` 6／`prepare-schema-progress` 17／`schema-client-http` 2／`prepare-schema-structure` 10／`schema-structure-batch` 39（均 0 failed／0 skipped）。

## 3. 修改与镜像同步

- Spec／Plan：`lucy-20261020-v2p5-audit-increment-spec.md`（补 `阶段 S5` 与状态）、`lucy-20261113-external-catalog-column-read-spec.md`＋配对 Plan、`lucy-20261117-inferred-turn-rebuild-yield-spec.md`＋配对 Plan、`lucy-20261115-large-schema-ingestion-spec.md`＋配对 Plan（`S5.func`）
- 台账／镜像：`docs/backlog/README.md`（`REQ-030-041`／`055`／`059` 阶段 `S5.func｜`）、`docs/README.md`、`docs/plans/README.md`、`docs/governance/e2e-ledger.md`
- 未修改历史跑次或原始现场证据；未改 `main` 与运行代码。
