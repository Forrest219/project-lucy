# REQ-0220：访问日志问询追踪升级（接入类别、筛选计数、问询步骤时间线）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0220` |
| 类型 | 需求 |
| 优先级 | P1（`v0.43.0` 计划：问询追踪） |
| 阶段 | S4.1 |
| 目标版本 | v0.43.0（2026-12-12 委托人计划迁入） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。2026-12-09 委托人授权起草 Spec 套件，明示确认 v1.0 终稿（S2），并在 v1.1／v1.2 对抗审阅修订后明示定稿；同日明示「授权定稿…进入下个阶段」「计划 0.45 版本进行开发升级」＝**开发授权已获得**，同次确认交互评审 Q1–Q6 全部通过，允许按 Plan 改运行代码。2026-12-12 委托人计划迁入 v0.43.0，原授权与交互评审继续有效。PR #125（`1804c98a`）已合入后端读模型、水位、facets、抽屉/步骤详情及导出 `maxId`/`X-Export-Max-Id`；后续已合入 `Audit.tsx` 主列表增强 UI（`TraceFacetPanel`／`TraceCompletenessNotices`／`useTraceFacets` 已挂载）与 `atu-fixtures.mjs`／`atu-suite-runner.mjs`，现为 **S4.1** 待 UAT。2026-12-18 委托人确认 Q1–Q6 裁决：0.43 必做 15 项（ATU-R0、ATU-01–09、ATU-11–13、ATU-D、ATU-E；ATU-10 移出本版延至 v0.44／独立任务），夹具 scale 档不抬 target-10k，候选 v0.43.0 @ f55b9b68，测试基建按 Q3 批量授权；2026-12-18 Q5 镜像 digest 已冻结：候选 `sha256:2d1eb4bc359d84b215c2e4bdfab822889f80b36458feee2c842df94074461d42`、ATU 改前 Base `v0.42.3` @ `cdca3651` `sha256:41db0cccfa936186c7eb18edcdd378fa23716e0be6c7306eaf23ee458aa135d3`（[冻结记录](../../reviews/2026-12-18-req0218-req0220-image-freeze.md)）；2026-12-17 两个 run 仅作非验收参考记录；2026-12-18 第三轮隔离栈执行：`expected.json`（117 场景＝113 必做＋4 非出口 PERF；15 必做用例，ATU-10 延至 v0.44／独立任务）与 resolved manifest 已补齐并独立审计 46/46 AUDIT_PASS（**AUDIT_PASS≠UAT PASS**；G1–G11 夹具缺口如实披露）；官方 seed 实写 185 行；15 项必做 runner `--case all --strict` verdict=**BLOCKED**（exit 2：15 项全 BLOCKED、E1–E20 全 BLOCKED，缺 case-level 驱动证据）；scale 档 7 天 `inferred_turns`=18,394；不得 PASS，待补齐 case-level 驱动后严格重跑。（[第三轮报告](../../qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-18-lucy-atu-v043-third-round/report.md)；第二轮（19,586）与首轮（19,773）同样全 BLOCKED，[第二轮报告](../../qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-18-lucy-atu-v043-second-round/report.md)、[首轮报告](../../qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-18-lucy-atu-v043-first-round/report.md)）；导航改动仍只作提案，须委托人独立确认后才可改运行导航；≠ 功能合同收口；≠ 可上线 |

## 版本列车计划（2026-12-12）

委托人计划将本条与 REQ-0218、REQ-0219 未完成范围一起由原 v0.45.0 计划迁入 v0.43.0。v0.42.0 范围尚未定稿，本次登记不构成随 0.42 交付的主张；导航提案不随迁车纳入授权。

## 来源与背景

- 提出日期 / 来源：2026-12-09／委托人（xingchen）提供外部 Trace 系统截图，认为其分类与交互体验远优于 Lucy 当前访问日志，计划在 0.45 全面优化。
- 现象或痛点：访问日志没有接入方式维度（现有来源类型与调用来源是另外两个维度）；现有筛选无取值计数；问询详情看不到原话、完整入参与失败 SQL；先失败后成功、全部失败、预算终止、截断交付四种排查形态没有入口；调用导出续页、写入失败与对账缺口不可见。

### 2026-12-28 · 重建时连续冲突复核

- 用户在推断问询列表核查旧页时，成员重建会使读令牌失效。旧页和计数均返回 409，新令牌翻页与库中 75 条一致。
- [第三批前台复核](../../qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-28-trace-wave1-b3-legacy/report.md) 中两轮冲突后出现「计数未更新」，约 30 秒后列表轮询仍把 75 条替换为 127 条。手动刷新和并行纯 MCP 均可用。列表定时刷新独立于计数过期状态。
- 按 DTO-4 保留失败回归。在同一筛选下只允许一次自动重取，随后须保留列表、提供手动恢复及原列表回退。v1.3.1 补件与 Q3 测试授权未扩大运行范围，本批未改前台或导航。

### 2026-12-28 · Wave 1 第四批 DTO-4 有限授权

委托人确认按 DTO-4 修复连续冲突。两轮冲突后停止自动重取，保留列表与筛选，允许手动恢复及原列表回退。以第三批真实失败为对照，验证跨过轮询周期仍保持列表、筛选切换开启新轮、手动重取及原列表可用，同时复验纯 MCP。不改导航、后台读合同或其他交互。若无冲突也停止刷新或丢失正常访问路径，不能收口。

- [第四批复核](../../qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-28-trace-wave1-b4-dto4/report.md) 前台连续两轮冲突后跨过 30 秒轮询周期仍保留列表。手动恢复、原列表翻页及返回增强列表通过。未改导航。
- [第五批复核](../../qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-28-trace-wave1-b5-flush/report.md) 问询抽屉 traceSchema 查询串重复问号已修正并有回执。ATU-E 首次采到 14 组元素观察（覆盖 E1–E20，页面错误 0，并行 MCP 均成功），其中 8 组含待判定观察项；本批只记录观察，未改 ATU-v043 判定。

- 2026-12-31 委托人批准 CI 稳定性专项。#344 和 #345 暴露 DTO-4 两个视图的列表请求数异常。本地在过期提示出现时立即触发页面恢复和网络重连，修复前两种视图均可多发第三轮请求。沿用 DTO-4，同步暂停自动刷新。真实前台 Chrome 配合合成 HTTP 通过 6 项检查，跨 31.6 秒仍只有两轮，手动恢复、切换筛选和原列表回退可用。未复跑完整后台与纯 MCP，沿用原验收状态。

## 期望方向（非实现承诺）

- 在现有访问日志页内增加接入类别筛选、有限取值筛选计数与结果形态快捷筛选；现有筛选不改义。
- 问询详情展示原话、追问链与每步入参、SQL、输出摘要；不展示数据行。
- 分别明示当前写入健康、历史缺口与辅助记录淘汰；调用导出有后续页时提示并可下载下一页（读取现有续页响应头）；不改用量页。

## 非目标与边界

- 不对接、不承担外部 Trace 系统；截图只作体验参照。
- 不增删改一级分组、二级菜单与页内 Tab；更名「问询追踪」、增加「会话」Tab、并入调用监控只作提案。
- 数据来源依赖 [REQ-0218](REQ-0218-inquiry-question-capture.md)、[REQ-0219](REQ-0219-lucy-io-full-record.md)；视觉统一归 [REQ-0214](REQ-0214-lucy-0-45-ux-ui-unification.md)。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 配对 Spec / Plan：[Spec](../../specs/lucy-20261209-audit-inquiry-trace-upgrade-spec.md) · [Plan](../../plans/lucy-20261209-audit-inquiry-trace-upgrade-plan.md)
- 测试台：[UAT-SUITE-AUDIT-INQUIRY-TRACE-UPGRADE](../../qa/uat/suites/audit-inquiry-trace-upgrade/suite.md)（第二轮 BLOCKED：执行器已同步 v1.3.2 15 项，0.43 必做 15 项仍全 BLOCKED，[报告](../../qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-18-lucy-atu-v043-second-round/report.md)；首轮同样全 BLOCKED，[首轮报告](../../qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-18-lucy-atu-v043-first-round/report.md)）

## 0.43 开发交接补件（2026-12-12）

本批文档版 v1.3.1 已按委托人授权补齐开发交接设计；原合同和后继草案按主 Spec 分列，历史阶段及既有运行授权不变。0.43 独立结果槽 `ATU-v043` 2026-12-18 第三轮隔离栈执行已补齐 `expected.json` 与 resolved manifest 并独立审计 46/46 AUDIT_PASS（**AUDIT_PASS≠UAT PASS**；G1–G11 夹具缺口披露）；官方 seed 实写 185 行；15 项必做 runner verdict=BLOCKED（exit 2：15 项与 E1–E20 全 BLOCKED，缺 case-level 驱动证据），不得 PASS，不能用旧通过代填（[第三轮报告](../../qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-18-lucy-atu-v043-third-round/report.md)；[第二轮报告](../../qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-18-lucy-atu-v043-second-round/report.md)；[首轮报告](../../qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-18-lucy-atu-v043-first-round/report.md)）。字段/接口、执行器与夹具差集、Base/候选、owner和配套门见 [统筹Plan](../../plans/lucy-20261212-trace-development-handoff-plan.md)；新增命令已在第三轮隔离栈执行并留证（见第三轮报告）；Wm／Dto／Tr／Browser 等 case-level 驱动仍待实现，故 15 项必做全部 BLOCKED。

### 2026-12-28 · Wave 1 第五批抽屉请求修复

E9／E13 联验发现问询详情实际发出双问号，服务端未收到 traceSchema 参数。同一条 IQC-07 真实问询在 e61abd13e 两次 HTTP 200，双问号无 trace，单问号有原话、追问关系与步骤分页。委托人追加确认「本批只修抽屉地址并回归」。只消除重复分隔符，按解析后的参数、真实前台和 API 分列计时复核。保留原回退地址、筛选、导航及其他交互，缺口另记。
