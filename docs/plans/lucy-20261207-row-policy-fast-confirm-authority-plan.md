# REQ-0172 快确认权威证明与锁内计时实施计划

| 字段 | 内容 |
|---|---|
| 文档类型 | 实施 Plan |
| 版本 / 日期 | v0.3 / 2026-12-12 |
| 状态 | S4｜WRC-03 锁计时及重入 bug 已修并经本地回归与独立 CR，受保护载体和权威签发／消费仍未实现（v0.3，2026-12-12）；对应 REQ-0172 v2.0.2 的 v1 SC-04 保留分项。未做镜像验证或新 UAT，测试台仍 FAIL，不启动整套 W2。 |
| 授权边界 | 2026-12-07 的 fix6／fix7 独立候选复验与方案设计授权保留。2026-12-12 前轮仅含文档与 CR，后续「实现落地」授权覆盖本轮确认的锁／计时 bug、观测与本地回归，不做镜像验证；不扩展为新受保护载体、managed 证明、权威接线或整套 W2 授权。其余范围及新 UAT 仍按独立前置执行。 |
| 验收 | REQ-0172 SC-03／SC-04、WRC-03。独立 Docker target-3m、2C/4Gi，200 表 × 20 可达 Agent，快确认至少 40 个有效样本，锁内全段 P95 ≤ 100 ms |

## 本次修订与证据分层

v0.3 对齐 [REQ-0172 v2.0.2](../specs/lucy-20261202-wide-role-cartesian-elimination-spec.md) 与[既有 Suite 的 WRC-03](../qa/uat/suites/wide-role-cartesian-elimination/cases.md)：锁与计时 bug 已按后续授权修复，产品权威签发／消费、受保护载体和发布激活夹具仍独立登记，不能因观测接通而产生快确认 PASS。前轮 v0.2「仅文档」是历史范围。v1 保留出口的 2C/2Gi 与既有 2C/4Gi 跑次独立，不能用更宽资源替代历史合同。将来执行先 check 并复用规模卷，结束 Compose down 保留卷；本轮不运行镜像、容器或 UAT。

原 2026-12-07 的接线诊断只对应其冻结候选，不直接断言当前 HEAD 仍相同。将来实施前重新定位函数并输出差集：已落地、缺产品接线、缺夹具、缺观测各列证据；相关运行改动按原数据门控与独立授权。

## 目标

在能证明输入属于同一不可变代次的路径上接通真实快确认。先在分进程 WAL 的 Role PATCH 走通签发、消费、故障退回与全段计时，复用原有凭据及 RACS 协议。现有可直接编辑的内容树继续通过严格复算完成合法保存。阈值和 S5 验收分母沿用现行合同。

## 根因

1. **签发入口缺输入。** `row-policy-routes.ts` 构造的 `proof` 仅有操作、项目、源角色与操作者。split WAL 调用方只传权限快照读取器。 `resolveAuthorityProofForPreviewMint` 在 `authorityProof` 和 `authorityMint` 都缺失时返回 null，B-1 内存条目仍可签发客户端 `previewProof`。同一个凭据能驱动严格复算，无法进入 B-2。
2. **保存入口也缺内容围栏。** `roles.ts` 从锁内兼容载体或 WAL 构造权限复合证据，调用 `resolveRowPolicyAuthorityEvidence` 时没有接入内容围栏。 `answerContentFenceManaged` 默认 `not_managed`。发布锁和连接锁的 ALS 只证明本进程确实持有相应锁。现有 `readPublishAuthority` 能证明发布和运行代次、文件摘要与激活状态。对宿主可编辑的文件树， `assessPublishReuse` 还要求一个真实的 `verifyManagedContentFence` 提供方。预览编译也必须消费该提供方验证的同一代输入。
3. **局部计时缺陷已修，性能仍须实测。** 旧 `verifyMs` 在锁内读取授权、恢复状态、基线和对象版本之后起算、RACS 之前结束，现保留其旧语义。新增 `timingsMs.lockedVerifyMs` 由共同围栏起点计至实际首持久写前，覆盖 WAL 内部摘要／CAS／收窄分析；`lockedRouteVerifyMs` 只表示路由预提交段。观测接通不证明 ≤100 ms、零逐表 I/O 或真实 `path=fast`。

在 fix6／fix7 独立候选容器中，通过生产读取器检查 `/data/lucy` 的发布权威，返回 `unavailable / baseline_missing`。该结果独立于签发和保存的两个接线缺口。 [跑次](../qa/uat/suites/wide-role-cartesian-elimination/runs/2026-12-07-dcadf9a-fix67-gate-a/report.md)

源码入口：[预览签发](../../webui/server/admin/row-policy-routes.ts#L270) · [签发器](../../webui/server/proxy/row-policy-preview.ts#L1883) · [保存复核](../../webui/server/admin/roles.ts#L2141) · [WAL 权限权威](../../webui/server/runtime/split-wal-write-runtime.ts#L482) · [发布围栏接口](../../webui/server/publish-authority.ts#L742) · [既有严格复算跑次](../qa/uat/suites/wide-role-cartesian-elimination/runs/2026-12-07-e59f9994-wrc03/report.md)。

## 开工前置

- 确认首批范围为 WAL Role PATCH 的真实产品入口、受保护的 Docker 验收夹具和共用计时接口。将增补范围链接到 [REQ-0172 需求正文](../backlog/entries/REQ-0172-wide-role-cartesian-elimination.md) 和 [Spec B-2／SC-04](../specs/lucy-20261202-wide-role-cartesian-elimination-spec.md)。全套四入口、向导与兼容载体的合同证据保留在 WRC-03 后续验收矩阵。
- 准备真实发布和激活生成的不可变夹具，包含 200 张表对应的覆盖 Manifest／Overlay 输入、启用表、能力证据和 20 个可达 Agent。为 MCP 正例准备一个已发布的具名指标或经激活验证的物理字段。先验证从发布尝试、激活 ACK 到 WAL 代次的证据链。若验证候选仍只能读取可写作者树，登记该取证分项 BLOCKED，先补齐发行物载体与消费接线。
- 冻结工作树、镜像、Compose 项目及测试数据。沿用前台浏览器和纯 MCP 取证规则，现有导航与页面入口适用。

## 实施步骤

### 1. 共享一个可核对的代次读取入口

- 从 `publish-authority.ts` 的发布证明、`readVerifiedCoveredBytes` 和已有发布/连接围栏扩出受保护代次读取。夹具将已验证的覆盖文件或内容寻址 blob 物化到受隔离控制面的只读代次目录，权限证据和发布指针单独管理。接线使用服务端构造的能力对象，检查同一项目、内容根、已激活发布、清单覆盖和字节证明。作者目录直接改盘、覆盖不全、内容未知和任何代次不匹配均不得取得管理证明。实现前核对部署确实隔离了所有绕围栏的写入面，不能仅凭文件夹名称或环境变量认定受保护。
- 在 `row-policy-preview.ts` 的窗口和源目录读取接线处消费同一 pinned 已验证视图。预览在短共同围栏内取代次与 WAL 基线，昂贵物化和逐表预览在锁外读被钉住的不可变输入，签发前借同一围栏复核代次。缺证明时保留现有严格语义；确认已发生漂移时重新预览。把 pin 的生命周期限制在该次操作内。
- 让 `row-policy-routes.ts` 与 `roles.ts` 复用同一服务端读取接口。受信路径把三条腿汇入既有 `resolveRowPolicyAuthorityEvidence`：已激活的发布代次、参与连接的受围栏能力记录、确认后的 WAL 权限代次。现有 `row-policy-capability.ts` 可注册已证能力，须把配置版本与真实已确认连接输入绑定，并验证配置变更／探测失败在共同围栏内先失效。WAL 侧复用本次锁内状态及可核对的 Proxy 运行确认，检查模板、角色／约束、启用表、目录与发布代次。避免签发和消费使用不同取数口径。
- 正常预览仍签发原有 B-1 凭据。仅完整预览且最后的受信代次复核相等时，将 B-2 证据交给现有内存凭据库。保存继续先做鉴权和已记录 RACS 重放，再进行 CAS、凭据接纳与锁内确认。缺证明走严格复算，明确漂移／跨用／篡改走现有 409，零写入和撤权意图。首波用真实 HTTP PATCH 正例证明进入 `path=fast`；同一夹具保留严格复算成功及禁止操作的对照。

### 2. 锁内全段计时已修，按后续数据决定是否仍需优化

- 已实现：`runRolesAgentPublishWindow` 以连接围栏和实际发布锁取得时刻的较晚者为共同起点，包含锁内语义写 gate；正常重入继承同一计时，过期／跨项目 lease 不跳锁。纯观察 ALS 上下文在项目与 active lease 内复用，marker 不可抛错，不改鉴权、业务协议或持久顺序。WAL 在 `wal-operation-claims.ts` 真实 fresh `INSERT` 前标记 `wal_operation_claim`；兼容载体在 `persistAccessWriteRecoveryPoint` 恢复点临时文件首写前标记 `access_recovery_point`，另有更晚审计／文件写边界作为兜底。如此计入路由及提交服务的摘要、CAS、收窄分析，首写后的提交／ACK 不混入验证段。
- `timingsMs.lockedVerifyMs` 只有 marker 被实际观察时才出现；`lockedRouteVerifyMs`、`publishWaitMs`、`lockedTotalMs` 分别表示路由预提交、等待和总持锁时间。evidence 中 `lockedVerifyBoundary`、`lockedVerifyStartedAtMs`、`lockedVerifyEndedAtMs` 用于核对边界，缺 marker 为 `unobserved`，不得用 route 段或旧 `verifyMs` 代替。重放、conflict／in_progress、事务拒绝不生成 fresh marker；其他失败即使到达写前边界，也不得进入合法成功快样本。WAL 提交、激活 ACK 和 HTTP 全程另列。
- 陪同保存结果记录真实确认分支、进入／结束标记、支持判定的有限原因码、编译和逐表 I/O 计数、请求与操作 ID。沿用因果诊断的非阻塞写出。剔除所有未走完的窗口、重放、严格复算和失败样本，原始尝试继续保留。记录只含计时和可核对状态，不记录凭据、SQL 内容或权限快照。
- 若首次实测超门槛，先据分段修复重复的锁内读取：保存侧复用锁内已确认 WAL 代次和窗口 memo。发布清单及内容校验在生成时完成，锁内消费可原子校验的小记录。角色校验、治理 gate 与 RACS 必须绑定同一编译身份、对象版本和权威代次，任何冲突按原拒绝或严格复算路径处理。以调用计数验证每个编译身份最多一次和零逐表读目录。原有锁内检查次序与撤权屏障保持有效。

### 3. 执行合同取证

- 优先跑支持路径与负控。受保护代次同代时签发并保存；直接改盘、发布切换、能力失效和 WAL 未确认分别覆盖。增加过期、绑定错配、RACS 重放零重复提交、修改失败零持久意图。在同一套夹具验证合法 MCP 问数可用、未获权表仍拒绝。
- 独立 Docker 规模检查通过后，每个需判定的硬门条件保留至少 40 个有效样本。快确认只统计真实入口走 `fast`、有完整锁内计时并完成合法保存的操作，按最近秩算 P95。暖预览、严格复算、浏览器和 API 单列。用例落盘后挂测试台。
- 优先使用现有 `row-policy-authority-generation.test.ts`、`row-policy-preview-proof-routes.test.ts`、`row-policy-patch-window.test.ts` 和 WAL 路由测试。实施后跑 `npm --prefix webui run typecheck`、`npm --prefix webui run test:equivalence`，随后做实机分项。

## 验收

- 真实入口存在至少一次服务端权威签发、同代快确认、合法保存和运行代次确认。另有严格复算合法成功、已知漂移拒绝及授权收窄后纯 MCP 正反对照。
- 40 个以上有效样本覆盖锁内全段，最近秩 P95 ≤ 100 ms，零全量预览、零逐表目录 I/O，同一编译身份最多实际编译一次。构成全套 WRC-03 的其它入口和夹具按用例矩阵各自判定。

## 浏览器验证

在同一候选上用前台 Chrome 打开角色详情，记录导航至表单可编辑、点保存至审阅、确认至保存完成，接口耗时另外记录。覆盖受保护代次下保存成功和代次漂移后保留草稿、重新预览后可保存。锁内 P95 取自服务端单调时钟，并用操作 ID 关联前台跑次。

## 完成定义

锁与计时缺陷已有代码修复、本地单测和独立 CR，见[修复记录](../reviews/2026-12-12-three-p0-implementation-fixes-cr.md)；这不是 40 个有效快样本，也未证明权威快路径可用。受保护载体、签发／消费接线及独立候选实测仍须按前置实施，将原始样本保存到 WRC 套件 `runs/`。快确认与暖预览分别登记；任何必做条件失败或未取得实测证据时，保留相应失败或阻塞状态。

## 风险

- 活的发布指针和只读快照可能相互错配。签发与写前均比对项目、内容根、已激活代次和覆盖清单，出现不可证状态即回到现有合法复算路径。
- 单纯把签发标记接进路由仍可能在锁内触发完整策略解析、现查能力或 RACS 重编译。先测全段与调用计数，再按观测缩减重复处理。
- 受保护条件下的单条 PATCH 性能取证只覆盖该执行路径。普通可写内容的用户继续走同一产品入口，并按现行合同做合法保存和故障对照。
