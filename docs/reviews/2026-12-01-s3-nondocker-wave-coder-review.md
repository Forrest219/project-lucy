# S3 非 Docker 开发批次 · Coder Review（R-ND）

| 元数据 | 内容 |
|---|---|
| 文档名称 | S3 非 Docker 开发批次 Coder Review（T1/T2/T3 三轨） |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Claude（kscc CLI，Reviewer 席位，非作者） |
| 委托人 | xingchen |
| 基于材料 | docs/plans/lucy-20261201-s3-nondocker-wave-plan.md（v1.0）；git diff HEAD 全量；docs/qa/uat/INDEX.md 41 行；docs/qa/uat/suites/interactive-read-resilience/runs/2026-12-01-kscc-wave2-09ab.md；docs/reviews/2026-12-01-req0141-param-freeze-record.md；webui/server/display-snapshot.ts / admin/ops-step-uat.ts / admin/mcp-runtime.ts 现码 |
| 适用范围 | Wave 2 Docker 轨放行前的 Review Gate（R-ND）；覆盖 T1 代码轨、T2 文档轨、T3 lint 轨本次 diff |
| 输出位置 | docs/reviews/2026-12-01-s3-nondocker-wave-coder-review.md |

## 总体结论：PASS

三轨 diff 逐条可追溯到计划与委托人裁定，无 BLOCK、无 CHANGE。验证抽查全过（3 测试文件 28/28、`tsc --noEmit` 退出码 0）。已知遗留按计划登记，不阻断。

## 逐轨发现

### T1 代码轨 — 通过

| 级别 | 位置 | 发现 | 建议 |
|---|---|---|---|
| SUGGEST | webui/server/display-snapshot.ts:1668 | `DISPLAY_UAT_HOLD_MAX_MS=900_000` 注释引用「rsr-arm23.mjs F-R3-1 残余记录」，但 rsr-arm23.mjs 现存调用仍是 `holdMs: 60000`；引用指向的是残余问题记录而非该脚本现状，表述可更精确 | 可不改；如改，注明出处为跑次残余记录而非脚本本体 |

核对证据（无问题项）：

- **常量收口两处上限**：`setDisplayUatHolds` 过滤器（display-snapshot.ts:1677）与路由校验（ops-step-uat.ts:106）均已改用 `DISPLAY_UAT_HOLD_MAX_MS`，无残留硬编码 60_000（全仓 grep 确认其余 60_000 均为无关 TTL）。
- **生产路径不可达**：`registerOpsStepUatRoutes` 首行 `if (!isOpsStepUatEnabled()) return;`（ops-step-uat.ts:79），仅 `LUCY_OPS_STEP_UAT=1` 时注册；扣留只影响本进程展示快照降级（grace/stale），不触碰权限判定与写入路径。60s→900s 放宽仅扩大 UAT 注入能力，生产缺省环境面为零。
- **冻结参数 pin 正确性**：display-snapshot.ts:99-106 派生关系与断言一致——`FULL_DIGEST_FRESH_MS=600_000+30_000=630_000`、`METADATA_FRESH_MS` 同值、`METADATA_GRACE_MS=630_000+120_000=750_000`、`FULL_DIGEST_GRACE_MS=630_000+180_000=810_000`、`WATCHER_DEGRADED_RECONCILE_INTERVAL_MS=30_000`、`WATCHER_DEGRADED_FRESH_MS=30_000+5_000=35_000`。与冻结记录及 R1 D1 裁定一致。测试以导出常量断言而非魔法数重抄，pin 语义正确。
- **越界拒绝测试有效性**：900_001 触发 `integerInRange` 上界 → 400；850_500 非整数 → 400；850_000 合法通过。覆盖上界两端＋类型边界，用例有效。
- **REQ-0132 §2.1 / P1-75 / P1-81 兼容**：630s 新鲜窗是 600s 事件驱动全量摘要 fallback＋30s 抖动的派生值（REQ-0132 §2.2 事件驱动口径未动）；grace 行为合同未变，仅绝对边界右移，与 Spec §2.5 新增修订指针互证。mcp-runtime.ts `withProbeTiming` 只透出 `localCongestion/scheduleLagMs/phase/elapsedMs`，不透 `startedAtMs`，符合 REQ-0141「非敏感 timing」注释口径；P1-81 探针消费面（`timing?.localCongestion` 归因）未受影响。
- **测试实跑**：`npm --prefix webui test -- server/__tests__/role-save-resilience.test.ts server/__tests__/ops-step-uat-guard.test.ts server/__tests__/mcp-runtime-status.test.ts` → 3 files / 28 tests 全过；`npx tsc --noEmit`（webui）→ 退出码 0。

### T2 文档轨 — 通过

- **Spec 头部状态行**：逐句对照事实源——INDEX.md 41 行载「09-A/09-B 2026-11-30 wave2 PASS；2026-12-01 W2-B 补跑 BLOCKED；旧 wave2 PASS 不再单独结转为本轮自有隔离 Docker 口径证据」，状态行新表述（X1 对账完成／X2 已入库／BLOCKED 登记／X6 未跑／SC-09、SC-10 未过）逐条一致，无超出现值的主张。
- **§2.5.1 grace 行修订指针**：措辞「宽限带宽 120s/180s 不变、绝对年龄边界右移为 750s/810s、偏移解释」与冻结记录裁定 2 一致，格式沿用 REQ-0132 同款修订指针惯例。
- **冻结记录末尾裁定补记**：三条与委托人裁定（参数采纳／附录 A 指针／注入器列 W3-B 前置）一一对应；明确「待确认 2/3/4 维持待裁定」，未越权代决；补记为追加式，未改写历史正文，未推翻既有跑次登记。
- 附录 A 现有 `metadata_overdue`/`digest_overdue` 两行的「120 秒／180 秒」为**带宽**表述，与新指针不冲突（修订指针落在 §2.5 grace 行而非附录 A 行内，与裁定 2 的落点一致）。

### T3 lint 轨 — 通过（一处登记项）

| 级别 | 位置 | 发现 | 建议 |
|---|---|---|---|
| SUGGEST | docs/plans/lucy-20261201-s3-parallel-closure-multi-agent-plan.md:24 | 「开工前置」称按编排表「启动条件」列，但 Wave 2 表实际列名为「轨／需求／任务／验证方式／备注」，确认点（G-P79/G-SOAK/G-Task7）落在正文与备注列 | 下次触改该文件时把措辞对齐为「备注列及正文显式确认点」；不为此单独改文件 |

核对证据：

- req0145-0141 plan 补节：G1–G6 门禁实际存在（258–263 行）、§10 Spec 覆盖自检存在、ALP-01–08／SC 编号与原文一致、「目标出口」元数据行实际存在（10 行）且完成定义转引无误——补节内容忠实，无虚构承诺。
- s3-parallel-closure plan 补节：状态行、验收（R1–R3＋Wave 4 汇总）与正文 Wave 编排、不可收口出口一致；「启动条件」措辞漂移见上条 SUGGEST。
- README 新索引节：三条现值描述（v1.1 编排、v1.0 草案、T1/T2 完成＋Review Gate）与两份 plan 元数据及本 wave plan 状态行一致；「≠ 功能合同收口；≠ UAT PASS；≠ 可上线」登记纪律齐备。
- T2/T3 未触碰任何运行代码（diff 确认仅 docs/）。

### 边界核实 — 通过

git diff HEAD 全量核对：T1 仅触碰 `webui/server/display-snapshot.ts`、`webui/server/admin/ops-step-uat.ts` 及三个测试文件；未触碰 `webui/src/pages/admin/`、`navigation.ts`、P1-75 banner 代码（display-http.ts / 前端页面零改动）、`AgentList.tsx`、`webui/_recon*.mjs`。`setStatus` 中 setStatus 相关面无漂移。

## 验证抽查记录

| 命令 | 结果 |
|---|---|
| `npm --prefix webui test -- server/__tests__/role-save-resilience.test.ts server/__tests__/ops-step-uat-guard.test.ts server/__tests__/mcp-runtime-status.test.ts` | 3 files / 28 tests passed |
| `npx tsc --noEmit`（webui） | 退出码 0 |
| `npm run lint:spec-docs` | FAILED（仅 1 项基线外：REQ-0142 interaction-contract 豁免 Spec 缺少配对 Plan，见遗留项） |
| `npm run lint:inventory-stage` | passed（681 files） |
| `node scripts/uat/check-e2e-ledger.mjs` | PASSED |

注：T3 验收「三命令退出码 0」中 `lint:spec-docs` 当前未达，唯一 FAIL 为下述已登记内容性缺口，属计划明示「登记待裁决、不代决」范围；缺口语径按 plan T3 约束不修。

## 遗留项（登记，不阻断本轮 PASS）

1. **REQ-0142 unhardcode spec interaction-contract 豁免缺配对 Plan**（`lint:spec-docs` 唯一 FAIL 项）——内容性缺口待委托人裁决（补建配对 plan 或写入 `spec-plan-doc-baseline.json` 存量豁免）；本轮按计划不处理。
2. AgentList.tsx 未提交改动与 `webui/_recon*.mjs` 等 12 个未跟踪临时脚本——既有遗留，本轮未触碰，保留不动。
3. `lint:spec-docs` 全绿依赖遗留项 1 的裁决结果，Wave 2 放行不受其阻断（plan R-ND 验收口径为「BLOCK 项回 Builder 修复」，本项非 BLOCK）。

## 不可主张重申

本 PASS ≠ 功能合同收口；≠ UAT PASS；≠ 可上线；≠ P1-75 G1/G2 封存。Wave 2 Docker 轨放行仍以宿主负载窗与镜像重建为前置。
