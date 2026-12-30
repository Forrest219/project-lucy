# REQ-0286：升级/重启后明细主路径就绪自检与恢复引导

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0286` |
| 类型 | 事故修复 |
| 优先级 | P0 · 升级阻断 |
| 阶段 | S5｜v1.3 功能合同已收口（隔离 Docker lean + 真实前台 Chrome + mip local PASS WITH FINDINGS；≠ 可上线） |
| 目标版本 | [v0.45.1 增补](../README.md#p0-0451) |
| 授权边界 | 2026-12-30 委托人批准纳入 v0.45.1 并定稿。本轮开发授权已获得，含代码修复、验证与 CI，按实测逐项推进至 S5。未授权出包或生产部署。 |
| 本次合同 | LUCY-027 · [Spec](../../specs/lucy-20261218-upgrade-restart-detail-readiness-self-check-spec.md) · [Plan](../../plans/lucy-20261218-upgrade-restart-detail-readiness-self-check-plan.md) · [UAT](../../qa/uat/suites/upgrade-restart-detail-readiness/suite.md) · [v1.3 跑次](../../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-30-req0286-v13-s5/report.md) · [S5 收口](../../reviews/2026-12-30-req0286-v13-s5-closure.md) · [终审](../../reviews/2026-12-30-v0451-contract-review.md) |
| 历史判定 | v1.2 · v0.44.1 · S5，原 URD-R0、01～10 PASS，历史浏览器及复测报告保留 |

## 来源与背景

### 2026-12-30 · 升级后多源明细恢复与就绪状态校准

- 任务：升级、索引同步及重启后，获授权用户能以原参数读到真实明细。管理员能识别阻塞所在阶段并执行正确恢复动作。
- 依据：已发布、连接已加载和真实明细成功是三个不同事实。分别验证配置、真实行粒度、分区和执行结果。
- 决定：本条统筹原请求验收。0308、0309 分别约束连接选项与就绪快照，0236、0255 约束 Hive 和 Doris 路由，0299 约束重复行。0363 的逐源确认只证明装载，不能代替真实执行。 [核心样例](../../qa/uat/suites/upgrade-restart-detail-readiness/cases.md#upgrade-0451)。全部合成请求和独立对照逐源通过。若某组原配置非法，保留原拒绝，单列治理纠正后的原请求复测。缺配置等价证明或缺任一组恢复证据时阻断。

### 原版背景与决定（按当时版本保留）

- 提出日期 / 来源：2026-12-18，现场复测 QA–043–B6EE54B1（Lucy 0.43.0，KTX 0.16.0，提交 `b6ee54b1f43b343508853f4d3607d60f35bddfd6`，`gitDirty=false`）。材料：`~/Nutstore Files/WIP@坚果云/lucy 升级相关/20-现场故障与取证/20261218-升级后明细与问答复测/` 下 `检查报告.md`、`_notes.md`、`证据/`、`20261218-升级后复测-分析报告.md` 与 `20261218-产品能力提升计划.md`。
- 现场现象（证据等级：现场复现 + 管理端审计；根因未定）：
  - 14:24–14:55，三张 Hive 表、订单、员工、获客的逐行无度量明细均在查库前被拒，`field_exposure_unavailable`；同表带度量汇总正常。
  - 14:55 前后待发布文件 0、`baselineState=ready`、`baselineGeneration=120`；`POST /api/semantic-assets/reindex` 扫描 3444、更新 0、删除 0、退出码 0，基线代次 `120 → 121`，随后五张样表返回原始明细。
  - 15:06 同步后健康仍报 `reload_required`，`verificationCheckedAt`/`reloadFinishedAt` 仍停在 `2026-12-14T08:28:12Z`；当时健康列出 5 个已加载连接、另 8 个未知，而 12-14 记录写 14 个已加载。检查开始前后进程已运行约 246 秒（检查前不久重启过），15:31 左右另有进程更替迹象，15:59:41 恢复后 uptime 52 秒。
- 仓库现状（对照 `main` @ `2e9549c4`）：
  - [REQ-0212](REQ-0212-detail-query-needs-sync-index-guidance.md) 已于 2026-12-18 升 S1 草案（v0.44.0 在途）：管理侧发布权威横幅 + 「同步索引并生效」直达 + MCP 脱敏 `detail_reason`/非误导回执；未获开发授权。
  - [REQ-0225](REQ-0225-publish-authority-observability-and-recovery.md) S5 功能合同（`ae11df4f`，2026-12-09）：基线保护、上传不挤出基线、只读诊断 API `GET /api/semantic-assets/publish-authority`、P6 重建索引生效状态、P8 无度量变化时写 `semanticExecutionStatus=confirmed`；但 **P3 启动期自检横幅／管理侧 UI 明确不在收口出口**。
  - [REQ-0235](REQ-0235-semantic-generation-observability-fix.md) S5 scoped：D1 reload 验证通过后的摘要戳对齐与内存锁释放；D2 内部异常细分。其前提是 reload 已验证；升级/重启后尚未验证时的陈旧就绪态不在其闭环。
  - `webui/server/proxy/detail-grain.ts` `captureDetailGrainView` 的拒绝在内部区分 `source_unresolved` / `proof_not_proven` / `generation_mismatch` / `admission_denied` / `view_stale`，对外收敛为笼统拒绝；现场无法从返回判断停在哪个 stage。
  - `webui/server/index.ts` `/api/semantic-assets/reindex` 即使 `updated=0` 也走发布窗口、消费证据与基线推进，并按 REQ-0225 P6/P8 写 `confirmed`；无度量/描述变化时不触碰执行层。
- 初步判断（**未验证**）：零更新 reindex 解闸与「健康仍 `reload_required`、验证时间停在 12-14」同时出现，说明语义发布权威判定与执行层重载就绪展示是两套状态，但管理侧与问数侧没有把它们统一解释给用户；上游原因候选包括升级前基线所指发布记录缺 `semanticExecutionStatus`（REQ-0225 E9/P8 邻域）或重启后准入/视图陈旧。
- 第一性原理核对：合法升级/重启后，主路径（问数）不应在无提示、无明确恢复动作的情况下只挡无度量明细；同时 fail-closed 契约不得放宽。

## 期望方向（非实现承诺）

1. **升级/重启后只读自检**：启动（含升级后首次启动）或人工触发时，只读核验每个受影响来源的发布权威（基线所指发布、服务代次绑定、`semanticExecutionStatus`、恢复标记）与执行层重载就绪（已验证连接数 / 配置连接数、验证时间）；输出机器可读结论，不泄露本地路径、内部凭据或未授权对象名，不改基线、不自动 reindex。
2. **管理侧可执行引导**：当自检发现明细主路径处于保护性拦截时，展示准确状态与可执行恢复动作（如「同步索引并生效」「执行层重载校验」），并区分「带度量聚合可用 / 无度量明细受限」；仅管理员可点执行动作，非管理员只见只读提示；不后台静默触发。与 REQ-0212 的管理侧横幅/Direct action 共用同一判定源（`GET /api/semantic-assets/publish-authority` 或其后继统一判定），不建第二套口径。
3. **健康与就绪状态一致可解释**：`runtime-status` / 健康端点 / `publish-authority` 诊断应能说明「`reload_required` 的原因」「已加载 vs 配置连接」「验证时间为何陈旧」「它是否影响聚合、是否影响明细」；避免「全绿但无提示」或「图标陈旧却与明细可用性无关联说明」。
4. **手动同步索引语义显式化**：对 `updated=0` 但推进基线代次/重新确认执行层的情况，响应与发布历史明确标注「已重新确认代次；无内容变更」；并明确恢复完成后的状态刷新是否同步更新健康与验证时间。**是否应让零更新同步推进代次（现场 120→121）由委托人裁定（D1）**；若不推进，须另给可执行的「重新确认生效」动作。
5. **拒因可取证**：与 REQ-0212 `detail_reason` 白名单同源，覆盖现场可能命中的 stage（如 `proof_not_proven` 子态 / `generation_mismatch` / `admission_denied` / `view_stale` / 内部异常），确保现场无需源码即可定位。
6. **验收同时覆盖约束与合法路径**：未完成同步/权威未证明时无度量明细仍 fail-closed；按引导完成恢复后同一请求原样成功；升级/重启后无需人工 reindex 即可用，或仅需一次可见、可执行的管理端恢复动作。

## 非目标与边界

- 不放宽 `REQ-0183` fail-closed 契约，不修改 ACL、字段暴露或行策略，不引入读时自动恢复/启动时偷改基线（沿用 2026-12-09 裁定）。
- 不重复实现 REQ-0212 已承接的 MCP 拒绝文案、`detail_reason` 与 `lucy_explain_query` 一致化；本条与其边界是「升级/重启就绪自检、状态一致解释与恢复动作闭环」。
- 不改变生产客户配置，不自动执行生产重载/回退/改权限。
- 不宣称 `reload_required` 一定等于明细拦截原因；归因须以取证为准。

## 已裁定项（2026-12-18）

- **D1 保留推进代次，并显式化**：`updated=0` 仍推进基线代次（现场 120→121）保留；须在本条 S1 Spec 中把「无内容变更也重新确认代次」写入响应、发布历史与管理侧展示，并明确恢复后健康与验证时间的刷新口径；不后台静默触发、不放宽 fail-closed。
- **D2 新立 REQ-0286**：不并入 REQ-0212／REQ-0225；与 REQ-0212 共用 `publish-authority` 判定源与 `detail_reason` 白名单，不建第二套口径。
- **D3 挂入 `v0.44.0`**：2026-12-18 裁定挂入（S0 草案，未立 Spec，不计入 12 份独立 Spec 名单）。
- 裁定全文见草案包 `20261218-裁定记录.md`（不入 `docs/backlog/entries/`）。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)（2026-12-18 入池）
- 关联需求：REQ-0212（同步索引引导与拒绝回执）、REQ-0225（发布权威可观测与恢复，P1–P8）、REQ-0235（语义执行世代观测与 ops-evidence 就绪态）、REQ-0209（服务级可观测）、REQ-0228（ops 只读探针）、REQ-0259（失败解释与恢复指引）、REQ-0284（MCP 错误信封一致）
- 现场证据：`证据/明细与汇总.json`、`证据/同步前diff.json`、`证据/同步索引响应.json`、`证据/同步索引后明细.json`、`证据/版本与健康.json`、`证据/已同步Hive明细.json`
- 配对 Spec / Plan / 测试台：[Spec v1.2](../../specs/lucy-20261218-upgrade-restart-detail-readiness-self-check-spec.md) · [Plan v1.2](../../plans/lucy-20261218-upgrade-restart-detail-readiness-self-check-plan.md) · [v1.0 S2 评审](../../reviews/2026-12-19-req0286-s2-adversarial-review.md) · [v1.2 S2/S3 评审确权](../../reviews/2026-12-22-req0286-v1p2-s2-review-and-s3-auth.md) · [UAT-SUITE-UPGRADE-RESTART-DETAIL-READINESS](../../qa/uat/suites/upgrade-restart-detail-readiness/suite.md)（v1.1 PASS：[Wave 1](../../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-20-req0286-lean-docker/report.md) · [Wave 2 复验](../../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-20-req0286-urd05-06-rerun/report.md)；v1.2 热修 PASS：[2026-12-22-req0286-v1p2-hotfix 报告](../../qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-22-req0286-v1p2-hotfix/report.md)，候选 `668370b2`，URD-R0/01–10 全 PASS、回归单测 13 文件 183/183）
