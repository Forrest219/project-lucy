# REQ-0273 S5 功能合同收口记录

| 字段 | 内容 |
|---|---|
| 稳定 ID | `REQ-0273` |
| 标题 | 行级策略支持自定义 SQL 条件（同一角色内的 OR 与 NOT IN） |
| 目标版本 | `v0.43.0`（原排期 `v0.44.0`，已随 PR #123 提前合入） |
| 日期 | 2026-12-17 |
| 闭口层级 | 功能合同（S5；≠ 可上线；≠ 发布取证） |
| 最终判定 | **PASS WITH FINDINGS** |
| 候选提交 | 首轮 `80f2c892`（BLOCKED）→ 展示／核对修复 `26db039d` → 列类型与 Hive 明细适配 `f412663e` → Hive 明细计数别名 `33bf71ab`（`gitDirty=false`） |
| 候选镜像 | `project-lucy:req0273-uat`（`sha256:5dfd478aaf5b4abc0ef9c54eab0dc6e2411f032c36c12f07a6ee2c15193421b5`） |
| Spec / Plan | [Spec](../specs/lucy-20261215-row-policy-sql-conditions-spec.md) · [Plan](../plans/lucy-20261215-row-policy-sql-conditions-plan.md) |
| UAT 证据 | [S5 收口跑次](../qa/uat/suites/row-policy-sql-conditions/runs/2026-12-17-33bf71ab/report.md) · [首轮底账](../qa/uat/suites/row-policy-sql-conditions/runs/2026-12-16-80f2c892/report.md) |

## 1. 验收逐项核对（SC-01–SC-18）

| SC | 覆盖范围 | 证据来源 | 结果 |
|---|---|---|---|
| SC-01 | 多形态输入编辑、保存、回读与再编辑；旧配置有损切换禁用 | 终候选 `remaining-closure.json`／`final-closure-run.json` SQL-01、SQL-09；`req0273-row-policy-sql.test.ts` | PASS（Finding F-05） |
| SC-02 | 非法语法／非 DNF／空组／空列表／NULL／跨来源／度量／类型不匹配／未支持引擎稳定拒因零泄漏；只读写入拒绝 | 终候选 `final-closure-run.json` SQL-02、`remaining-closure.json` SQL-02、`extended-arms.json` SQL-02-typeMismatch | PASS |
| SC-03 | E1–E27 交互与计时 | 终候选 E16／E22 故障注入＋4 个前台 1920×1080 里程碑计时；其余 E 项见首轮 §3（E7／E8 无前台证据） | PASS（Finding F-02） |
| SC-04 | 预览三模式与双标志优先级；确认并发绑定 | 终候选 `final-closure-run.json` SQL-04、SQL-13；首轮 `sql13-paired.json` | PASS |
| SC-05 | 夹具真值逐步、模板／个人限制／全行角色叠加、跨工具同来源合并 | 终候选 `final-closure-run.json` TRUTH／SQL-05／SQL-14 | PASS |
| SC-06 | MySQL 纯 MCP 聚合与 9 行明细逐项一致 | 终候选 `remaining-closure.json` SQL-06、`final-closure-run.json` SQL-06 | PASS（Finding F-03） |
| SC-07 | Hive 聚合与冻结明细 9 行逐项一致、缺分区 fail-closed、隔离替身无分派 | 终候选 `extended-arms.json` SQL-07-hiveDetail、`remaining-closure.json` SQL-07、`req0273-hive-detail-and-doubles.test.ts` | PASS（Finding F-03） |
| SC-08 | 撤权即拒、恢复可用、伪造与未授权不放宽 | 终候选 `final-closure-run.json` SQL-08 | PASS |
| SC-09 | 三次重存、复制、重启持久、旧客户端覆盖拒绝、旧模板与个人限制拒新语法 | 终候选 `final-closure-run.json` SQL-09、`extended-arms.json` SQL-09、`remaining-closure.json` SQL-09 | PASS（Finding F-05） |
| SC-10 | 提交前失败／提交后延迟／展示过期／重复提交回执与审计脱敏 | 终候选 `final-closure-run.json` SQL-10、`browser-fault-e16-e22.json`、首轮 `audit-leak-fields.json` | PASS |
| SC-11 | 三种回退：无 v2／可无损转换／不可转换阻断与检查点重放 | 终候选 `isolated-downgrade.json` 8/8、`remaining-closure.json` SQL-17、`legacy-direct-read.json` 7/7 | PASS（Finding F-05） |
| SC-12 | 两引擎输入硬上限与超一值、执行限额边界、R0 与 `UAT-MIP pr` | 终候选 `final-closure-run.json` SQL-12、`remaining-closure.json` SQL-12、`mip-scale-precheck-r5/r6/r7.txt`、`mip-pr-r2-summary.json`；定向单测 | PASS（Finding F-01／F-04） |
| SC-13 | 确认并发四路径与相关／无关依赖配对 | 终候选 `final-closure-run.json` SQL-13；首轮 `sql13-paired.json` | PASS |
| SC-14 | 跨工具同来源双向顺序一致、Explain 脱敏 | 终候选 `final-closure-run.json` SQL-14；首轮 `retest-sc14-sc18b.json` | PASS |
| SC-15 | Explain 白名单骨架、错误／报告／重试／审计零策略值 | 终候选 `final-closure-run.json` SQL-10／SQL-15 | PASS |
| SC-16 | 边界表独立真值与元数据保守判定 | 终候选 `extended-arms.json` SQL-16.bound.*、`final-closure-run.json` SQL-16；定向单测 | PASS（Finding F-05） |
| SC-17 | 持久加载 fail-closed、三步降级写窗、阻断与旧解析器直读 | 终候选 `remaining-closure.json` SQL-17、`isolated-downgrade.json`、`legacy-direct-read.json`；定向单测 | PASS（Finding F-05） |
| SC-18 | 撤权提交后失败／重放、检查点水位与四类完整性阻断、切回冻结写 | 终候选 `final-closure-run.json` SQL-18；首轮 `retest-sc14-sc18b.json`／`sql18-gap.json`；定向单测 | PASS（Finding F-06） |

## 2. 首轮阻塞项闭环

- **SQL-12／MIP**：规模基线（含 Hive 605 表）16/16 维度 PASS；`UAT-MIP pr` MCP lane 17 组×20＝340 attempts、`absolute PASS` 17/17、`correct 20/20`、`failed 0`，首次无已接受基线故整体 `SEED_ONLY`。
- **SQL-17／11**：不可转换 v2 阻断入口 409 `downgrade_blocked_non_convertible_v2`；隔离可转换降级 8/8（`postDigest===expectedPostDigest`、v2 残留 0、`readyForLegacyVersion=true`）；旧 0.42 镜像直读 7/7 fail-closed（`row_policy_invalid_key`、rowCount 0），无关来源仍可查。
- **SQL-07**：`f412663e`／`33bf71ab` 修复后 Hive 冻结明细返回 200，9 行 id 与 MySQL 逐项一致；缺分区 `hive_partition_predicate_required`。
- **E16／E22**：保存回执 `persisted:true／runtimeAck:false` → 「正在确认 MCP…」→ 超时「生效仍待确认」→「再次核对保存结果」触发真实状态查询 `committed` 并清理面板；表清单与单表详情 503 故障注入后重试恢复；`consoleErrors` 空，7 张截图。

## 3. 保留 Finding（不影响 S5）

- **F-01 MIP 口径**：仅 MCP 对照 lane；首次无基线 → `SEED_ONLY`；不主张中位数相对判定、正式 P95，未跑 Agent lane。
- **F-02 E 全扫候选一致性与 E7／E8**：E1–E27 全量前台扫为候选 `80f2c892`；终候选复跑 E16／E22 与 4 个前台里程碑计时；首轮与本跑次均未取到 E7（局部成功不得跳过全量确认）与 E8（「应用」不落库、确认保存防重复）的独立前台证据，仅由 `role-detail-row-policy-save.test.tsx`／`req0273-sql-apply-preview.test.tsx` 覆盖相邻行为。
- **F-03 脚本形状**：`final-closure-run.json` 中 SQL-06 明细／SQL-07 冻结明细的 `false` 源于 `dimensions:["…"]` 形状不符 schema，非产品失败；同候选合法形状取证通过。
- **F-04 执行限额与 4 MiB**：16 个人限制、64 组、512 总量与编译输出 4 MiB 兜底由定向单测覆盖；实库覆盖 16 分支／32 谓词与输入硬上限。
- **F-05 单测代真项**：旧配置无损禁用、元数据／排序规则保守判定、降级期篡改阻断、只读身份写入 401、SQL-09 复制需独立 preview token。
- **F-06 SQL-18 终候选负例**：tamper 注入因 `spawnSync docker ENOBUFS` 未完成；四类完整性阻断与冻结写由首轮证据与定向单测覆盖。

## 4. 收口门禁复核（2026-12-17）

| 门禁 | 结果 |
|---|---|
| `npm run lint:spec-docs` | exit 0（仅既有 `arch-align` 提示，无新增形态违规；S5 状态漏斗／`inventory-stage`／backlog 完整性通过） |
| `npm run lint:uat-verdict` | exit 0（套件行 142；strict 违规 0；legacy 告警 37） |
| `npm run lint:e2e-ledger` | exit 0（勾连行 171；违规 0） |
| `npm run lint:terminology` | exit 0（1429 files passed） |
| `npm run lint:ia-boundary` | exit 0（passed） |
| `npm run lint:evidence-redaction` | exit 0（新增证据仅 JSON／TXT／PNG，无凭据与策略字面量） |
| `bash scripts/gates/run-spec-suite.sh` | exit 0（`lint:spec`＋`lint:spec-docs`＋`lint:uat-verdict`＋`lint:e2e-ledger`） |

本分支基线不含 `lint:codename-freeze`（该脚本在 REQ-0260 分支引入），未列为本条门禁。
