# Lucy × Moz 多 Agent 并行执行计划

| 元数据 | 内容 |
|---|---|
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [产品愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) |
| 设计章节 | [工作台状态与反馈](../../webui/docs/design-system/16-patterns-states.md) |
| 文档类型 / 版本 | Roadmap · 跨仓依赖与验收任务板 / v0.2 |
| 日期 | 2026-12-27 |
| 状态 | 已授权执行，W0–W1 已有成对候选，W2–W3 部分验证，W4 待门禁 |
| 授权边界 | 委托人批准 W0–W4，允许提交、推送、提 PR。经独立复核、检查与验收通过后方可顺序合入两仓 main。Moz #17 仅作为 S3 开发和联调基线，合入前仍须核对 main。未授权代替业务确认、生产调度、部署或发布。 |
| 关联需求 | [REQ-0248](../backlog/entries/REQ-0248-moz-handoff-export.md)、[REQ-0249](../backlog/entries/REQ-0249-moz-publish-staging-and-acl-prefill.md)、[REQ-0250](../backlog/entries/REQ-0250-moz-freshness-and-unified-journey.md)、[REQ-0306（#208 分支）](https://github.com/Forrest219/project-lucy/blob/909c98d8a52c3824db2e00ba384ee2766e74554c/docs/backlog/entries/REQ-0306-data-modeling-async-orchestration-and-preview.md) |
| 适用范围 | [v0.50.0 能力测试](../releases/v0.50.0-scope.md)，PostgreSQL + Excel/API，默认关闭。项目自有迭代照常推进。 |
| 架构对齐 | MCP §6.3 · AUTH-06 · 治理面 §2 · ADJ-004 · ADJ-005 |

## 产品取舍

任务：消费侧 Agent 移交获准的源表上下文，治理侧 Agent 提交加工成品，管理员核对血缘与权限后审批。

取舍：本轮验证 PostgreSQL 同单回流、预演和刷新，保留手动发布与默认关闭路径。跨库抽取仍待单独实施。

可验证结果：同键重放只产生一批，未审批时业务用户不可见，批准后授权问数可用，关闭模块后已发布资产仍可读。

## 1. 目标和分工

把一笔真实移交从 Lucy 问数追到 Moz 加工，再追到 Lucy 审批后的首次授权问数和次日刷新。**先分别证明“建档后能完成确认并续跑”和“只有 Lucy 确认建批才记送审成功”**。这两项可并行验证，任何一项失败都保留故障证据，另一项继续。日常问数与手动语义发布始终可用。

按 **1 名协调者 + 3 名并行 Agent** 分配。表中编号用于派发和交接。启动后每个任务只设一个写入者，其他人通过差异建议和用例反馈。

| 角色 | 唯一写入范围 | 首轮交付 | 后续责任 |
|---|---|---|---|
| P · 总协调 | 本任务板、双仓批次记录、共享索引与台账汇总。各仓独立文档 worktree | 确定双 SHA、授权清单、冲突清单及合同待决项 | 分派、复核证据、管理合入顺序与范围漂移，向委托人汇报 |
| L · Lucy | Lucy 融合专项 Spec/Plan 及获准的 server、工作台、测试和 Compose 差异 | L1 处理 #193 基线与暂存入口，输出可独立联调候选 | L2 新鲜度与发布恢复，L3 在 L1/L2 基线上接 #208 |
| M · Moz | Moz 相关 Story/Spec 正文及获准的 dw、dags、tests 差异 | M1 隔离导出回执与 M2 建档阻塞，提交两份失败用例结果 | 先做主干可独立验证的回执，再处理依赖 v0.11 的 Worker |
| Q · 独立验收 | 独立夹具、跨仓测试矩阵、原始证据、复核意见 | 不依赖开发分支完成修复，先复现两项故障并建立对照 | 独立验证候选与合并结果。若 Q 编写了待评产品代码，换未参与该代码的复核者 |

P 不代替业务负责人确认口径，不代替管理员批准发布。L、M 不互改对方仓库。Q 只读候选代码，报告不得自改产品。共享文件如 Lucy 需求池、UAT INDEX、suite-faces、e2e-ledger 和 Moz Spec/Story 索引由 P 收集各线差异后在相应批次同 PR 集成；交接时先释放写权。独立终审沿用[现行规则](../governance/spec-and-ledger-governance.md)。

## 2. 开工前置和基线

### 2.1 已核对快照

| 轨道 | 2026-12-27 起点 | 执行约束 |
|---|---|---|
| Lucy main | `282c0aefb`，I1 [#189](https://github.com/Forrest219/project-lucy/pull/189) 已合。需求台 I1 S3、I2/I3 S2 | 主干没有 I4 条目。同步 #208 的 REQ 正文和索引前先复核编号及范围 |
| Lucy I2/I3 | [#193](https://github.com/Forrest219/project-lucy/pull/193) Draft，`44382a272`，基于 #189 旧分支，分支 S3 | [CI 失败](https://github.com/Forrest219/project-lucy/actions/runs/51112889342/job/157837791627)，Vitest 分片 1 的 SQLite 编辑连接断言。先在同基线对照，未归因到融合 |
| Lucy I4 | [#208](https://github.com/Forrest219/project-lucy/pull/208) Draft，`909c98d8a`，基于 #193，分支 S3 | [CI 成功](https://github.com/Forrest219/project-lucy/actions/runs/51266662314)仅覆盖旧堆叠基线。两 PR 分别缺 main 221 个提交，模拟合并各有相同 6 个冲突文件，只在 L1 解一次 |
| Moz main | `218e8ab`，[#16](https://github.com/Forrest219/project-moz/pull/16) 已合，[SPEC-004/005/006](https://github.com/Forrest219/project-moz/blob/218e8aba03b844c224b725777dcabcf0baf339c8/docs/specs/README.md#L13-L21) 对应 US-019/020/024 | M1 从 main 验证，避免先引入 Worker 和 v0.11 依赖 |
| Moz I4 | [#17](https://github.com/Forrest219/project-moz/pull/17) Draft，`aadd25d`，[CI 成功](https://github.com/Forrest219/project-moz/actions/runs/51262924540)，已包含 v0.11 `9b6d0fd` | [SPEC-007](https://github.com/Forrest219/project-moz/blob/aadd25d115d3b8c748419341fbab505cae5cba10/docs/specs/spec-007-async-modeling-worker-and-preview-bridge.md#L8-L21) 写 ready、未获授权、US-025+ 待补。v0.11 尚未进入 main |

### 2.2 启动条件

- **P0** 核对远端 main、PR base/head、必检和最新评论，记录 `git worktree list`、`git status -sb`、两端差异与占用。按 [I1–I3 终审](../reviews/2026-12-22-req0248-0250-moz-spec006-s2-final-review.md)、[I4 终审前置](https://github.com/Forrest219/project-lucy/blob/909c98d8a52c3824db2e00ba384ee2766e74554c/docs/reviews/2026-12-23-req0306-moz-spec007-s2-final-review.md#L52-L56) 逐条列出批准范围、依据和缺口。Lucy 主干与分支阶段不一致时核实原批复，已获授权不重复申请。Moz 单独核实，缺证据的任务只做只读核查与获准文档工作。
- **P1** 先落实 Moz 的 Story 编号及 v0.11 统一基线前置。待确认新语义先回各自 Spec、Plan、Story 与用例，依变更范围完成相应审阅及授权。E1 继续保留 S0，记录本地 E1 草案与 I4 同用 SPEC-007、US-022 已被 v0.11 使用。建议保留 I4 编号，E1 正式立项时另选号并同步回链。E1 不阻塞本轮。
- **隔离** 每个写任务新建 worktree，例如 Lucy `integration/lucy-moz-i23-<批次>`、`integration/lucy-moz-i4-<批次>`，Moz `integration/moz-receipt-<批次>`、`integration/moz-worker-<批次>`。从已核对目标基线建立，禁止在日常主目录切换分支、改他人工作树、覆盖原 PR 或强推。保留原 PR 到差异复核完毕。

## 3. 派发顺序和交接条件

| 波次 | L 与 M 可同时进行的工作 | Q 与 P 的交付 | 退出条件与失败回路 |
|---|---|---|---|
| W0 基线与合同 | L 列暂存调用、成功和拒绝响应及 #193 独立运行差异。M 列实际回推包、卡片必填项、确认和续跑入口 | Q0 在旧 SHA 复现 §4 两项故障，P 完成 P0/P1，记录每项是否可进入实现 | 冻结成对的请求、回执样例和卡状态迁移。未决项只阻塞依赖它的任务 |
| W1 两端分别修复 | L1 整合 #193 并验证真实暂存。M1 修复回执判定与重放，M2 先完成未确认卡的失败对照 | Q1 用已确认的合成产品独立打通首次送审，另用未确认卡验证阻断。P 核对 v0.11 依赖 | 首次只建一批，重放同批，拒绝不记成功。若失败，按收到的原始字段定位发送或接收方 |
| W2 建模与回流 | L2 验证审批、问数、新鲜度和关闭恢复。M2 基于已统一的 v0.11、SPEC-006 及 M1 处理 Worker 续跑 | Q2 分别验证合法路径、受保护路径、权限拒绝、超时与重启。P 列出剩余 SC | 同一产品可从确认走到 in_review，批准前无业务曝光，批准后合法查询可用。未过项退对应负责人 |
| W3 I4 联调 | L3 仅引入 #208 相对 #193 的独有差异，M3 固定 #17 的 Worker、预览、状态和回执兼容版本 | Q3 执行 §5 全链，P 对照各自 CI、原始运行证据和台账 | 成对候选通过并完成独立复核才提交合入建议。未合入时标候选验证 |
| W4 合并后核验 | 获合并授权后 L、M 在各自主干复核最终提交和实际选中检查 | Q4 在最终双 SHA 重验关键路径，P 登记差异和未评项 | 只有通过项进入相应阶段。任一主干前移影响已验证路径，重新圈定差异并复验 |

**调度原则**　W1 不等待完整 I4。L1 的真实入口可用且 M1 有候选即可联调，M2 可在自身前置齐备后并行启动。L3 可在固定 L1/L2 候选上预接，最终基线须重新核对。任一仓日常开发前移，P 在交接和合入前更新差异，不因无关提交批量重跑。Q 每次保留失败批次，复测另记新批次。

### Lucy 的文件交接

- **L1** 先处理 `docs/backlog/README.md`（与 P 交接）、`webui/server/mcp/tool-profile.ts`、`proxy/acl.ts`、`__tests__/context-policy-invalidation.test.ts`、`__tests__/req0252-tool-registry-step-a.test.ts`、`modules/data-modeling/__tests__/data-handoff-prepare.test.ts`。其余 server 路径同以 `webui/server/` 为根。复核自动合并的工具注册、代理、角色模板及显式授权。把 #208 已修正的端点与令牌变量名提前对齐到 #193 候选，使用明确的 Moz 路径，禁止写入个人路径和真实密钥。
- **L2** 主责 `modules/data-modeling/{staging,staging-routes,freshness-cache}.ts`、`proxy/answer-verifiability.ts` 和发布工作台。覆盖行策略预填、防洗白硬门槛、授权写和重载失败恢复，保留手动发布路径。
- **L3** 主责 `handoff.ts`、`orchestration.ts`、`mcp-proxy.ts` 与工具注册。以 `44382a272..909c98d8a` 为原始增量，用 range-diff 和最终树差异核对已前移的 Compose 修复，禁止重放完整 #193。验证默认移交仍可独立使用。

## 4. 两项优先阻断及合同建议

### A. Moz 回推成功的判据　M1 发送，L1 接收，Q1 对照

[原发送包](https://github.com/Forrest219/project-moz/blob/218e8aba03b844c224b725777dcabcf0baf339c8/dw/lifecycle.py#L361-L367)使用 `publish/wiki_files`，与 [Lucy 参数](https://github.com/Forrest219/project-lucy/blob/44382a272e8a93c5be256251130337b73f4293a2/webui/server/modules/data-modeling/staging.ts#L666-L700)不直接匹配。[工具失败](https://github.com/Forrest219/project-lucy/blob/44382a272e8a93c5be256251130337b73f4293a2/webui/server/proxy/mcp-proxy.ts#L11808-L11841)可返回 HTTP 200，向 Moz 注入该类模拟响应时出现 [PASS 和 staged](https://github.com/Forrest219/project-moz/blob/218e8aba03b844c224b725777dcabcf0baf339c8/dw/lifecycle.py#L439-L465)。这是本地模拟结果，真实 Airflow 到 Lucy 的回推尚待验证。

1. 建议沿用受控 MCP `tools/call → gov_staging_submit`。M 对照 L 的真实工具描述与部署支持的传输，验证握手、服务身份和会话。将发布文档映射为 `bundle`，按路径传 `overlays` 和 `wiki_contents`，保持同一 `idempotency_key`。如部署已有适配器，先核对其路由与实测报文，禁止凭测试假地址另开管理写入口。
2. Q 固定成功、同键重放、鉴权拒绝、HTTP 200 业务失败、JSON-RPC error、缺批次或关联键错误、超时后重放样例。M 校验传输与业务结果，核对 `batch_id / publish_id / idempotency_key / status`。拒绝、未知状态和无法解析的响应不得标记送审成功。重试仅覆盖可恢复错误，按 T-SYNC-04 验证退避、失败留痕和人工恢复，已发布批次重放不得倒退至待审。
3. L 对照 [I2 幂等合同](../specs/lucy-20261211-moz-publish-staging-and-acl-prefill-spec.md#L46)核对文件索引先查再写与同库去重要求。验证同键并发、同键不同内容、写后断连、重启和人工编辑后的重放。M 核对重复回执和首次确认丢失，Q 比对实际批次数与双方审计。静态风险须保留为待测，不能写成已发生重复建批。

### B. 建档后怎样继续　M2 负责，L3 呈现，Q2 复验

在 #17 使用仓内普通及受保护夹具，均见 202 后建档为 pending。[卡片](https://github.com/Forrest219/project-moz/blob/aadd25d115d3b8c748419341fbab505cae5cba10/dw/lucy_bridge.py#L326-L347)缺 developer、reviewer、acceptance.method，默认检查 BLOCKED，任务 failed。已有 [T-BRIDGE-03 测试](https://github.com/Forrest219/project-moz/blob/aadd25d115d3b8c748419341fbab505cae5cba10/tests/test_spec007_bridge.py#L325-L346)替换了检查和预览。四组 33 项通过仅作旧基线。

1. 建议把业务确认卡与最终发布审批分开。未确认时建档、保留缺项和后续动作，已绑定产品可查询，未到 confirmed 禁止建模。M 先明确谁补齐、谁确认、如何通过现有 dw 入口恢复同一任务，L 展示可操作提示。若与 T-BRIDGE-03 现文冲突，先修订验收前置及兼容字段，经独立评审后再实现。
2. 经真实确认后用默认 Worker 复用原 handoff_id 和 product_id，检查并发抢占、中断恢复、重复入队与失败重试。区分同包重投和用户重新发起，避免网络超时导致重复建档。经 dw 完成沙箱构建、五门禁及脱敏预览，失败保留首个阻断原因，禁止伪造 PASS、跳过门禁或向未授权方返回样本。
3. Q 复验 T-BRIDGE-03/04，默认检查与预览均不得替换。成功停在 in_review，故意丢失行权键的负例必须被拦截。通过预览不能自动合并、激活 Airflow 或开放查询。

## 5. 验收、风险与完成定义

Q 按下表逐编号登记预期、结果、原始证据、复测批次和负责人。Lucy 共 50 条 SC，Moz 共 22 条 T，用仓库和需求号区分同名编号。下表列覆盖范围，本轮候选证据见文末。

| 阶段 | Lucy | Moz | 联合验收重点 |
|---|---|---|---|
| I1 | [0248 SC-01–12](../specs/lucy-20261211-moz-handoff-export-spec.md) | SPEC-004 T-HANDOFF-01–05 | 纯 MCP 授权移交、整包拒绝、列裁剪、只传行权键、零凭据零明细、实际导入，p95 ≤ 500 ms |
| I2 | [0249 SC-01–14](../specs/lucy-20261211-moz-publish-staging-and-acl-prefill-spec.md) | SPEC-005 T-EXPORT-01–05，联动 T-SYNC-02–04 | 真实回推与暂存、审批前不可见、行权配置与豁免、双主体审计、重启和动态关闭 |
| I3 | [0250 SC-01–12](../specs/lucy-20261211-moz-freshness-and-unified-journey-spec.md) | SPEC-006 T-SYNC-01–06 | 真实加工表问数的 data_as_of、derived_from、过期警告、断连 unknown、恢复与次日不重复建批 |
| I4 | [0306 SC-01–12](https://github.com/Forrest219/project-lucy/blob/909c98d8a52c3824db2e00ba384ee2766e74554c/docs/specs/lucy-20261223-data-modeling-async-orchestration-and-preview-spec.md#L73-L84) | SPEC-007 T-BRIDGE-01–06 | 缺能力 SC-05、提交降级保留本地包、入队 < 500 ms、查态 < 2 s、预览 ≤ 50 行、显式授权、脱敏、预算与审批隔离 |

**联合跑法**　Q 先在关闭态证明无工具暴露、无外部探测和核心问数正常。开启后用同一笔移交贯穿建档、业务确认、沙箱、预演、人工放行、隔离环境的 Airflow 首跑、回执、管理员批准和实际问数。再跑超时、组件重启、次日刷新、关闭和重启用。关停后已发布表与正常手动发布可用，未审批次继续隔离。失败时停受影响写操作，保留队列、批次与审计，先核对实际落盘和重载结果，再按原键恢复。未经批准不得运行客户生产任务或回滚已成功的物理加工。

**环境和证据**

- 复用 lean，Q 独占联合环境。Lucy 使用 `docker compose -f deploy/compose/docker-compose.postgres-demo.yml`，显式 `-p lucy-moz-<批次>`，开启态再叠加 modeling 文件。Moz 长驻环境按本仓根 Compose 和固定项目名 `moz` 管理，先核对是否被其他任务占用，禁止接管。分配独立端口、标签、写卷与运行目录。一次性容器 `run --rm`，仅对本批启动的项目执行同配置 `down`，保留 named volume。禁止在固定端口或共享实例上交叉写入。
- L 在干净写窗做真实授权保存和热重载，检查合法授权可用、拒绝零副作用及服务健康。工作台四态、审批和跳转做真实前台浏览器验证，交互和 API 分列计时，执行设计系统检查。纯 MCP 项走真实 MCP。按[风险分级](../governance/spec-and-ledger-governance.md)复核 diff，影响共享缓存、权限热路径或明确性能承诺时做适用专项 MIP，局部路径保留同身份同夹具对照。
- M 按 Moz 仓规则先红后绿，读卡后通过 dw 操作，保留 `DW_CHECK`、证据和未跑门禁。运行 pytest、ruff、standards 与 docs 检查，使用 `dw submit` 的受控流程。Lucy 运行对应单测、类型与治理检查，核对 spec-and-webui、docker-smoke、k8s-static、k8s-upgrade-gate、ci-required 及选中清单。失败、取消、跳过和缺失分别记账。
- [12 月 22 日报告](https://github.com/Forrest219/project-lucy/blob/44382a272e8a93c5be256251130337b73f4293a2/docs/reviews/2026-12-22-v050-data-modeling-lean-dual-state-uat-report.md)与[12 月 23 日报告](https://github.com/Forrest219/project-lucy/blob/909c98d8a52c3824db2e00ba384ee2766e74554c/docs/qa/uat/suites/v050-data-modeling-i4/runs/2026-12-23-req0306-lean-dual-state/report.md)保留原判。复现差异单列。每批固定双 SHA、镜像摘要、开关、夹具、角色、运行时间、run_id、handoff_id、job_id、product_id、publish_id、batch_id、CI 链接与脱敏证据。没有生成的 ID 说明停在哪一步。禁止存储令牌或业务明细。

**合入与交接**　获准后 Lucy 按 #193 后 #208 的依赖顺序逐批同步 main，Moz 先满足 M1 与 v0.11 前置，再以统一基线重核 #17，遵守本仓 Rebase and merge。两仓各自保留可独立运行的基线，旧端缺能力时关闭对应新路径。首次启用前核对成对版本。任何未过的合同项均写清负责人、阻断范围、下一步和复验条件。P 同批对齐 Lucy 正式三台账、索引与状态镜像，Moz 按真实环境验收更新 Story 和 Spec。功能、UAT 和发布结论分列。

**交接模板**　每轮结束或出现阻断时，由各 Agent 提交一行，P 合并为进度快照。后续接手先核对原始证据与最新基线。

| 批次 / 任务 / 负责人 | 双 SHA / PR / 写入范围 | 已证实结果及证据路径 | FAIL / BLOCKED / NOT RUN | 下一步 / 接收人 / 解除条件 |
|---|---|---|---|---|
| W0 / P | §2 的起点 | #17 含 9b6d0fd，Moz 工作分支补 US-025/026。Lucy main 前移至 e672c2fce，涉及代理 | Moz main 218e8ab 未含 v0.11 | 合入前重新核对，P |
| W1 / L、M、Q | [Lucy #255](https://github.com/Forrest219/project-lucy/pull/255) 初版 359991841 与 Moz 218e8ab + M1 | 默认回推至真实 MCP，5 并发同键只建一批，失去响应后重投同批，拒绝不记成功 | 复核另发现缺件、审计失败与证据归属缺口，修复后在 6b17def90 与 M1 重验通过 | Q 用 p002 回推验证多视图和审计，仅建批 |
| W2–W3 / P、Q · 12-27 | #208 独有增量 + #255，Moz #17 + M1/M2 | [候选联调记录](../reviews/2026-12-27-lucy-moz-s3.md) | 该批止于待确认 | 见下一批 |
| W2–W3 / 12-28 | Lucy 227368fcf 与 Moz 322c388 | [p012 已确认并生成本地候选，合成 p003 通过新旧包 MCP 暂存](../reviews/2026-12-28-lucy-moz-p012.md) | p012 尚无受管激活版本与运行证明，未向 Lucy 建批 | 受管环境复核原任务、重新检查和提审，再由独立人员审批及验收 |
| W2–W3 / 12-28 隔离复测 | Lucy 155179457 与 Moz 44d7135 | [p012 同卡回放](../reviews/2026-12-28-lucy-moz-p012-replay.md)完成模拟审批、四区域对账、拒绝对照、刷新去重与开关恢复 | 重建请求，非原队列。无物理水位，SPI 工作区看不到运行器私有回执 | 独立核对原任务、审批与真实次日刷新，维持 S3 |
| W2–W3 / 12-28 云端 | Moz 5d4606f 与在服 Lucy 只读连接 | [MySQL 源表六组对账及每日核验](../reviews/2026-12-28-lucy-moz-p012-mysql.md) | 原队列缺件，水位未知。仅探查，无跨库传输、成品发布与生产 DAG | 待 12-29 08:00 首个自然日回执，独立处理原单与 MySQL 入驻 |
| T-HANDOFF-05 / M、Q | Moz 218e8ab，独立文档工作线 | 复现异构库模板无法被 ingest 消费 | BLOCKED，既有 US-019 完成的是模板 | 委托人批准先设计并独审跨库接入合同，本轮不实施抽取 |
| W4 / P | Moz main 322c388，Lucy main 3d49204f1 | Moz #17–21、#24 已合入，Lucy #255、#256、#261 仍为草案 | 双主干复验未执行，Lucy 提前合入触发未来版本门禁 | 独立复核、验收、目标版本确认与 CI 完成后复验 |
