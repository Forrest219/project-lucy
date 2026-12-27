# 宽角色行策略序列化去笛卡尔积与治理全链路乘法放大消除 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 宽角色行策略序列化去笛卡尔积与治理全链路乘法放大消除 |
| 文档类型 | Spec（功能合同） |
| 版本 | v2.0.3（主干规范对齐、架构对齐补登、交互评审复评与残余闭环整理，合同门槛不变） |
| 架构对齐 | AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 · 治理面 §2 · 治理面 §3 · 治理面 §5 · AR-01 · AR-05 |
| 撰写日期 | 2026-12-02（v2.0：2026-12-09） |
| 撰写人 | Gemini（v1.0）；Claude（v2.0） |
| 委托人 | xingchen |
| 基于材料 | `lucy-v0.40` 初排 `5cee0617`、首次复核 `3c49472c`、二次复审基线 `8e04624b`；[REQ-0157](lucy-20261202-role-row-policy-webui-save-roundtrip-spec.md)；[REQ-0171](lucy-20261202-control-data-plane-decoupling-spec.md)；[错题本](../lessons/2026-12-02-role-row-policy-webui-save-predicate-multiply.md)；[规模基线](../qa/uat/scale-baseline.md)；v2.0：`lucy-v0.41` HEAD `60d2b7ae`（v2 正文源码行号以此为准；`acl.ts` 个别 ±4 行偏差以函数名为准）、[统一架构合同](../roadmap/lucy-20261209-governance-plane-unified-architecture.md)；v2.0.3：[产品架构框架](../roadmap/lucy-20261212-product-architecture-framework.md)与主干开发纪律（REQ-0275）；历史来源（过程稿，不作规范依据）：REQ-0172 架构审阅报告、v0.41 Spec 对齐矩阵、Codex CLI 终审 v0.1 与复审 r2–r14（2026-12-09） |
| 适用范围 | 历史承接 `lucy-v0.40`/`lucy-v0.41` 宽角色行策略单写序列化契约、预览与发布锁校验、模板批量接口、治理读面乘法放大消除及 v2 权限编译内核、预览契约 v2 与三页治理读模型（§2）；按 REQ-0275 主干规范，现行残余收口与后续 W2 实施均以 `origin/main` 为唯一日常集成入口（独立 worktree 短分支提 PR，旧分支 `lucy-v0.42`/`lucy-v0.43` 已永久封存），不触及已锁定的 `lucy-v0.35` |
| 输出位置 | docs/specs/lucy-20261202-wide-role-cartesian-elimination-spec.md |
| 稳定 ID | REQ-0172 |
| 阶段 | S4 |
| 状态 | S4｜v2.0.3 主干规范对齐与残余闭环整理（2026-12-19，看板投影 S4.2 UAT FAIL 返工）：v2 架构正文为现值，旧补丁路线继续挂起；已补齐头部架构对齐与 `origin/main` 主干集成口径（REQ-0275）、完成 v2 交互评审 Q1–Q6 复评、整理 v1 残余项闭环清单并登记 Day-0 前置与核心链路专项 MIP 要求；v2.0.2 已修共同锁计时起点、失效重入及首持久写观测，受保护载体与快确认权威签发／消费仍未实现。最近已登记候选 `dcadf9a` 仅在 `2C/4Gi` 通过 WRC-01／02 与暖预览分项，未覆盖 `2C/2Gi` 历史合同，快确认／MCP 正向行集缺证、连续负载 2 次 RSS 替换待复验，测试台仍 FAIL。本轮仅文档对齐，未做镜像验证或新 UAT，不启动整套 W2。 |
| 授权边界 | v1 实施授权按[总实施计划](../plans/lucy-20261203-v040-architecture-integration-plan.md)保留。2026-12-12 前轮授权套件文档与 CR，后续明确授权「实现落地」，覆盖本轮确认的计时／锁重入 bug、诊断观测及本地回归；不做镜像验证，不启动整套 W2，不恢复已挂起的旧补丁，也不硬开 managed 权威证明。受保护载体和快确认接线仍按独立 Plan 的前置与授权执行；W2 仍按配对 Plan 开工前置单独申请。 |
| 配对计划 | [Plan](../plans/lucy-20261202-wide-role-cartesian-elimination-plan.md) |

## 修订记录

- v2.0.3（2026-12-19）。按新仓库主干规范（REQ-0275、2026-12-15 MIP 分级验收、Day-0 第一梯队前置及落盘清单第 24 条）对齐套件描述：头部补登「架构对齐」并更新 `origin/main` 主干集成与 `S4.2` 返工投影口径；重评交互评审 Q1–Q6；在 §9.1 与配对 Plan/Suite 补充 v1 残余项闭环清单、Day-0 强制前置与核心链路高风险专项 MIP 要求。本轮仅文档对齐，不改合同门槛、不做镜像验证或新 UAT、不启动 W2。

- v2.0.2（2026-12-12）。按后续实现授权修复共同锁起点、项目绑定的活跃重入 lease、提交参数准备漏计及真实首持久写观测；`timingsMs.lockedVerifyMs` 仅由真实首写 marker 封存，路由预提交段另列 `lockedRouteVerifyMs`。本地回归不产生快路径样本或 UAT PASS，受保护载体／权威接线缺口和严格复算合法路径保持原状。前轮 v2.0.1「仅文档」为历史范围。

- v2.0.1（2026-12-12）。按委托人授权优化套件与 CR：头部按最新已登记分项证据校正，明确 v2 文档转正与 W2 实施授权分离；在既有 Suite 内登记 WRC2／GOV3 用例组，固定 SC2-18／19／20 的用例号；分开产品接线、激活夹具、锁内计时与连续负载归因。未构建镜像、未执行新 UAT，阶段与测试台结论不变。

- v2.0 补记（2026-12-09，D5-F 的 F-08；不改阶段与状态行）：「v2 交互合同增补」并入交互合同、元素清单与交互评审，同一路由同一元素的 v1、v2 条目合为一行，v2 新路由（Agent、角色、令牌列表）补齐必填元素，编号重排为 E1–E39；配对 Plan 原地替换为 v2 Plan 并同步「浏览器验证」。v1 六问曾于 2026-12-02 判「通过」，并入 v2 条目后改为「未评」，待重评。
- v2.0（2026-12-09）。第一性原理架构升级原地转正（委托人 D6 裁定原地升级；D5 单提交）。依据 [统一架构合同](../roadmap/lucy-20261209-governance-plane-unified-architecture.md) v1.0 与 Codex CLI 复审 r14 `READY WITH NITS`，转正前处理 r14 N28、N30。v2 正文为现值；v1.0 按 §V1 判为「保留」的正文逐字收入附录 V1（标题降一级），标「取代」的条款以注记代替；v1 交互合同、元素清单与交互评审暂按原文保留，v2 新增元素见「v2 交互合同增补」，随配对 Plan 替换（统一架构合同 §7.2 F-08）时并入。原载审阅报告 §7、§8 的风险与回滚条目内联到 §11。阶段与状态行不变；不授权开发。以下 v2.0-draft 条目为同日评审过程稿的逐轮修订，留作追溯。
- v2.0-draft.14（2026-12-09）。按 Codex 复审 r13 修订：闭口出口与 §V1 承接 v1 的 `2C/2Gi`＋前台 Chrome 1920×1080 取证条件，作为独立判定的历史合同分项（r13 B42）。
- v2.0-draft.13（2026-12-09）。按 Codex 复审 r12 修订：INV-01 与 §8 的掩码相交行按 REQ-0171 §3 权威终态拆分（候选确认未提交时沿用当前已验证策略；已提交或结果不明时受影响范围走可重试出口），SC2-11 加两支验收（r12 B41）；SC2-13 写明 `minRev = receipt.policyRev`（r12 N24）；SC2-09 删去重复断言（r12 N25）。
- v2.0-draft.12（2026-12-09）。按 Codex 复审 r11 修订：SC2-13 把 `readModelReady=true` 的首读断言与 `false` 的 `minRev`／`pending`／收敛断言拆开（r11 B40）；SC2-09 解冻后的正向断言改为从原删除入口预检、重做完整预览、实际提交三步（r11 B39）。
- v2.0-draft.11（2026-12-09）。按 Codex 复审 r10 修订：§8 的 D 类范围改为引用统一架构合同 §2.5 动作路径（r10 B38）；§8、SC2-09 写明角色删除预检 `dryRun:true` 属读取路径，只有 `dryRun:false` 实际提交受冻结门禁约束（r10 B39）；SC2-13 写明 2 s 为已确认提交后的展示发布等待上限（r10 N21）。
- v2.0-draft.10（2026-12-09）。按 Codex 复审 r9 修订：§V1 SC-06 行改为"保留，计数窗口迁移"，闭口出口与 SC2-15 同步（r9 B37）；§8、SC2-09 加角色删除的冻结两段行为与验收（r9 B38）；SC2-20 触发时机改为两项前置都交付后（r9 N20）。
- v2.0-draft.9（2026-12-09）。按 Codex 复审 r8 修订：§5.9、SC2-13 每类写入响应在本类写窗结束后返回、只有提交成功带持久化回执（r8 B14）；§8、SC2-09 保存的冻结门禁位于已登记操作重放之后（r8 B34）；§5.7、SC2-09 草稿翻页按当前来源状态过滤（r8 B35）；SC2-20 与闭口出口加「待判定」态与 HWS-05 正式档位（r8 B36）。
- v2.0-draft.8（2026-12-09）。按 Codex 复审 r7 与委托人当日裁定修订：
  - r7 B30（裁定：限定支持规模）：P-1 撤回"保存可不经完整预览"的错误表述，v1 B-1 不变；支持规模内空载完整预览零 408（SC2-03），负载下 408 重试后保存，超出支持规模的空载 408 披露为已知限制，`requestedOnly` 只用于查看。
  - r7 B32（裁定：读路径 200）：§8 冻结来源在读取路径返回 200 与来源级冻结状态、预览不签发确认对象，只有保存返回 D 类 503；SC2-09 同步。
  - r7 B31：新增条件 SC2-20，逐字承接 REQ-0213 SC-05；闭口出口同步。
  - r7 B14、N15：SC2-13 写窗按 REQ-0171 §3 三类终态结束；SC2-17 加确认未提交后的读取断言与 P1-81 上报。
  - r7 B33：SC2-13、§5.9 写明整响应 `pending` 沿用 REQ-030-096 X3 格式。
- v2.0-draft.7（2026-12-09）。按 Codex 复审 r6 修订：
  - r6 B14：SC2-13、SC2-17 的写窗改以服务端事件结束（展示切换点或发布未完成转换）；SC2-17 加观察者断言与超长写窗断言。
  - r6 B25：§5.9 与 SC2-19 写明 `edit-base` 不适用展示发布协议；SC2-19 加读模型冷启或发布失败时的编辑臂。
  - r6 B28：闭口出口、INV-06 与 §5.4 写明数据面零扫盘经 W1b 三项门禁，门禁前保留严格路径并记 BLOCKED。
  - r6 B30：P-1 加 408 后缩小展示范围的出口。
  - r6 N13：§3 画像表收为四行。
  - r6 N14：§10 把 REQ-0194 列入保留原预算、取更严者。
- v2.0-draft.6（2026-12-09）。按 Codex 复审 r5 与委托人当日裁定修订：
  - r5 B25（编辑底稿读）：§5.9、§7 新增 Agent／角色 `edit-base`；新增 SC2-19，同时验收只读浏览与合法编辑保存。
  - r5 B17（宿主可改树有界重验）：§5.4 消费接口改为按来源给出可用或冻结；§8 运行时出口改为来源级可重试错误。
  - r5 B26：闭口出口与 §V1 把 v1 SC-04 拆为 W2 必过的严格复算分项与受数据门控的快路径计时分项。
  - r5 B24、B14：SC2-13 按端点拆开响应断言；SC2-17 保留 REQ-0132 SC-02 的全量回退故障注入。
  - r5 B23：§10 改为旧列表预算保留、取更严者。
  - r5 AX1、N11：INV-05 与 §5.3 标明冻结版本优先；删去无跑次的 2.1 MB 估算；画像判定指向 `user-personas.md` §4.4。
- v2.0-draft.5（2026-12-09）。按 Codex 复审 r4 与委托人当日裁定修订：
  - r4 B14（同步发布）：P-2、§5.9、SC2-13、SC2-17 改为写入响应在读模型发布后返回，写窗内按 REQ-0132 服务原正文，发布超时后才 `pending`（统一架构合同 §2.4）。
  - r4 B17（只冻结受影响来源）：SC2-09 消费侧补同窗成交与原客户端重试成交。
  - r4 B15：SC2-10 补跨身份 404、依赖漂移 409、写出前撤权与原操作者重新预览成交的成对断言。
  - r4 B23：SC2-06 逐字承接 REQ-0213 SC-04 的目录读取一次与异键互不合并。
  - r4 B9：P-3 分别写明调用明细导出与权限快照导出的核对方式。
  - r4 N7、N8：等待态文案沿用「正在加载…」；GOV3-09 拆为 09a、09b。
  - r4 AX1：§5.1、§5.3、§6 标为设计示意，以统一架构合同 §12 冻结版本为准。
- v2.0-draft.4（2026-12-09）。按 Codex 复审 r3 与分层确权裁定修订：
  - r3 B10：闭口出口逐项列入 v1 SC-01–SC-08；v1 测量通则适用于 SC2；被取代的切片让出与事件循环门槛由新增 SC2-18 逐字承接。
  - r3 B9：§3 P-3 补回退环境的追溯路径、导出口径与反控。
  - r3 B15：§5.7 补草稿翻页每页校验。
  - r3 B17：§5.4 引用统一架构合同 §2.5 的三种目录情形。
  - r3 B3：§5.2 校正 `lookupReverse` 的回退与能力合并描述。
  - §5.2、§5.3、§6 中的实现精度项标为设计附录（统一架构合同 §12 X-01–X-03），W2 开发授权前冻结。
  - r3 B16：闭口承诺的渐近表述改为以 SC2 实测门槛为准。
- v2.0-draft.3（2026-12-09）。按 Codex 复审 r2 修订：
  - r2 B10：新增 §V1，逐条列出 v1 正文与 SC-01–SC-08 的处置，默认原文保留；§9 不再把 v1 条款并入 SC2。
  - r2 B3：§5.2 与鉴权伪代码按 `capabilityDenyReason`（`acl.ts:5458-5489`）逐步复刻键构造、反查无结果行为、完整拒绝原因与授权条目选取次序；SC2-07 补同名跨连接、反查缺失、legacy 放行金样本。
  - r2 B11：§5.3 固定哈希 v2 的规范编码，取代审阅报告 §6 中的 `mask(u8)` 帧。
  - r2 B12：§5.7 草稿翻页绑定预览缓存条目，不再逐页编译。
  - r2 B9：§3 给两条补偿写明操作步骤、成功判据、可达客户端与画像总判定。
  - r2 B2：§10 统一旧列表预算的处置。
  - r2 N3：§5.4 校正 `acl.ts:3874` 的表述。
- v2.0-draft（2026-12-09）：第一性原理架构升级草案。把内核从 `EffectiveCapability[]` 改为按来源分组的正交 IR；`snapshotHash` 改为全字段流式分帧哈希；新增内容寻址的 `CatalogIndex` 与编译后 manifest；预览改为能力组摘要加分页明细；消除写路径整份文档重复物化与审计快照重复序列化；守卫分组表示与监督器策略作为跨 REQ 依赖声明。v1.0 的 SC-01–SC-08 中仍有效的条目并入 SC2，见 §9 映射。
- v2.0-draft.2（2026-12-09）：按 Codex 终审修订。去掉工具数 31 的上限，`ToolMask` 改为变长位集（B3）；鉴权查找次序与现行 `capabilityDenyReason`（`acl.ts:5465-5489`）一致，legacy 放行在精确授权未命中后检查（B3）；删除目录有效性伪代码、整份物化 memo 细则与冷启动数字，改为引用 REQ-0173（B2、B3）；`PolicyDependencies`／`CapturedPreparation` 字段由 REQ-0171 交付（B2）；新增 §5.9 读模型换代与写后读条款引用、SC2-17（B4）；画像与闭口层级重写（B9）；审计去重表改按字节封顶，明确 AC-01 例外边界（B8）。D6 已裁定原地升级。
- v2.0-draft.1（2026-12-09）：按[统一架构合同](../roadmap/lucy-20261209-governance-plane-unified-architecture.md)对齐职责。`CatalogIndex` 与编译后 manifest（§5.4）、写路径整份物化 memo（§5.5）改由 REQ-0173 承接，本条只消费；INV-07 的准入上限改为引用 REQ-0171 统一准入；守卫 v2 编码器移交 REQ-0143；新增 §5.9 治理读模型与三页读取期规则（本条为唯一所有者），以及 SC2-13–SC2-16，对应 UAT-SUITE-GOV3。
- 修订提案（2026-12-07，待委托人对 B3／B4 确权；不改阶段与状态行）。承接 [REQ-0213](../backlog/entries/REQ-0213-high-pressure-hardening.md) 的 `SC-09`、`SC-10`，新增「高压加固补充合同（预览摘要化与快确认次序）」一节。运行代码待对应批次确权后方可改。
- v1.0（2026-12-03）。委托人确认 REQ-0172 审核通过，冻结 `8e04624b` 上的 v0.4-draft 功能合同与验收标准，阶段升 S2。
- v0.4-draft（2026-12-03）。对应二次复审 B-1／B-2、H-1 至 H-3、M-1／M-2 与 L-1，冻结预览凭据协议、权威目录证据和兼容回退，补去重顺序、写回及锁内共享上下文，校正伪代码、测试台与基线。
- v0.3-draft（2026-12-02）。按委托人授权修订 Spec／Plan／UAT。补组级谓词编译分桶、选择器计数、快确认与严格复算的分支合同、密集角色计数和 UAT 错误码。
- v0.2-draft（2026-12-02）。把消除权限乘法放大列为 0.40 架构升级的联合验收项；以 `3c49472c` 复核保存、预览、模板和治理读面，补充可信确认、跨 Schema 唯一键、个人约束隔离以及权限等价负控。
- v0.1-draft（2026-12-02）。初稿。记录 `groupTableGrants` 谓词笛卡尔积根因，补充全链路 6 处笛卡尔积／乘法放大风险排查矩阵及 1 处干净对照，定义单写序列化契约、预览／批量接口／治理读面线性化约束与 SC-01–SC-08 验收门槛。

## 闭口层级

- 层级：功能合同
- 本条承诺：治理方在不少于 2,800 张表、20 组行策略的宽角色下预览与保存权限时，控制面单次耗时与内存满足 SC2 的实测门槛（设计目标为随表数、策略组数和工具数线性增长，上界的证明与达顶降级在统一架构合同 §12 X-03 冻结），20 并发与 30 分钟连续混压下零 `rss-replace`，且每个鉴权结论与 v1 逐项等价、任何解析失败都拒绝而不放行。
- 本条承诺（读侧）：Agent、角色、令牌三页的列表、详情与摘要在 GET 路径上只读治理读模型，不编译、不扫盘，响应规模不随维度乘积增长；编辑表单改从 `edit-base` 读取已提交权威底稿，合法编辑保存不受读模型影响。
- 本条出口：逐项列出，缺一不可。v1 的 SC-01–SC-08（含下列 SC-04 严格复算分项与快路径计时分项）一律沿用 v1 出口的取证条件：`target-3m` 隔离 Docker `2C/2Gi`＋前台 Chrome 1920×1080 的完整跑次，与测试台通用门禁档 `2C/4Gi` 分列、独立判定（总实施计划 `lucy-20261203-v040-architecture-integration-plan.md:73`）；SC-04 快路径计时分项缺合规夹具时仍按 v1 原规则记 BLOCKED；SC2-03 的支持规模（target-10k，2C/4Gi）不受影响：
  - v1 原文保留的 SC-01、SC-02、SC-03、SC-05、SC-06、SC-07、SC-08（§V1），验收指针与门槛不变；SC-06 的编译计数窗口按 §V1 迁移到读模型代次构建阶段，与 SC2-15 的 GET 零编译同时判定；
  - v1 SC-04 的严格复算分项：四个入口及向导的绑定与留存、无凭据字段的旧对象或无法证明代次走严格复算、已知漂移／失效／篡改返回 `409 ROW_POLICY_PREVIEW_REQUIRED` 且零写入／零撤权意图、已记录的 RACS 请求按原合同重放；
  - v1 SC-04 的快路径计时分项（锁内 P95 ≤ 100 ms、零全量预览、零逐表目录 I/O）按 v1 原规则：没有可证明的快路径夹具时记 BLOCKED，不阻断本条出口；快确认是否开工由快确认 Plan 的数据门控判定；
  - SC2-01–SC2-03、SC2-05–SC2-19（SC2-09 仅消费侧）中不依赖 W3 的部分；
  - SC2-20（条件 SC，数据门控）：前置未齐或缺合规跑次记「待判定」，不阻断 W2 收口；合规跑次 p99 ≤ 250 ms 登记「不开工，附数据」，不算失败；超门槛则开工，两项门槛都 PASS 才关闭 SC2-20。
  - INV-06 数据面零扫盘分项单独处理：它属统一架构合同 §10 中 W1b 所管的 MCP 数据面共享消费路径，须 I-171-CAT、`G-172-B2`、`G-171-FENCE` 三项门禁通过后才验收。门禁前数据面保留现状纯 MCP 严格路径，该分项与 GOV3-07 的数据面分项记 BLOCKED；本条出口不主张 INV-06 已满足，也不以控制面分项代替。

  以上在现行监督器策略与现行准入下独立判定，对应测试台既有 WRC 用例与 WRC2、GOV3 的独立用例。
- 联合跑次（不作本条出口，结果单列）：W3（REQ-0171 统一准入与暂停豁免）落地后的 GOV3-03、REQ-0202 门控跑次；W4（REQ-0143）不触发本条任何验收。
- 候选版本取证：按 DEVELOPMENT「功能闭口与发布取证」另行登记，测试台独立判定。
- 不在本条出口：冷启动峰值与整份文档处理次数（REQ-0173）；目录有效性与故障注入 F1–F8（REQ-0173）；统一准入、监督器策略（REQ-0171）；守卫与守卫 v2（REQ-0143）；错误码表与前端重试纪律（REQ-030-096）；整库旅程、证据等级；客户 K8s／amd64 交付。
- 上线关系：本条收口不表示可上线。

## 1. 背景与 v1 差距

v1.0 修掉了谓词复制和逐表重解析：175 s → 0.9–3 s 的试运行，见 v3 跑次。但 WRC-01／WRC-R2 在实机上仍然 FAIL：单次宽写入时进程树峰值 647–926 MiB，冷启动 640–730 MiB 引发连环替换（v3c 跑次）。根因已在 REQ-0172 架构审阅报告（2026-12-09 过程稿）§2 中重排，要点如下：

1. 写路径整份 `access.yaml` 文档反复渲染与解析（`access-store/wal-reader.ts:32`、`access-store/wal-write-service.ts:167-168`）；
2. 原生分配器驻留；
3. 能力集、预览 DTO、守卫、审计中残留的笛卡尔积或整份复制；
4. 冷启动全量 YAML 解析叠加监督器零退避；
5. 重编译与交互请求同进程。

## 2. 问题边界与非目标

**边界内：**
- 权限编译内核（`webui/server/proxy/acl.ts` 的 IR、投影、哈希、热路径查找）；
- Admin 预览与保存（`webui/server/admin/agents.ts`、`webui/server/admin/roles.ts`、`webui/server/admin/permission-display.ts`）；
- 写路径整份物化（`webui/server/access-store/**`）；
- 目录索引（`webui/server/catalog-yaml-cache.ts`、`catalog-reload.ts`、`yaml-parse-async.ts`）；
- 审计快照写入（`webui/server/proxy/audit.ts`）；
- 前端预览消费（`webui/src/pages/admin/AgentDetail.tsx`、`RoleDetail.tsx`、`McpPlayground.tsx`、`webui/src/lib/agentRosterSummary.ts`）；
- 治理读模型与三页读取（`webui/server/admin/agents.ts`、`roles.ts`、`tokens.ts`、`authorization-summary.ts` 的 GET 路径，`webui/src/lib/adminGovernanceListQueries.ts`）。`CatalogIndex`、整份物化 memo 与审计表 SQL 虽在 `catalog-yaml-cache.ts`、`access-store/**`、`agent-statistics-queries.ts` 中，但归 REQ-0173。

**非目标：**
- 不改权限语义本身：工具 × 来源元组并集、行权限 OR、Agent 约束 AND、DNF 上限 32（`proxy/agent-constraints.ts:19`）全部不变。
- 不改 `stableJson` 与 `computeAccessConfigDigest`（`acl.ts:4277`，已持久化在 WAL）。
- 不改 WAL、冷证明、`compileInputsDigest`、`previewProof`／`authorityProof` 线格式。
- 不修 WRC-03 快确认的 `baseline_missing`，它另属快确认 Plan。
- 不改监督器阈值和替换策略（列为 REQ-0171 修订提案）。
- 不改收窄守卫的持久化格式（列为 REQ-0143 依赖）。
- 不改导航 IA，不新增页头主按钮。
- 不修 W3"宿主改 `_schema` 后已提交策略不刷新"（既有风险，另行登记）。

## 3. 受影响画像

依据 `docs/governance/user-personas.md` §4.2 与 §4.4，按画像的受影响子面判定，最差子面决定该画像的总判定（§4.4）。跨 REQ 的收益（冷启动、监督器）不计入本条。

| 画像 | 受影响子面 | 判定 | 变更前 | 变更后 | 验收 | `↓` 的补偿 |
|---|---|---|---|---|---|---|
| 问数方 | 宽角色 Agent 的 MCP 问数 | ＝ | 鉴权对约 5,600 条能力线性扫描 | 索引查找，结论与 v1 逐项等价 | WRC2-07、WRC2-11、WRC2-12 | — |
| 治理方 | ① 三页打开与翻页 ↑；② 宽角色预览与保存 ↑；③ 打开编辑表单、保存冲突后取最新值 ↑；④ 高负载下的重型预览 ↓；⑤ 写后立即查看 ↓ | ↓（最差子面 ④⑤） | ① Agent 名册 16 s、宽角色详情约 28 s；② 全量预览体（字节数由 GOV3-R0 基线补测），并发即替换、断连；③ 每次复用详情 GET 并触发预览编译；④ 无准入，长时间等待或断连；⑤ 写后首读现场编译，慢但即时 | ① 轻读投影，预算见 SC2-13、SC2-16；② 摘要加分页明细；③ `edit-base` 只读该主体已提交记录，零编译；④ 可能收到 429（带 `Retry-After`）或 408；⑤ 保存响应在展示切换后返回（最多多等 2 s），随后首读即见新内容，只有发布未完成才显示「正在加载…」（`pending`） | ① GOV3-01、02、10；② WRC2-01、02、10；③ SC2-19；④ GOV3-09a、09b；⑤ GOV3-02、12 | ④ 见 P-1；⑤ 见 P-2 |
| 运维方 | ① 审计推断问询的会话簇 ↓；② 三页读引发的控制面替换 ↑ | ↓（最差子面 ①） | ① 同一会话按 `permission_snapshot_hash` 聚簇（`proxy/audit.ts:2649-2672`）；② 一次重读可推过 640 MiB | ① 哈希换代时，若不补偿，跨升级的会话簇会断开一次；② 轻读不编译、不扫盘 | ① WRC2-08；② GOV3-07、11 | ① 见 P-3 |
| 管理层 | 授权摘要与访问关系图 | ＝ | `capabilityDigest` 同源 | `capabilityDigest` 逐位不变 | WRC2-07 | — |

**画像总判定：** 问数方 ＝；治理方 ↓（最差子面为高负载预览与写后立即查看，均有补偿）；运维方 ↓（会话簇，有补偿）；管理层 ＝。可达客户端：治理方与运维方为 WebUI（Chrome 1920×1080）；问数方为纯 MCP。

**补偿与验收：**
- **P-1 高负载预览（GOV3-09a、GOV3-09b）。** 操作：在 429 或 408 后查看面板，点「重试」。成功判据：
  - 草稿完整保留；
  - 面板写明原因（容量已满、暂停或超时）与建议等待时间；
  - 自动请求次数符合统一架构合同 §5.1 的重取时序；
  - 点「重试」恰发 1 个请求，在负载解除后成交；
  - **408 的适用边界（委托人 2026-12-09 裁定：限定支持规模；统一架构合同 §5.1）：** v1 B-1 不变，保存仍须完整预览签发的完整确认对象。支持规模（SC2-03 的 target-10k 夹具及以下，2C/4Gi）内空载时，合法完整预览冷态与暖态都不得 408，出现即判 FAIL；负载下的 408 在负载解除后「重试」成交，随后完整确认并保存；超出支持规模的空载 408 作为已知限制披露，不承诺保存路径（变更前同一请求无预算，以网关 504 或进程替换告终，不构成回退）。缩小展示范围的 `requestedOnly`（`RoleRowPolicyPanel.tsx:204-214`，承接 REQ-0213 第 41、64 行）只用于查看，不签发可用于保存的确认。验收：空载零 408 并完成保存；负载下 408 → 重试 → 完整确认后保存成交。
- **P-2 写后立即查看（GOV3-02、GOV3-12）。** 操作：保存后停留在详情页或返回列表。成功判据：
  - 回执 `readModelReady=true` 时，保存后的第一次读取即看到自己的写入；
  - 回执 `readModelReady=false`（发布提前失败或到达 2 s 上限）时，前端带 `minRev` 按 1 s 间隔重取；超过 15 s 仍为 `pending` 时显示「正在加载…」与「刷新」，点一次恰发 1 个请求并在发布后看到新内容；
  - 任何时刻都不显示早于本次写入的业务数据。
- **P-3 会话簇（WRC2-08）。** 推断问询重建（`rebuildInferredTurns`，`proxy/audit.ts:2719`）的切簇条件改为：`policy_version` 与 `capability_digest` 都不变、只有快照哈希因版本不同而变化时，不切簇。哈希版本经 `permission_snapshots.hash_version` 关联。操作：取一个跨升级的会话，在审计页的推断问询视图查看，并导出。成功判据：
  - 升级前后同一会话仍为一个簇；
  - 调用明细导出（`access_log`，含 `lucy_session_id`、`permission_snapshot_hash`、`capability_digest`）中，该会话升级前后的行通过 `permission_snapshot_hash` 关联到权限快照导出（`permission_snapshots`，`audit-export-v2.ts:886-904`），后者两侧的 `hash_version` 分别为 1 和 2，`capability_digest` 相同；
  - **回退环境的追溯路径：** 回退到旧镜像后，旧代码按原规则切簇一次。运维方在审计导出中按 `lucy_session_id` 过滤，仍能取到该会话升级前、升级后与回退后的全部行。各行的 `capability_digest` 在权限未变时相同，可据此核对为同一权限快照。成功判据是三段行数之和等于会话总行数，且 `capability_digest` 一致。回退后的这次切簇同时在发布说明中披露。
  - **导出口径：** 调用明细导出的列不变；权限快照导出只增加 `hash_version` 一列（只增不改，旧行缺值按 1 解释）。
  - **反控：**
    - `capability_digest` 为空的行按原规则切簇；
    - `capability_digest` 确实变化（权限真实变化）时照常切簇；
    - `policy_version` 变化时照常切簇。

## 4. 不变量

- **INV-01 拒绝优先。** manifest 不可读、格式非法、符号链接越界、竞态窗口用尽、预算超限时，Admin 预览返回显式错误，运行时鉴权拒绝。IR 构建违反约束（class 掩码相交）时，Admin 预览返回显式错误，该代次不发布；运行时按 §8 该行的权威终态分支处理，无法以当前已验证策略判定的受影响请求不返回业务数据。任何路径都不得回退到"全部放行"或陈旧索引（安全模式）。
- **INV-02 语义等价。** 对任意配置，`[...projectCapabilities(buildPermissionIR(roles))]` 与 v1 `dedupeCapabilities(roles.flatMap(buildCapabilities))` 深度相等且顺序一致；`capabilityDigestStreaming(ir) === capabilityDigest(v1)`；每个 `(tool, table, connectionId?)` 的结论、拒绝原因全文（`table_forbidden:<表>`、`capability_forbidden:<工具>:<规范来源>`）与放行时选中的授权条目都与 v1 相同，包括 legacy 放行的判定次序（精确授权未命中后仍检查 `legacyAllow`，见 `acl.ts:5458-5489`）。
- **INV-03 不放宽权限。** 多角色合并不得产生任何单角色都没有授予的 `(tool, source)` 对。
- **INV-04 确定性哈希。** `computeSnapshotHashV2` 跨进程、跨重启、跨插入顺序结果相同；所有排序用字节序；`EffectivePermissions` 任一语义字段变化都会改变哈希。
- **INV-05 内存界。** 合同底线：单请求工作集与响应体不随 |T|×|S| 增长（AC-01），容量满足 SC2 门槛。设计目标为常驻 O(|T| + |S|·g + |P|)、g ≤ 角色数，单请求工作集 O(页大小 + 能力组数)；上界与达顶降级以统一架构合同 §12 X-03 冻结版本为准。写路径整份文档处理次数归 REQ-0173（统一架构合同 §7.1）。
- **INV-06 数据面不扫盘。** 数据面鉴权只使用 `CapturedPreparation` 下发的已提交 IR 与 `CatalogIndex`（REQ-0173 交付；属 W1b 路径，三项门禁通过前不启用，数据面保留现状严格路径，见闭口层级）；`lucy_explain_query` 不再新建 source map（现状：`proxy/mcp-proxy.ts:2344` → `acl.ts:874-882` 的 `extractSourceRefs` → `acl.ts:398-404` 的 `loadSourceMap` 现取重建）。
- **INV-07 预算前提。** 预览与 `?detail=full` 属于 REQ-0171 统一准入的"重型读"类；三页列表、详情与摘要属于"轻读"类，GET 路径满足统一架构合同 AC-07；请求路径上没有整份文档渲染或解析。
- **INV-08 预览一致。** 分页明细的并集恰好等于摘要所述的全集，无重无漏；`previewDigest` 变化后，旧游标一律返回 409。

## 5. 架构

类型与签名的完整草案原载 REQ-0172 架构审阅报告 §6（过程稿，不作规范依据）。本节固定其中的合同要点。

### 5.1 正交权限 IR

本节的数据布局与复杂度为设计示意，最终以统一架构合同 §12 X-01、X-03 的冻结版本为准；合同底线是 INV-01–INV-03 与 AC-01。

- **结构：** `PermissionIR = { toolTable, toolIndex, sources: Map<SourceKey, CompiledSourceEntry>, sourceOrder, policies: Map<PolicyRef, RowGrant> }`。
- **来源条目：** 每个 `CompiledSourceEntry` 含 `classes: {tools: ToolMask, grant: PolicyRef}[]`（掩码互不相交）、`anyTools` 和可选的 `finalRows`。
- **`ToolMask`：** 变长位集，不设工具数上限；现行任何合法配置都能装入。等价用例覆盖工具数 1、31、32、33、64 的边界（WRC2-07）。
- **`PolicyRef`：** 对 `{kind, predicates, orArms}` 做完整 sha256，不复用 64 位的 `rowGrantDigest`（`proxy/row-policy.ts:280`）。
- **兼容：** `EffectivePermissions.capabilities` 在一个列车内保留为惰性 getter，每次访问计入指标 `lucy_capabilities_projection_total`；`resolvedJson` 改为按需的 `toResolvedJsonV1`。

### 5.2 运行时查找（设计附录：统一架构合同 §12 X-01，W2 开发授权前以金样本冻结）

合同底线是 INV-02。下列步骤是设计示意，最终以 HEAD 为预言机的金样本冻结。

`lookupCapability(ir, tool, table, connectionId?)` 取代 `capabilityDenyReason`／`resolveCapabilityForTable` 中的 `.some`／`.find`（`acl.ts:5458-5489`、`acl.ts:5499-5512`），逐步复刻现行语义：

1. **键构造：** `t = normalizeRef(table)`。`entry = lookupReverse(t, catalog, connectionId)`（`acl.ts:818-830`），规则如下：
   - 带 `connectionId` 时，先查 `(connectionId, t)`；
   - 未带或该查找未命中时，都在全目录中找 `physicalTable = t` 的条目，恰好唯一时取用；
   - 多义或无匹配时为空。

   `conn = entry?.connectionId ?? normalizeRef(connectionId ?? "")`，`key = sourceIndexKey(conn, t)`。反查为空时键仍有定义，判定照常进行。
2. **索引：** IR 另建 `byIndexKey: Map<sourceIndexKey, SourceKey[]>`。v1 的能力构建先按 `(tool, connectionId, physicalTable)` 合并行授权、保留首个代表，再按工具与 `canonicalSourceKeyDisplay`（`localeCompare`）排序（`acl.ts:1322-1338`）；IR 的代表选取与合并须与之一致，细节在 X-01 冻结。
3. **精确授权：** 在 `byIndexKey.get(key)` 的规范来源中，按上述顺序取第一个 `anyTools` 含该工具位的来源，返回其类的授权。这与 v1 `.find` 在已排序数组上的结果相同。
4. **legacy：** 成员判定（`capabilityDenyReason`）未命中且 `legacyAllow ∧ t ∈ tables` 时放行（`acl.ts:5476`）。授权条目解析（`resolveCapabilityForTable`，`acl.ts:5499-5512`）没有 legacy 分支，此时不返回条目，与 v1 一致。
5. **拒绝原因：**
   - `byIndexKey.get(key)` 为空时，返回 `table_forbidden:${t}`。
   - 否则返回 `capability_forbidden:${tool}:${display}`，其中 `display = canonicalSourceKeyDisplay(entry ?? {connectionId: conn, schema: "", sourceName: "", physicalTable: t})`（`acl.ts:5482-5488`）。

### 5.3 快照哈希 v2（设计附录：统一架构合同 §12 X-02，W2 开发授权前以逐字段编码表与金向量冻结）

合同底线是 INV-04 与输出长度。`K`、`A` 帧的键值编码，以及 `S` 帧对 `finalRowsBySource` 的覆盖，在 X-02 冻结。本节是规范编码的设计正文，X-02 冻结版本优先于本节；审阅报告 §6 中的帧描述（含 `mask(u8)`）已被本节取代。

- **算法与输出：** SHA-256，输出为 64 个小写十六进制字符（256 bit）。
- **前缀：** UTF-8 字节 `LUCY-EFFECTIVE-PERMISSIONS`，后接 `0x00`，再接版本字节 `0x02`。
- **基本编码：**
  - 字符串：`u32be(字节长度) ‖ UTF-8`；
  - 布尔：1 字节，`0x00` 或 `0x01`；
  - 整数：`u32be`；
  - 可选字段：1 字节存在标记（`0x00` 缺省，`0x01` 存在）后接值；
  - 集合：`u32be(元素数) ‖ 各元素编码`，元素按编码后字节序（`Buffer.compare`）排序。哈希路径禁止 `localeCompare`。
- **帧：** `tag(1 字节 ASCII) ‖ u32be(载荷字节长度) ‖ 载荷`。帧序固定为 R T D B C M O G K V L J S P A，与字段的对应如下：

  | tag | 字段 |
  |---|---|
  | R | `roleIds` |
  | T | `tools` |
  | D | `deniedTools` |
  | B | `tables` |
  | C | `connections` |
  | M | `metaTools` |
  | O | `opsTools` |
  | G | `opsGrants`：每项为 `stableJson` 字符串，组成集合 |
  | K | `roleMetaTools` |
  | V | `sourceMapVersion`：字符串，可选 |
  | L | `legacyAllow` |
  | J | `stableJson(rolesJson)` |
  | S | 来源 |
  | P | 策略表 |
  | A | `agentConstraintsBySource`：可选；键排序，值为 `stableJson` |

- **S 帧（来源）：**
  - 先写 `u32be(来源数)`；
  - 来源按 `SourceKey` 的 UTF-8 字节序排列，每个来源依次写 `key`、`connectionId`、`schema`、`sourceName`、`physicalTable` 五个字符串；
  - 再写 `u32be(类数)`，各类按 `(掩码编码, PolicyRef)` 的字节序排列，每类写掩码编码与 `PolicyRef` 字符串；
  - 最后写 `finalRows`，按可选 `PolicyRef` 编码。
- **掩码编码：**
  - 哈希专用工具表为 `tools` 按 UTF-8 字节序排序后的下标，不使用运行时 `toolTable` 的 `localeCompare` 序；
  - 掩码为小端位集，第 i 位对应哈希工具表下标 i；
  - 编码为 `u32be(字节数 n) ‖ n 字节`，去掉末尾全零字节，空掩码时 n = 0；
  - 工具数 1、31、32、33、64 均适用。
- **P 帧（策略表）：** 先写 `u32be(策略数)`。策略按 `PolicyRef` 字节序排列，每项写 `PolicyRef`，再写 `stableJson({kind, predicates, orArms})`。
- **金向量：** 至少 6 组固定输入及其期望输出放在测试夹具中：空权限、1 个工具、32 个工具、33 个工具、64 个工具加 legacy、含 Agent 约束。控制面与数据面两个进程分别计算，必须逐位相等（WRC2-08）。
- **配套改动：**
  - `permission_snapshots` 增量加列 `hash_version INTEGER NOT NULL DEFAULT 1`，新行写 2；
  - 递增 `POLICY_SNAPSHOT_COMPILER_VERSION`；
  - 不设双算窗口；
  - 会话簇补偿见 §3 P-3。

### 5.4 目录索引（REQ-0173 交付，本条只消费）

规范正文、有效性规则（发布证明或当前字节核验、宿主可改树严格重验）、编译后 manifest、故障注入 F1–F8 与验收均归 REQ-0173（统一架构合同 §7、§7.1）。本条只依赖两个接口：

- `committedCatalogIndex()`：返回与当前已提交代次绑定的目录索引及 `catalogIndexDigest`，并按来源给出状态：可用，或冻结（`CatalogIndexUnavailable` 加原因）。冻结只影响涉及该来源的请求，本条按 §8 返回来源级可重试错误；只有冷启动尚无任何已提交索引时整个接口不可用。宿主可改树上的来源须有在有效期内的重验证明，"未检测到变化"不作证明（统一架构合同 §2.5）。
- `strictCatalogRevalidate()`：严格重验路径，用于预览与无法证明的情形。

目录的三种情形（受管且有证明、受管但缺证明、宿主可改树）下的核验与激活分工、数据面行为和原客户端恢复路径，按统一架构合同 §2.5；数据面消费已提交索引后（W1b 门禁通过后），零扫盘在三种情形下都成立。本条控制面治理路径（提交期读模型构建、重型预览、目录页面依赖读）在 W2 内消费 `committedCatalogIndex()`，每次使用按 REQ-0173 重读证明，不经 REQ-0173 T01（统一架构合同 §10）。

`PolicyDependencies.catalogIndexDigest?` 与 `CapturedPreparation.catalogIndex` 由 REQ-0171 交付（IPC 所有者，W1c），本条消费。本条自身交付：Admin 热路径改为显式传入已提交目录索引，消除调用方未提供 `sourceMap` 时的现取构建（`acl.ts:3874` 只在调用方未传 `sourceMap` 时扫盘；`agents.ts:1511` 则无条件构建），改为消费上述接口。

### 5.5 Agent 写路径的局部改动

整份文档渲染、规范摘要与写作用域内的 memo 归 REQ-0173。本条只做 Agent 写路径上的局部改动：

- 删除 `agents.ts:1508-1520` 未被消费的解析，改为显式校验，保持 `identity.ts:184-191` 的校验语义；
- `agents.ts:2890` 透传 `reuse`；提交窗读点 `agents.ts:2992` 保持新读。

### 5.6 审计快照

`audit.ts:1193-1202` 在序列化之前查已写哈希表，按估算字节封顶（AC-04）。`resolved_json` 形状不变；首次写入属统一架构合同 AC-01 例外 (b)：每个不同 `snapshotHash` 只写一次，频率上界为每主体每代一次，字节与次数在 WRC2-08、GOV3-08 单列。

### 5.7 预览契约 v2

- **摘要：** `PermissionPreviewSummaryV2`，主体为 `capabilityGroups`（工具 × 策略组元组，满足术语标准 882 行"须展示元组"），组数 > 200 时截断并在面板写明。
- **分页明细：** 已提交主体用 `GET /api/admin/agents/:userId/effective-permissions/sources`、`GET /api/admin/roles/:roleId/effective-permissions/sources`，从读模型投影。草稿用 `GET /api/admin/permission-previews/:previewId/sources`，从预览缓存条目投影（统一架构合同 §2.3）：
  - 预览成功时登记条目，键为操作者、主体与候选摘要；按估算字节封顶，5 分钟过期，不续期。
  - 翻页零编译、零目录读取，按轻读准入。
  - 每页 ≤ 100 条，游标绑定 `previewDigest`。
  - 条目过期、淘汰、重启或摘要漂移时，返回 409 `PERMISSION_PREVIEW_STALE`，页面保留草稿并提供重新预览。
  - 每页先经现有鉴权；请求者须与条目的操作者、项目一致，否则 404。
  - 每页核对条目记录的依赖代次（已提交 `policyRev`、`catalogIndexDigest`、模板与启用表摘要），任一变化返回 409；写出前复核请求者当前授权，并按当前来源状态过滤：冻结来源的行只给冻结状态、不返回业务数据，同页其他来源照常；已提交主体的来源明细投影同样过滤（统一架构合同 §2.3、§2.5）。
- **切片让出（承接 v1 被取代条款）：** 影响面按"角色到成员"索引求取，同一角色组合只编译一次；逐表预览循环按片让出事件循环。`previewProof`、确认对象与 `409 ROW_POLICY_PREVIEW_REQUIRED` 语义不变。验收见 SC2-18。
- **统一构造器：** `agents.ts:752-786` 与 `roles.ts:222-249` 两处预览构造器合并为一个 `buildPermissionPreviewSummary`。
- **兼容：** `?detail=full` 返回 v1 全量（保留一个列车，归重型读，属 AC-01 例外 (a)，字节单列，不进入 GOV3 主路径）；响应头 `X-Lucy-Preview-Shape`；Role 的 `confirmation.affectedTables` 不变。

### 5.8 跨 REQ 依赖声明（本条不交付持久化或策略变更）

- **D-0143：** 收窄守卫分组表示 `NarrowingGuardV2` 及其编码器整体归 REQ-0143（对齐矩阵 E1、E2）：先在 v1 上完成 171-F，退场旧保护后再在 WAL 上切 v2。本条不交付守卫相关代码。
- **D-0171：** 监督器"连续 2 次采样才替换、启动宽限 ≤ 90 s、替换后退避 1→16 s"与统一准入归 REQ-0171（对齐矩阵 A2、A3）。本条独立出口按现行监督器策略判定，不依赖该提案生效；W3 落地后的联合跑次结果单列（见闭口层级）。

### 5.9 治理读模型与三页读取期规则（本条为唯一所有者）

规范正文见[统一架构合同](../roadmap/lucy-20261209-governance-plane-unified-architecture.md) §2.1–§2.4 与 §3（AC-01–AC-07），本节只列本条的交付项：

- 读模型换代、失效规则与写后读（同步发布、写窗按 REQ-0171 §3 三类终态结束（提交成功以展示切换点或发布未完成转换结束；确认未提交撤销 `dirty`；结果不明转发布未完成）且每类响应在本类写窗结束后返回、只有提交成功带持久化回执、写窗内按 REQ-0132 服务原正文、发布未完成后的 `pending` 协议（整响应沿用 REQ-030-096 X3 格式；混合列表的行级占位与 `publish_pending` 原因经 F-02 登记为 X3 扩展）、`minRev`、写出前按查看者复核）按统一架构合同 §2.4；`runtimeAck` 语义不变；展示发布协议只适用于统一架构合同 §2.4 开头列出的读模型投影端点，`edit-base`、草稿翻页与页面依赖请求不适用；

- 提交期在同一事务后生成 `GovernanceReadModel`（`AgentRow`、`RoleRow`、`TokenRow`），按 `RoleSetKey` 去重编译，按 WAL 修订号换代；
- Agent 详情、角色详情与授权摘要从读模型投影，去掉 GET 上的现场编译（`agents.ts:1114-1126`、`acl.ts:3465-3543`、`authorization-summary.ts:917-1002`）；
- 新增 `GET /api/admin/agents/:id/edit-base` 与 `GET /api/admin/roles/:id/edit-base`（统一架构合同 §2.2）：返回该主体已提交权威配置与 `version`、`baseObjectVersion`，零编译、零目录读取、零整份渲染，任何时候不返回展示快照，也不返回 `pending`（读模型冷启动、带 `minRev`、写窗内、发布未完成时都返回已提交状态）；编辑表单初始化、保存冲突后取最新值、重新预览前重取改用它（现状 `RoleDetail.tsx:651-655,946,1385`、`AgentDetail.tsx:432,607,668` 复用详情 GET）；
- Agent 列表禁止完整解析权限载荷（`agents.ts:1222-1231`、`:2277`），先分页再组装（现状 `sliceAdminListPage` 在全部计算之后才切页）；
- 角色列表行去掉 `users[]`，改为 `boundAgents` 计数加成员分页（`permission-display.ts:355-360`）；
- 角色选择器改为服务端检索加游标（`src/lib/adminGovernanceListQueries.ts:87-148`）；
- 令牌列表从 `TokenRow` 投影；"最近使用"的 SQL 归 REQ-0173（对齐矩阵 C4）；
- 前端超过 200 行的列表虚拟化，包括角色详情成员与 Agent 确认抽屉。

## 6. 核心流程（伪代码）

以下伪代码为设计示意；发布原子性、预留与单飞取消以统一架构合同 §12 冻结版本为准。

```text
COMPILE(subject, accessConfig, committedCatalog):
  roles ← resolveRoles(subject, accessConfig)                       # 失败 → 拒绝（INV-01）
  for r in roles:
    toolsMask_r ← mask(r.dataPlaneTools)                             # 变长位集，无上限
    for s in selectSources(r.selectors, committedCatalog):           # 索引查找，不扫盘
      g ← r.sourceGrants[s] ?? ALL
      ref ← policyRef(g)                                             # 完整 sha256，含 orArms
      policies[ref] ← g
      E ← entries[s] ?? new(s)
      for c in E.classes where c.tools ∩ toolsMask_r ≠ ∅:            # 已有工具子集：OR 合并
        split c into (c.tools ∩ toolsMask_r, OR(c.grant, ref)) and (c.tools \ toolsMask_r, c.grant)
      add (toolsMask_r \ ∪E.classes.tools, ref)
      E.anyTools ← ∪E.classes.tools
  apply agentConstraints → E.finalRows (AND, DNF ≤ 32，超限 → final_rows_limit_exceeded)
  assert classes 掩码互不相交                                         # 违反 → 拒绝
  ir ← freeze(entries, policies, toolTable(localeCompare), sourceOrder(localeCompare))
  capabilityDigest ← STREAM_DIGEST_V1(ir)                            # 逐位等价
  snapshotHash ← HASH_V2(subject fields, ir)
  return EffectivePermissions{ir, capabilityDigest, snapshotHash, capabilities: lazy}

AUTHORIZE(tool, table, connectionId?, perms, catalog):          # 复刻 acl.ts:5458-5489
  t ← normalizeRef(table)
  entry ← lookupReverse(t, catalog, connectionId)                # acl.ts:818-830；可为空
  conn ← entry?.connectionId ?? normalizeRef(connectionId ?? "")
  key ← sourceIndexKey(conn, t)
  b ← perms.ir.toolIndex.get(tool)
  for sk in perms.ir.byIndexKey.get(key) ?? []:                  # v1 能力数组顺序
    E ← perms.ir.sources.get(sk)
    if b ≠ ∅ ∧ bit(b) ∈ E.anyTools:
      c ← the class with bit(b) ∈ c.tools
      return ALLOW(grant = policies[E.finalRows ?? c.grant])
  if perms.legacyAllow ∧ t ∈ perms.tables: return ALLOW          # acl.ts:5476
  if perms.ir.byIndexKey.get(key) = ∅: return DENY "table_forbidden:" + t
  display ← canonicalSourceKeyDisplay(entry ?? {connectionId: conn, schema: "", sourceName: "", physicalTable: t})
  return DENY "capability_forbidden:" + tool + ":" + display

PREVIEW(subject, draft):                                          # 重型读准入
  perms ← COMPILE(subject, draft, strictCatalogRevalidate())     # REQ-0173 接口
  d ← previewDigest(perms); id ← previewCache.put(operator, subject, draft, perms, d)
  return Summary{ previewId: id, previewDigest: d, counts, capabilityGroups ≤ 200, truncated }
PREVIEW_PAGE(previewId, cursor, limit ≤ 100):                    # 轻读准入，零编译
  e ← previewCache.get(previewId) else 409 PERMISSION_PREVIEW_STALE
  if cursor ∧ cursor.previewDigest ≠ e.previewDigest: 409 PERMISSION_PREVIEW_STALE
  items ← next limit keys after cursor.afterKey in byte order
  return Page{ e.previewDigest, total, items, nextCursor }
```

## 7. API 与数据契约变更

| 面 | v1 | v2 | 兼容 |
|---|---|---|---|
| `EffectivePermissions` | `capabilities[]` 常驻；`resolvedJson` 常驻 | 新增 `ir`；`capabilities` 惰性；`toResolvedJsonV1()` | 一个列车内 getter 可用；下一列车删除 |
| `capabilityDigest` | 物化数组后计算 | 流式计算 | 逐位相同 |
| `snapshotHash` | `stableJson(hashInput)` | `computeSnapshotHashV2` | 换代一次；`hash_version` 列 |
| `permission_snapshots` | 无版本列 | `hash_version` | 增量迁移，默认 1 |
| `PolicyDependencies` | 4 字段 | 加 `catalogIndexDigest?`（REQ-0171 交付） | 可选，旧代缺省视为未知并全量校验 |
| `CapturedPreparation` | 不含目录索引 | 加 `catalogIndex`（REQ-0171 交付） | 进程内结构 |
| 轻读响应 | 无代次字段 | `readModelRev`；可带 `minRev` 请求 | 新增，缺省行为不变 |
| Agent／Role 预览体 | 全量 `capabilities`／`sources`（Role 512 阈值省略） | `PermissionPreviewSummaryV2` | `?detail=full` 保留一个列车；`X-Lucy-Preview-Shape` |
| 分页明细端点 | 无 | 3 个新端点；预览摘要带 `previewId` | 新增 |
| 编辑底稿端点 | 无（复用详情 GET） | `GET …/agents/:id/edit-base`、`GET …/roles/:id/edit-base` | 新增；前端编辑路径切换 |
| 错误码 | — | 409 `PERMISSION_PREVIEW_STALE` | 新增，需登记术语 |
| `confirmation.affectedTables` | 原样回显并绑定摘要 | 不变 | — |
| 收窄守卫 | v1 平铺 | 不变（D-0143） | — |

## 8. 错误与拒绝

| 场景 | Admin 预览／保存 | 运行时鉴权 |
|---|---|---|
| `CatalogIndexUnavailable`（来源冻结，REQ-0173 产生） | 读取路径（目录 GET、`templates/batch`、Agent／角色预览与 `preview-row-policy`）返回 200，冻结来源以 `{state:"frozen", reason, retryAfterMs}` 出现、无业务数据，其余来源正常；范围含冻结来源时预览不签发确认对象与 `previewProof`；只有写入动作返回 D 类 503 并写明原因与 `Retry-After`、保留草稿，须先登记进 REQ-030-096 附录 A 再合入；保存的冻结门禁位于鉴权与 v1 B-1 已登记操作重放之后，完全匹配的已登记操作重放原回执，不返回 503；D 类 503 的范围按统一架构合同 §2.5 列出的动作路径（Agent／角色 PATCH 与 POST、行策略模板保存、角色删除实际提交 `DELETE`（`dryRun:false`））；角色删除预检 `DELETE`（`dryRun:true`）与删除前完整预览属读取路径，冻结时返回 200、不签发确认对象；`dryRun:false` 实际提交在鉴权与重放之后受冻结门禁约束，确认后冻结的新删除返回同一 D 类 503、角色不删除，解冻后从原入口重做预检与完整预览再删除（统一架构合同 §2.5） | 只对涉及冻结来源的请求返回无业务数据的可重试 JSON-RPC 错误（`data.reason: catalog_index_unavailable:<reason>`、`data.retryable: true`，带 `Retry-After`）；不涉及冻结来源的请求照常；重验激活后原参数重试成交 |
| IR 违反约束（掩码相交） | 500 `PERMISSION_IR_INVARIANT` 并记录，不发布该代次 | 按 REQ-0171 §3 权威终态分支（`lucy-20261202-control-data-plane-decoupling-spec.md:144`）：① 候选确认未提交且原策略仍是当前权威时，候选不发布，既有合法请求按当前已验证策略继续成交；② 目标代次已提交或提交结果不明、无法验证受影响请求的当前授权时，按 REQ-0171 §3 保留适用保护并进入恢复，受影响范围返回无业务数据的可重试错误（统一架构合同 §5.2 出口 2，`policy_scope_unverified`），健康范围继续成交，恢复核实后按原身份重试成交；两支都不回退到全部放行或陈旧索引（INV-01） |
| DNF 超 32 | 400 `final_rows_limit_exceeded`（不变） | 不变 |
| 预览游标过期或依赖代次变化 | 409 `PERMISSION_PREVIEW_STALE` | — |
| 草稿翻页的请求者与条目操作者或项目不符 | 404（不泄露条目存在） | — |
| 预览代次过期 | 409 `ROW_POLICY_PREVIEW_REQUIRED`（不变） | — |

## 9. 验收标准

WRC2／GOV3 为既有 [UAT-SUITE-WIDE-ROLE-CARTESIAN](../qa/uat/suites/wide-role-cartesian-elimination/suite.md) 内的用例组，不另建 Suite ID。门槛以下表为准，测法与夹具在该套件中细化；本轮文档 CR 不产生运行验收结论。M0 基线只允许收紧门槛，不允许放宽。v1 的 SC-01–SC-08 按 §V1 原文保留，与下表 SC2 并列有效，不被 SC2 取代；下表「关系」列只说明来源。

**测量通则（v1 原文保留，适用于 SC-01–SC-08 与全部 SC2）：** 每个正式延迟门槛使用至少 40 个有效样本计算最近秩 P95，预先冻结镜像摘要、角色与 Agent、模板数、缓存初态及背景负载。所有超时与错误计入原始结果并单独判定。冷暖态、浏览器与 API、快确认与严格复算分列（v1.0 第 220 行，原文见附录 V1）。

| SC | 内容 | UAT | 关系 |
|---|---|---|---|
| SC2-01 | target-3m＋20 组策略：Agent 试运行预览暖态 P95 ≤ 800 ms、冷态首次 ≤ 2,500 ms；单次进程树 RSS 峰值增量 ≤ 60 MiB；摘要体 ≤ 64 KiB | WRC2-01 | 新增 |
| SC2-02 | 宽绑定与宽收窄 PATCH P95 ≤ 2,000 ms；进程树峰值 ≤ 480 MiB；无未登记 503（整份文档处理次数由 REQ-0173 判定） | WRC2-02 | 新增 |
| SC2-03 | target-10k（`uat_role_wide_5k`）：预览暖态 P95 ≤ 1,200 ms；PATCH P95 ≤ 3,000 ms；空载下合法完整预览冷态与暖态零 408（支持规模边界，统一架构合同 §5.1）（冷启动峰值归 REQ-0173） | WRC2-03 | 新增 |
| SC2-04 | （移交 REQ-0173，编号保留不复用）冷启动峰值与连续重启 | — | — |
| SC2-05 | 30 分钟连续混压零 `rss-replace`、零 `probe-stall`、零暂停事件；RSS 漂移 ≤ 30 MiB；宽角色主路径 `lucy_capabilities_projection_total` 增量为 0 | WRC2-05 | 新增 |
| SC2-06 | 20 并发预览加 2 个 PATCH：进程树峰值 ≤ 520 MiB；已受理成功请求的 P95 ≤ 3,000 ms，429、408、取消与恢复后成交分列计数；同键预览单飞（逐字承接 REQ-0213 SC-04：5 并发同键预览编译与目录读取各 1 次、各自拿到独立 `previewProof`、不同键互不合并）；零非预期 5xx；零 `rss-replace` | WRC2-06 | 新增；承接 REQ-0213 SC-04 |
| SC2-07 | INV-02 影子等价：语料全覆盖（含工具数边界 1／31／32／33／64、legacy 放行、两类拒绝原因全文、同名表跨连接、反查无结果或多义、同一 `(连接, 物理表)` 多个规范来源）；10 万次随机探针在结论、原因全文与选中授权上零差异 | WRC2-07 | 新增；与 v1 SC-08 并列 |
| SC2-08 | INV-04 哈希：§5.3 金向量跨进程逐位相等；确定性、全字段变异覆盖；容器内单次 ≤ 40 ms、瞬时 ≤ 8 MiB；`hash_version` 正确；§3 P-3 会话簇补偿 | WRC2-08 | 新增 |
| SC2-09 | （移交 REQ-0173，编号保留不复用）目录故障注入 F1–F8；本条只验消费侧：涉及冻结来源的部分不返回业务数据（HTTP 读取路径为 200 与来源级冻结状态、预览不签发确认对象，保存为已登记 D 类 503，纯 MCP 为可重试 JSON-RPC 错误）；不涉及冻结来源的纯 MCP 与 WebUI 请求同窗成交；原纯 MCP 客户端以原参数在重验激活后重试成交（纯 MCP 消费臂依赖共享索引冻结状态，属 W1b 门禁后验收，门禁前记 BLOCKED；WebUI 消费臂随 W2 验收，统一架构合同 §10）；保存已提交但回包丢失、随后来源冻结时，同一请求重试拿回原回执（不返回 503），新写入则返回 D 类 503；先预览、在内容摘要不变时使来源冻结、继续翻页，冻结来源只给冻结状态、同页其他来源照常，解冻后原草稿继续预览成交；带行策略角色的删除：冻结时 `dryRun:true` 预检与删除前完整预览返回 200 并显示来源原因与「重试」，期间不发出 `dryRun:false` 提交，解冻后从原删除入口发起 `dryRun:true` 预检并成功 → 重做完整预览并取得新确认对象 → `dryRun:false` 提交成功；完整确认后才冻结的新删除返回 D 类 503 且角色仍在，与已提交删除以同一操作重放拿回原回执，两条各自独立断言（统一架构合同 §2.3、§2.5） | WRC2-09（仅消费侧） | — |
| SC2-10 | 前后端契约：摘要形状、分页无重无漏、草稿翻页零编译零目录读取、`?detail=full` 等价、`affectedTables` 不变；真实浏览器计时。草稿翻页成对断言：另一操作者或另一项目请求同一 `previewId` 返回 404；条目不存在或依赖代次变化返回 409；写出前请求者被撤权时返回既有鉴权结果；以上每种拒绝后，原操作者保留草稿、重新预览并翻页成交 | WRC2-10 | 新增 |
| SC2-11 | 拒绝优先与等价边界 a–j；掩码相交注入两种权威终态：候选确认未提交时既有合法请求持续成交、候选不发布；目标代次已提交或结果不明时受影响请求在恢复前返回无业务数据的可重试错误、健康范围同窗成交、恢复后按原身份重试成交，全程零"全部放行"（§8） | WRC2-11 | 新增 |
| SC2-12 | 主路径可用：小角色、`catalog_bound`、宽角色 Agent 经纯 MCP 问数在压测中与压测后都成功 | WRC2-12 | 第一性原理 |
| SC2-13 | 三页暖态 API P95 ≤ 300 ms、响应体 ≤ 64 KiB；每类写入响应都在本类写窗结束后返回，只有提交成功返回持久化回执。回执 `readModelReady=true`（展示切换点之后返回，已确认提交时等待展示发布 ≤ 2 s）时，写入方下一次读取即见新代次；回执 `readModelReady=false`（已确认提交而展示未完成）时，写入方以 `minRev = receipt.policyRev` 读取，展示代次未达前得到 `pending`，发布收敛后下一次重取即见新代次（故障注入见 SC2-17）；写窗（自登记 `dirty=intent` 起，按 REQ-0171 §3 终态结束：提交成功至展示切换点或发布未完成转换；确认未提交时撤销 `dirty` 回到已发布代次 fresh；结果不明时标发布未完成）内其他读者按 REQ-0132 拿原正文并带 `stale/write_pending`。发布未完成后按统一架构合同 §2.4 的 `pending` 协议（整响应为 REQ-030-096 X3 格式，代次在 `display.generation`）分端点断言（只对适用展示发布协议的端点）：单主体展示端点整响应不带业务字段；列表端点受影响行为 `{id, pending:true}`、其余行完整，占位行经当前授权过滤；冷启动整响应 `pending`；带 `minRev` 的写入方 1 s 重取、不带 `minRev` 的观察者 ≥ 3 s 重取，发布恢复后下一次重取即见完整内容 | GOV3-01、02 | 承接 REQ-0145、REQ-030-087 的列表预算 |
| SC2-14 | 反笛卡尔积：工具数翻倍时响应体变化 ≤ 5%；规模翻倍时 P95 比 ≤ 2.3；角色选择器请求 ≤ 2 | GOV3-06、08 | 新增 |
| SC2-15 | GET 路径零编译、零扫盘、零整份解析（授权摘要的唯一角色编译计数归读模型代次构建阶段，按 §V1 SC-06 行判定）；读模型 ≤ 32 MiB（target-3m）、≤ 64 MiB（target-10k） | GOV3-07、11 | 新增 |
| SC2-16 | 真实浏览器五页 `primaryReady` 暖态 P95 ≤ 1,500 ms、写后首读 ≤ 3,000 ms；无一次性渲染超过 200 行的列表 | GOV3-10 | 新增 |
| SC2-17 | 读模型换代安全：写窗内只以带 `stale/write_pending` 的原正文服务受影响主体，发布未完成后不以旧代服务；观察者断言：展示切换点之后、写入回执到达之前的读取为新代次 fresh（不带 `stale`），发布未完成转换之后、回执到达之前的读取为 `pending`；超长写窗断言：写窗超过 `D_max = 180 s` 时附加 `X-Lucy-Display-Prolonged: 1`、页面升级为「长时间未更新」、记为持续降级失败并上报 P1-81 假活观测面（承接 REQ-0132 §2.1 第 3 点）；确认未提交（注入第 4 步复核不符）后的读取回到已发布代次 fresh；故障注入增量发布失败 → fail-closed 全量重建 → 最终收敛到正确代次（承接 REQ-0132 SC-02）；跨身份不串投影；在途撤权与读取交叠时无旧数据泄漏；令牌自然到期在投影时生效；目录变更后受影响摘要为 `pending` 而非旧值 | GOV3-12 | 新增 |
| SC2-18 | 切片让出（逐字承接 v1「预览摘要化与切片让出」）：200 表 × 20 可达 Agent 暖预览 P95 ≤ 1.5 s；预览期间 `eventLoop.p99Ms` ≤ 250 ms；影响面按"角色到成员"索引求取，同一角色组合只编译一次，与 `roleCompileMemo` 及现行预览结果逐表等价 | WRC2-18 | 承接 v1 被取代条款与 REQ-0213 SC-09 |
| SC2-19 | 编辑底稿：Agent 与角色的编辑表单初始化、保存冲突后取最新值、重新预览前重取均只请求 `edit-base`（真实浏览器网络记录）；`edit-base` 返回已提交权威配置与版本，编译计数、目录读取计数与整份渲染计数增量均为 0；另一身份写窗内展示详情带 `stale/write_pending`，`edit-base` 不带该头且内容为已提交状态；只读浏览与合法编辑保存在真实浏览器中各自成交；底稿过期时保存返回现行版本冲突 409，取最新值后重存成交；读模型不可用臂：权威记录已就绪、读模型尚无已发布代次（冷启动），以及注入读模型发布失败后，`edit-base` 仍返回已提交配置与版本（不返回 `pending`），编辑表单可初始化，合法编辑保存成交 | WRC2-19 | 承接 REQ-0132 §2.0 写前读豁免 |
| SC2-20 | 条件 SC（数据门控，逐字承接 REQ-0213 SC-05，`lucy-20261207-high-pressure-hardening-spec.md:122`）：权限编译与全量摘要移入 `worker_threads`，复用 `yaml-parse-async.ts` 模式。开工条件：仅当 B3 后 HWS-05 的 `eventLoop.p99Ms` 仍 > 250 ms 才开工；按 D2 改挂后，"B3 后"指 REQ-0213 B3 的两项新所有者都已交付（SC-09 → 本条 SC2-18，W2；SC-06 → REQ-0171「数据面分道准入」，W3），两项交付后按 HWS-05 正式档位（Tier 2 冷穿透，`target-3m`，4C/4Gi 或 4C/8Gi，`lucy-20261206-high-watermark-503-504-stress-suite-spec.md:87`）取证。判定分三态：两项前置未齐或缺合规跑次时记「待判定」，不阻断本条 W2 独立收口，在 W2 的 SC2-18 与 W3 的数据面分道准入都交付后触发取证；合规跑次实测 p99 ≤ 250 ms 时登记「不开工，附数据」，不算失败（REQ-0213 第 32 行原规则）；实测 > 250 ms 时开工，开工后验收：p99 ≤ 250 ms，`livez` 在重预览期间 ≤ 500 ms，两项都 PASS 才关闭 SC2-20 | WRC2-20（条件用例） | 承接 REQ-0213 SC-05 |

### 9.1 验收阻塞的归属与出口

最近已登记的 [fix6／fix7 独立候选跑次](../qa/uat/suites/wide-role-cartesian-elimination/runs/2026-12-07-dcadf9a-fix67-gate-a/report.md) 只证明对应提交、镜像、夹具和窗口的分项结果，不外推到当前 HEAD 或 v2 全量实现。WRC-01／02 及暖预览已有通过分项（但运行在 `2C/4Gi`，不能替代 v1 `2C/2Gi` 历史合同）；快确认仍缺受保护载体、产品权威接线与激活夹具。v2.0.2 修复了计时观测：旧 `verifyMs` 保留局部语义，合同全段只读 `timingsMs.lockedVerifyMs`，路由段另读 `lockedRouteVerifyMs`；无真实首写 marker、重放或拒绝不能冒充有效 full／快样本。MCP 正向行集缺定义／指标夹具不得用拒绝负控替代。连续负载两次 RSS 替换（653.23 MiB／646.37 MiB）发生在 Gate A 窗口之后，须用同编排对照归因，不能抹去，也不能倒写 Gate A 失败。具体前置、取证与分项判定见套件 cases／fixtures。v1 保留项、W2 独立项、W1b 门控项及 W3 联合项各列分母，不以一组通过替代另一组。

**新主干规范执行约束与 v1 残余闭环要求（v2.0.3 补录）：**
1. **Day-0 强制第一梯队**：后续任何修复进可跑镜像后，必须先在 `origin/main` 候选镜像上执行 5–10 分钟 Day-0（案发现场复现＋干净写窗内至少一笔加表或加 MCP 工具确认保存，并确认未打死运行时），Day-0 全绿后方可启动 `WRC2-05`/`06` 等长周期压测。
2. **核心链路专项 MIP（2026-12-15 规则）**：本条直接改动权限编译内核与鉴权热路径，属核心链路高风险档，不可按普通项豁免；功能收口前须跑受影响场景的专项 [UAT-SUITE-MCP-INQUIRY-PERF](../qa/uat/suites/mcp-inquiry-performance/suite.md)，局部对照不可替代。
3. **v1 残余项闭环清单**：① 同编排对照归因并消除连续负载后 2 次 `rss-replace`；② 在 `target-3m` **`2C/2Gi`**＋前台 Chrome 1920×1080 补跑 v1 保留项（`WRC-01/02/04/05/06` 及 `WRC-03` 严格复算完整矩阵）；③ 补齐 `WRC-07` 纯 MCP 已激活定义／具名指标夹具并验通正向受限行成交；④ `WRC-03` 锁内快确认新镜像实测计时口径（缺激活基线仍按规则记 BLOCKED，不阻断出口）；⑤ W2 独立出口（`WRC2-*`/`GOV3-*`）须待 W1a 交付、统一架构合同 §12 附录冻结与 W2 开发授权后另行启动。

## §V1 v1 正文处置（原地升级）

v1 正文按下表处置：默认原文逐字保留（收入附录 V1），只有标"取代"的条款被替换。保留条款的验收指针、正反控与门槛都不变。

| v1 位置（v1.0 行号，`60d2b7ae`；保留原文见附录 V1） | 处置 | 说明 |
|---|---|---|
| 「背景与问题定性」（第 29-37 行）、「全链路笛卡尔积与乘法级放大风险排查矩阵」（第 51-64 行） | 保留 | 作为 §1 的历史依据 |
| 「与既有合同的关系」「当前版本复核」（第 38-50 行） | 合并 | v2 关系现值见 §10；v1 已有的关系条目与当前版本复核原文保留在附录 V1 |
| 「闭口层级」「受影响画像」（第 65-85 行） | 取代，取证条件保留 | 由v2「闭口层级」与 §3 取代；v1 出口的 `target-3m`、`2C/2Gi`＋前台 Chrome 1920×1080 取证条件逐字承接到v2闭口出口的 v1 SC 项，作为独立判定的历史合同分项（总实施计划 `lucy-20261203-v040-architecture-integration-plan.md:73`） |
| 「第一性原理」（第 86-93 行） | 保留 | — |
| §1 上游单写序列化契约（第 96-105 行） | 保留 | — |
| §2 行策略预览与发布锁校验线性化，含会话级目录缓存、按主体角色集去重编译、锁内工作复用（第 106-111 行） | 保留 | 与v2 §5.7 并存：v1 管行策略预览的锁内计算，v2管预览输出形状与翻页 |
| 凭据线格式和生命周期 B-1：四个写入口、存活规则、重放顺序、三个结果（第 112-128 行） | 保留 | 快确认、凭据重放与缺证严格复算的合同不变 |
| 快路径权威代次 B-2（第 129-134 行） | 保留 | 是任务板 `G-172-B2` 的接口来源（统一架构合同 §10） |
| §3 模板批量端点与全量模板视图去重编译（第 135-139 行） | 保留 | — |
| §4 控制面能力视图与治理读面索引化：500 Agent 共用宽角色时成员集合与组合并集各构建一次、授权摘要按 `capabilitiesBySourceKey`、访问关系图索引化（第 140-151 行） | 保留 | v2 §5.9 的读模型消费这些索引，不改其语义 |
| 「高压加固补充合同」中的"预览摘要化与切片让出"（第 156-161 行） | 取代 | 由v2 §5.7 与 SC2-18 取代，原合同与验收逐字承接（统一架构合同 §7.1） |
| 「高压加固补充合同」中的"快确认次序"（第 162-166 行） | 保留 | 归快确认 Plan，数据门控不变 |
| 「核心流程（伪代码）」（第 167-217 行） | 保留 | v2 §6 为新增流程，不替换 v1 的写路径流程 |
| 「验收标准」测量通则（第 220 行） | 保留并扩展 | 同时适用于 SC2（§9） |
| SC-01 谓词去重与往返等价 | 保留 | 单元与往返等价测试 |
| SC-02 前台 Chrome 预览、确认保存与 32／33 条边界 | 保留 | 真实浏览器＋API 正反对照 |
| SC-03 200 表 × 20 Agent 调用计数与暖态 P95 ≤ 1.5 s | 保留 | 与 SC2-01 并列：SC-03 判行策略预览，SC2-01 判 Agent 试运行预览 |
| SC-04 快确认四入口、凭据重放与缺证严格复算、P95 ≤ 100 ms | 保留，分两项判定 | 严格复算分项（四入口绑定与留存、缺证严格复算、漂移／失效／篡改 409 零写入、RACS 重放）为本条出口必过；快路径计时分项（锁内 P95 ≤ 100 ms、零全量预览、零逐表目录 I/O）按 v1 原规则，无可证明夹具时记 BLOCKED，快确认开工由快确认 Plan 数据门控（v1 第 134、162-165 行） |
| SC-05 模板批量只构建一次与暖态 P95 ≤ 500 ms | 保留 | — |
| SC-06 500 Agent 共享成员集合、每个唯一角色编译一次、金样本 | 保留，计数窗口迁移 | v1 SC-06 的去重断言保留，计数窗口迁移：从"授权摘要请求期"移到"对应读模型代次的构建阶段"。500 Agent 共用宽角色时，该代次构建内同一成员集合与角色组合并集各构建一次、每个唯一角色实际编译一次，金样本等价（允许折叠完全相同的授予，保留有效授权、排序、计数、失败状态与个人约束）；发布后的授权摘要 GET 另行断言零编译（SC2-15）（统一架构合同 §7.1） |
| SC-07 访问关系图索引查询与金样本 100% 等价、P95 ≤ 300 ms | 保留 | — |
| SC-08 `AgentDetail.tsx` 约束序列化线性与全量回归 | 保留 | — |
| 「交互合同」「元素清单」「交互评审」「Terminology Compliance」 | 合并 | Terminology Compliance 已合并；v1 交互合同、元素清单与交互评审的条目已在 F-08（2026-12-09）与 v2 条目合并入同名节，同一路由同一元素合为一行，配对 Plan「浏览器验证」已同步 |

## 10. 与既有合同的关系

- **跨 REQ 唯一所有者：** 以[统一架构合同](../roadmap/lucy-20261209-governance-plane-unified-architecture.md) §7 为准；跨 Spec 承接项见该合同 §7.2（F-01–F-09）。
- **v1 关系条目：** v1.0「与既有合同的关系」与「当前版本复核」原文保留在附录 V1，与本节并列。
- **REQ-0171：** 统一准入（轻读、重型读、写的分类与上限）与监督器策略归其所有；本条只声明自身端点属于哪一类。`PolicyDependencies` 只增加可选字段。
- **REQ-0143：** 守卫持久化与守卫 v2 归其所有（D-0143）；本条不交付编码器。
- **REQ-0173：** `CatalogIndex`、编译后 manifest、整份物化 memo、审计表 SQL 归其所有；本条是消费方。联合跑次可以复用证据，但各自独立判定。
- **REQ-030-096：** 三页的错误码表与前端重试纪律归其所有（前端重试由 GOV3-09a 验，重型读 408 由 GOV3-09b 验）。
- **REQ-0145、REQ-030-087、REQ-030-079：** 旧 Spec 的预算条款、夹具、测量口径与验收继续有效，不删数值；SC2-13 作为附加门槛，两者同时满足、取更严者（统一架构合同 §7.1、§7.2 F-03）。REQ-0145 无数值预算。
- **REQ-0194：** SC-01（`templates/batch` 暖态 P95 ≤ 150 ms）与 SC-05（带 `previewProof` 保存 ≤ 500 ms）的原预算与 lean 档口径保留；SC2-01、02 作为附加门槛，取更严者。端点、夹具与计时起点不同的条目不改为引用（统一架构合同 §7.1、§7.2 F-04）。
- **REQ-0186：** target-10k 夹具直接纳入 SC2-03。
- **REQ-0213 的 SC-09／SC-10 提案：** "预览摘要化"由 §5.7 取代；"快确认次序"按 §V1 原文保留，归快确认 Plan。

## 11. 风险

下表与回滚条目原载 REQ-0172 架构审阅报告 §7、§8（2026-12-09 过程稿），转正时逐字内联。RK-04、RK-05 的 `CatalogIndex` 与派生缓存已按统一架构合同 §7 移交 REQ-0173，RK-08 归 REQ-0143，RK-09 归 REQ-0171；本条只保留消费侧判定。表中 `Plan M*` 指配对 Plan 的里程碑。

| 编号 | 风险 | 触发 | 缓解 | 判定方式 |
|---|---|---|---|---|
| RK-01 | IR 合并语义偏差，导致放宽或收窄权限 | 多角色、同来源不同工具不同授予 | 以现有 `classicMergedCapabilitySourceRefs`（`acl.ts:1336-1356`）和 `dedupeCapabilities` 为测试预言机做影子等价；10 万次随机 (tool, table) 探针 | WRC2-07、WRC2-11b |
| RK-02 | v2 哈希覆盖不全，内容地址撞车 | 新增字段时漏写帧 | 字段变异覆盖测试，并加 `EffectivePermissions` 键集快照测试；新增键不登记帧即失败 | WRC2-08 |
| RK-03 | 渲染 memo 扩大 TOCTOU 窗口 | 跨读点共享解析结果 | 只按内容摘要或 WAL 修订号做键；提交窗读点（`agents.ts:2992`）保持新读 | Plan M1 单测 |
| RK-04 | `CatalogIndex` 在竞态窗口内返回陈旧结果 | 同一时钟刻改写、inode 复用 | ctime 比对、2 s 竞态窗口、sha256 证明；安全模式抛错 | WRC2-09 |
| RK-05 | 派生 JSON 缓存被篡改或截断 | 宿主手工修改 | 内嵌源 sha256，校验不符即当作未命中 | WRC2-09 F7 |
| RK-06 | 摘要化导致治理方看不到逐表明细 | 默认摘要 | 分页明细，以能力组为主体，`?detail=full` 留一个列车 | WRC2-10，浏览器计时 |
| RK-07 | 审计会话簇断开一次 | 哈希切换 | 发布说明披露，并加 `hash_version` 列 | 迁移说明 |
| RK-08 | 守卫 v2 与 REQ-0143 旧守卫退场时序冲突 | 171-F 硬序 | M5 依赖 REQ-0143 裁定；本条只交付等价编码器 | 委托人裁定 |
| RK-09 | 监督器策略改动掩盖真实增长 | 防抖与宽限 | 只作 REQ-0171 修订提案；宽限只覆盖启动阶段，且有上限 | REQ-0171 评审 |
| RK-10 | 惰性 `capabilities` getter 被隐藏调用方触发，悄悄回到全量物化 | 遗漏的消费者 | getter 计数指标；UAT 断言宽角色主路径计数为 0 | WRC2-05 |

### 回滚与灰度边界

- **不需要数据迁移的回滚点：** M1、M2、M3、M4 只改变进程内表示和 HTTP 形状。持久面只有 `hash_version` 列（增量）和审计哈希值。回滚方式是镜像回退；回退后哈希会再断开一次，属于已知且可接受的影响。
- **不做运行时双路径开关。** 安全关键代码里的双路径会让分叉常驻。旧构建器只保留为测试预言机，下一列车删除。
- **灰度：**
  1. demo 中开启影子比对：同一请求同时计算 v1 投影与 IR 的 `capabilityDigest`，不一致时打点并以 v1 为准。这仅限 UAT，不进生产路径。
  2. 连续混压 30 分钟零不一致后，才关闭影子比对。
- **M4 前后端分期：** 摘要先以附加字段出现，前端切换后才把默认改为摘要；每一期都能独立回退。
- **M5／M6 不在本条单独上线：** 跟随 REQ-0143／REQ-0171 的裁定。

## 12. 待委托人裁定

无。D6 已裁定原地升级为 v2.0；`capabilities[]` 惰性投影与 `?detail=full` 各保留一个列车，作为本合同条款（§5.1、§5.7）；D-0143／D-0171 按 D3 归各自所有者。

## 附录 V1：v1.0 保留正文

本附录逐字收入 v1.0（`60d2b7ae`）中按 §V1 判为「保留」的正文，只把标题降一级；标「取代」的条款以注记代替。保留条款的验收指针、门槛与正反控不变，与 §9 的 SC2 并列有效。文中行号、`L` 行号与提交号沿用 v1.0 的快照口径。

### 背景与问题定性

在宽角色治理场景下（例如 `uat_role_wide_3k` 中 200 张表共享同一条行策略谓词），旧版 WebUI 编辑保存曾触发 `400 INVALID_ROLE / final_rows_limit_exceeded`。上游数据结构把按表共享的策略组展开为「表数 × 谓词数」：

1. **上游序列化膨胀**：`webui/src/lib/rolePermissionDraft.ts` 的 `groupTableGrants` 已将 `(connection, schema, template, predicates)` 完全相同的表归入同一组 `names[]`，却在构造 `predicates` 时执行 `group.names.flatMap((name) => (group.predicates ?? []).map(...))`，人为附着虚构的 `sourceName` 将 `P` 条共享谓词复制为 `N × P` 条。
2. **下游止血未治本**：`lucy-v0.40` 提交 `5cee0617` 仅在 `webui/src/pages/admin/RoleDetail.tsx`（`serializeDraft`）剥离 `sourceName` 并增加出口去重函数 `dedupeInlineRowPolicyPredicates`。上游 `groupTableGrants`、`buildTableAllow` 与 `RowPolicyReferenceDraft` 仍产出 `N × P` 重复谓词，任何其他调用方、测试夹具或未来向导复用该函数都会直接继承缺陷。
3. **编译侧二次扫描**：旧载荷中 200 表 × 200 重复谓词可产生 40,000 次绑定并触发单表分支上限。现有出口去重后，后端对 200 表只需 200 次合法绑定，但 `scopedGrantForSource` 仍逐表扫描整个绑定数组，共访问 40,000 次。命名选择器也会对每个候选来源重新规范化整组表名。
4. **同类乘法放大普遍存在**：对 `lucy-v0.40` 全仓治理链路排查后，确认除本缺陷外，预览确认、模板批量查询、能力物化与多张治理读面仍存在 `O(T × A)`、`O(B × T_all × R)`、`O(U × T_all)`、`O(T × R × C)` 等乘法级放大隐患，在 `target-3m` 规模下会直接拉爆接口延迟并挤占发布锁窗口。

### 与既有合同的关系

- **与 REQ-0173**：权限序列化、编译、预览与授权视图归本条。MCP 问数护栏、目录描述、语义依赖与启用表大列表见[跨模块性能合同](lucy-20261202-runtime-work-deduplication-spec.md)。联合跑次可复用证据，各套件独立判定。
- **与 REQ-0157（0.35 事故登记）**：REQ-0157 在 `lucy-v0.35` 上仅作 S1 登记且明确「本分支暂不开发」。本条在 `lucy-v0.40` 全面承接并扩展 REQ-0157，将修复范围从单一保存往返升级为上游契约根治 + 全链路笛卡尔积消除。
- **与 REQ-0171（单机控制面与数据面解耦）**：REQ-0171 的 `T01B` 已落地出口去重止血，`T02` 负责数据面按角色索引替换 `byUserId` 预物化。本条与 REQ-0171 互补：根除 `rolePermissionDraft` 上游膨胀，并消除控制面预览、模板批量、行权限视图、授权摘要与访问关系图中的乘法级放大，且严禁改动任何既定权限裁决语义（Spec 98/99/100、多角色 `OR`、Agent 行限制 `AND`）。
- **共同验收**：最终 0.40 候选须在同一隔离 Docker 镜像中分别留存本条宽角色与治理读面的证据，以及 REQ-0171 的真实前台浏览器、纯 MCP 同窗正确性、故障隔离和容量证据。两条验收保留各自的判定和用例编号。即使权限治理延迟下降，企业级并发或高压吞吐仍须经 REQ-0171／REQ-0139 的独立跑次判定。

#### 当前版本复核

- 用 `buildTableAllow` 直接构造同组 50 表 × 1 谓词、200 表 × 1 谓词和 200 表 × 5 谓词。三组各产出一个选择器，分别携带 50、200 和 1,000 条谓词。修复目标分别为 1、1 和 5 条。该计数在 `RoleDetail` 出口去重之前取得。
- 角色预览按受影响表查找可达 Agent，并在每张表内重新调用权限求值。确认保存重新执行预览；模板批量每个请求表仍通过 `readRowPolicyTemplateViewModel` 调用整个 `listRowPolicyTables`。行权限表清单存在先遍历 Agent、再扫描全量权限表的循环。
- 优先验收 `CR-01`、`CR-02` 和 `CR-04`，随后重用同代角色索引改造 `CR-03`、`CR-05` 和 `CR-06`。预览与模板结果各自可能有真实的「表 × 受影响 Agent」或「表 × 适用模板」输出；统计应分开记录实际输出规模与内部重复编译、读盘和扫描次数。

### 全链路笛卡尔积与乘法级放大风险排查矩阵

> 初排基线为 `5cee0617`，以 `8e04624b` 的函数名复核。矩阵中的其余旧行号属于初排快照。

| 风险 ID | 严重度 | 源码位置 | 放大形态 / 复杂度 | 规模触发表现（`target-3m`） | 0.40 治理目标 |
|---|---|---|---|---|---|
| `CR-01` | **P0** | `webui/src/lib/rolePermissionDraft.ts`（`groupTableGrants` L351–371、`buildTableAllow`）<br>`webui/src/pages/admin/RoleDetail.tsx`（`serializeDraft` L379–385）<br>`webui/server/proxy/row-policy.ts`（`compileScopedRowGrant`）<br>`webui/server/proxy/agent-constraints.ts`（`enforceFinalRowsLimits` L197–226） | `N_tables × P_predicates` 序列化膨胀 → 编译态 `N² × P` | 旧载荷可触发分支谓词上限；当前 200 张表共享 1 条谓词时，即使出口去重，200 次合法绑定仍触发 40,000 次筛选访问 | 根除上游谓词复制，命名选择器只规范化一次，绑定结果按规范来源一次分桶；保留上限、归因和授权语义（SC-01、SC-02） |
| `CR-02` | **P0** | `webui/server/proxy/row-policy-preview.ts`（`buildRowPolicyPreviewSession` L358–383、`previewSessionTables` L497–618、`verifyRowPolicyPreviewConfirmation`） | `O(T_impact × A_reachable × R)` 无 memo 编译 + 双重目录 I/O（预览与保存发布锁内各跑一遍） | 200 受影响表 × 10 可达 Agent = 2,000 次完整 Agent 权限编译，且 `previewSessionTables` 对每表重复调未缓存的 `resolveServerCatalogCapability` 与 `loadSourceFieldCatalogWithProvenance`；确认保存时在**共享发布锁内**再跑一遍同构双层循环 | 预览会话与确认校验共享单次目录缓存与 `roleCompileMemo`；按 `(agent, roleSet)` 预编译一次复用全表；发布锁内禁重复全量目录 I/O（SC-03、SC-04） |
| `CR-03` | **P0/P1** | `webui/server/proxy/acl.ts`（`buildCapabilities`、`resolveEffectivePermissions`、`commitEffectivePolicyUnlocked`，@8e04624b 按函数名定位） | `O(A × R × Tools × Sources)` 能力元组笛卡尔预物化 | 数据面由 REQ-0171 `RolePolicyIndex` 收敛，但控制面读接口（`row-policy-views.ts` L488/779、`authorization-summary.ts` L595–612、`access-map.ts`）仍把能力摊平为 `Tools × Sources` 数组并做线性查找 | 控制面读模型改用按 `canonicalSourceKey` 建索引的 `Map` 视图，消除 `(role, tool, source)` 摊平与重复存储（SC-05、SC-06） |
| `CR-04` | **P1** | `webui/server/admin/routes/row-policy.ts`（`POST /api/admin/row-policy/templates/batch` L647–656、`GET /api/admin/row-policy/templates` L900–920、`readRowPolicyTemplateViewModel`） | `O(B × T_all × R)`（批量每表重跑一次 `listRowPolicyTables`）+ `O(T_tpl × Refs × Tables)` 串行无缓存 | 批量上限 `ROW_POLICY_TEMPLATES_BATCH_MAX = 600`；一次请求 200 表会调用 200 次 `listRowPolicyTables` → 200 次读 `access.yaml` 并全量编译所有角色；全量模板查询跨模板重复读同表目录 | 批量接口先构建一次 `RowPolicyViewBase` 与字段目录缓存再投影所有请求表；全量模板查询共享表级目录缓存（SC-05） |
| `CR-05` | **P1** | `webui/server/admin/row-policy-views.ts`（`listRowPolicyTables` L670–684）<br>`webui/server/admin/authorization-summary.ts`（`deriveAuthorizationSummary` L595–601、`buildAuthorizationSummary` L945–977、`templateRefsBySourceKeyOf` L1119–1136） | `O(U × T_all)` 全表×全用户双层遍历 + `O(T × R × C)` / `O(R × S × C)` 嵌套 `.find()` + Role 双编译 | 500 Agent × 3,000 表 = 150 万次内层循环；`entry.grants` 按 `(role, tool, source)` 重复推入同一 `(role, source)`；授权摘要对同一 Role 先调 `previewSubjectPermissionsForCandidate` 又调 `compileRoleForAdmin` | 反向按角色受影响表集聚合用户数；`entry.grants` 按 `(role, source)` 去重；`capabilities` 预建 `Map` 将 `.find()` 降为 `O(1)`；消除 Role 双编译（SC-06） |
| `CR-06` | **P2** | `webui/server/admin/access-map.ts`（`countOrphanGrants` L1281–1300、`foldAccessMapGraph` L698） | `O(N_declared × N_sourceMap)` 线性 `.filter()` + `O(E × V)` 边循环内 `.find()` | 大目录 3,000 表 × 200 角色多选择器时孤儿统计与图折叠产生百万级线性扫描 | `sourceMapEntries` 预建多键索引 `Map`；`graph.nodes` 预建 `id -> node` `Map`（SC-07） |
| `CTRL-01` | **干净对照** | `webui/src/pages/admin/AgentDetail.tsx`（`serializeConstraints` L142–166） | 线性 `O(N + P)` | 每条约束独立保留 `names[]` 与 `predicates[]`，未按表数复制谓词，确认无同类缺陷 | 纳入回归守卫，防止未来重构退化（SC-08） |

### 第一性原理

| 新约束 | 合法用户的逃生 |
|---|---|
| 共享表组（`names[]`）内的谓词按「组级集合」单写存储，禁止按表数复制并附着伪 `sourceName` | 单表特例覆写通过独立表组（单表 `names: [t]`）表达，UI 与 YAML 往返完全可逆，不丢失任何单表差异化规则 |
| 后端对外部手工编辑或旧客户端提交的重复谓词保留显式可观测诊断，同时拒绝真正超限（去重后 `> 32`）的非法配置 | 真正超过安全上限 `MAX_PREDICATES_PER_DNF_ARM = 32` 的规则仍按 fail-closed 拦截并给出精确去重后计数与原因，不放宽安全边界 |
| 预览、确认校验与模板批量接口必须按请求构建一次共享上下文与 `roleCompileMemo`，禁止在表循环内重复全库编译或无缓存读盘 | 缓存严格绑定单次请求／会话快照代次，不跨写操作复用陈旧结果，保证权限与目录变更实时可见 |

### 功能合同与目标设计

#### 1. 上游单写序列化契约（根治 `CR-01`）

- **数据结构修正**：在 `webui/src/lib/rolePermissionDraft.ts` 中，`groupTableGrants` 归并同 `(connection, schema, template, predicates)` 的表组后，**组内 `predicates` 必须保持组级唯一列表（长度 `= P`，而非 `N × P`）**，不再使用 `group.names.flatMap(...)` 复制谓词，也不再为共享谓词注入伪造的 `sourceName`。
- **单表覆写隔离**：若某张表存在与其他表不同的谓词或模板，其在 `groupTableGrants` 中天然落入独立分组，序列化为独立的 `tables.allow` 条目，确保语义与现行权限代数 100% 等价。
- **下游出口简化**：`RoleDetail.tsx`（`serializeDraft`）中提交 `5cee0617` 引入的 `dedupeInlineRowPolicyPredicates` 降级为防御性断言／兜底（不得掩盖上游膨胀）；新增单测直接断言 `buildTableAllow` 与 `groupTableGrants` 的原始输出即满足 `predicates.length === uniquePredicateCount`。
- **规范化顺序**：先用 `parseRowPolicyShape` 验证全部输入。角色写入口的 `normalizeRoleForSave`／`resolveRoleForWrite` 使用同一精确去重规则，在单个选择器的 AND 谓词列表中把同形重复项折叠为首次出现的项。编译器 `compileScopedRowGrant` 对直接读取的旧配置、模板展开后的输入再做同规则的防御性去重，先折叠确定相同的输入，再绑定字段；绑定结果按规范来源分桶，同一来源和同一 AND 分支内精确等价的绑定可再折叠。最后才交给 `enforceFinalRowsLimits`。保持角色 OR、个人约束 AND、每分支 32 条及其余 DNF 上限。
- **精确等价键**：使用输入字段标识或绑定后的规范字段、运算符、原始标量类型和值。字符串内容保留大小写和空白，数字、字符串、布尔分别编码；`in` 对经既有解析认可的值使用原始有序列表。保守地保留 `eq` 与单值 `in`、值顺序不同的 `in`、作用范围不同的绑定。不用可能归一化值的 `rowGrantDigest` 判断精确相等。
- **落盘与诊断**：成功的角色 create／PATCH／copy（含向导转发 create）按去重后的目标内联谓词落盘，预览候选、CAS 后候选及运行时使用同一规范化结果。保留模板引用，不对旧 YAML 或模板做读时写回、批量迁移或跨选择器折叠。删除路径只删除目标角色。预览及写入成功响应增加可选 `data.rowPolicyDiagnostics`，字段为 `duplicatePredicatesRemoved`、`inputPredicateCount` 和 `normalizedPredicateCount`，三个计数均以本次目标内联序列化为口径，不包含行规则值或凭据。后台编译计数另记。真实超限保留现行错误码并在 `error.detail` 附最终分支计数和上限。
- **后端绑定与筛选**：命名选择器的名称及别名规范化一次，再按既有规则与已启用表求交集。合法绑定按连接、Schema 和逻辑来源一次分桶，保留同名表、别名、无匹配、冲突及错误归因。

#### 2. 行策略预览与发布锁校验线性化（根治 `CR-02`）

- **会话级目录与能力缓存**：`buildRowPolicyPreviewSession` 与 `previewSessionTables` 共享同一 `Map<CanonicalSourceKey, SourceCatalogEntry>` 与 `Map<string, ServerCatalogCapability>`，单次预览中每张受影响表最多读取一次字段目录与连接能力（消除当前每表双读且第二遍无缓存的问题）。
- **按主体角色集去重编译**：对完整影响范围覆盖的 Agent，每个身份最多求值一次，并共享本次预览的角色编译结果。角色集可共享角色授权部分；Agent 的个人约束逐身份应用，最终权限结果只以完整身份及有效输入键缓存。在表循环中按规范来源键投影到实际可达 Agent。调用次数以不同 Agent 和角色计数，输出量以实际影响关系计数。
- **锁内工作复用**：PATCH 在重新授权、恢复门禁及读取锁内权威基线后创建一个 `windowCatalog` 和一个 `roleCompileMemo`，贯穿 `resolveRoleForWrite`、`verifyRowPolicyPreviewConfirmation`、`buildRoleGateInput` 及 RACS 的 `readRolesAgentCompileInputsDigest`。同一窗口按项目、规范化角色定义、候选或基线配置、目录／能力／启用表／模板与工具分类输入标识缓存，完全相同的编译身份实际编译一次；不同候选输入分别编译。窗口结束即释放，锁外预览 memo 不带入。三个检查的顺序、独立判定及拒绝原因保持一致。快路径 P95 从锁内基线复核开始，覆盖规范化、预览确认、治理 gate 与 RACS 验证，结束于首个持久写入或撤权意图之前。

##### 凭据线格式和生命周期（B-1）

现行 `rowPolicyConfirmation` 对象保留 `vocabularyVersion: "v0.25-row-policy-confirmation-1"`、五个摘要和两份影响集合。在成功完整预览的 `data.confirmation` 及后续写请求的 `rowPolicyConfirmation` 同一个对象中可选加 `previewProof`。它是 32 字节安全随机数的无填充 Base64URL 字符串（43 个字符），服务端只以其摘要索引内存条目。现行对象、客户端与 RACS 顶层 `previewToken` 均继续适用。

| 写入口 | 凭据绑定的 `operation` | 对象身份 |
|---|---|---|
| `POST /api/admin/roles` | `role.create` | 新角色 ID、目标必须不存在。行策略向导预览签发同一操作并原样转发至该入口 |
| `PATCH /api/admin/roles/:roleId` | `role.patch` | 路由角色 ID 与当前对象版本 |
| `DELETE /api/admin/roles/:roleId` | `role.delete` | 路由角色 ID 与当前对象版本、候选动作为移除 |
| `POST /api/admin/roles/:roleId/copy` | `role.copy` | 源角色 ID 与版本、目标 `newRoleId` 与目标必须不存在 |

标准行策略预览请求增加可选 `operation`，复制另带 `copySourceRoleId`。服务端核对操作与候选、对象存在性、操作者账号与身份、项目、源／目标版本和成功覆盖范围。旧预览调用缺少操作时仍返回旧确认对象。只有完整预览成功才签发，且签发记录绑定五个摘要与规范化影响集合。

- **存活规则**：自签发起固定 5 分钟，不续期；控制面进程最多 512 项，先删除过期项，再按最早签发顺序淘汰，重启全失效。日志、审计、YAML 及 WAL 业务数据不保存原始凭据。锁内只把未过期有效条目接纳给一个操作。可重试且证明未提交时，原操作者可在有效期内以同一操作 ID 和请求重试；不同操作不得挪用。提交或结果不确定时结束该凭据的使用，RACS 按既有回执处理不确定结果。无操作 ID 的旧写入口使用单次消费，重试需重新预览。
- **重放顺序**：鉴权后先按现有 RACS 身份、对象与请求摘要处理已有回执，完全匹配的已记录操作返回既有结果，即使原凭据已过期或实例重启。凭据字节不参与 RACS 业务请求摘要；稳定业务键、版本和摘要校验继续生效。没有已记录回执的新写在锁内验证凭据／严格复算后才进入原有持久认领和撤权流程。凭据本身不替代 CAS，也不授予写权限。
- **三个结果**：完整的旧确认对象只要缺少 `previewProof` 字段，就走严格复算。字段存在但格式错误、显式空值、过期、淘汰、篡改或绑定不一致，或者权威版本已证明漂移，返回 `409 ROW_POLICY_PREVIEW_REQUIRED`，零写入、零撤权意图并保留草稿。有效凭据的版本证据不全时走严格复算；证据齐全且相等时快确认。整个旧确认对象缺失或格式不合规沿用现有 409。严格复算保留可合法成功的入口。

##### 快路径权威代次（B-2）

本轮增加在写入围栏内读取的权威复合快照。语义输入使用 `PublishBaseline.generation` 加所属项目／内容根身份和已验证发布清单摘要，清单覆盖全部参与的 Manifest／Overlay 实际内容（含不存在标记）。连接能力使用控制面新登记的按连接能力快照版本与摘要，覆盖连接配置版本、驱动能力、状态和原因。能力诊断、连接配置变化及失败恢复必须先使旧证明失效。快路径仅适用于可证明由发布或连接写入围栏独占管理的不可变版本；控制面与策略编译器应消费同一已验证快照。现行可被宿主直接编辑的内容树、读侧缓存、TTL、mtime、异步 watcher 和 `sourceMapVersion` 均不能单独证明权威内容一致。

兼容载体绑定锁内 `access.yaml` 的 CAS／完整内容版本、角色和 Agent 约束、模板摘要、启用表和工具分类。WAL 载体绑定已确认的 `policyRev`、`rowPolicyTemplateRev`、`catalogRev`／已验证发布代次、启用表摘要和实际角色／Agent 约束；单独验证外部目录输入。两个载体均要求语义发布、连接能力与权限提交在共同围栏内完成读代次及写前校验。任何依赖无法证明，包括允许直接改盘、能力仍由即时探测决定、快照过期或受损，直接走严格复算；有明确漂移即拒绝并要求重新预览。快路径只取权威小记录，零逐表读目录。没有可证明的快路径夹具时，记录该分项 BLOCKED，严格复算的合法功能照常验收。

#### 3. 模板批量端点与全量模板视图去重编译（根治 `CR-04`）

- `POST /api/admin/row-policy/templates/batch` 在单次请求内只构建一次 `RowPolicyViewBase`，每个规范来源最多读取一次字段目录，之后按真实表与模板关系判断适用性。分别记录读模型构建、模板判断和序列化字节。无模板、单表等价、逐键失败和 `onlyWithTemplates` 保持一致。
- `GET /api/admin/row-policy/templates` 在无 `table` 参数遍历全部模板引用时，跨模板复用同一请求级 `sourceCatalogCache`，避免同一张被多模板引用的表被重复加载字段目录。

#### 4. 控制面能力视图与治理读面索引化（根治 `CR-03`、`CR-05`、`CR-06`）

- **行权限表清单（`row-policy-views.ts`）**：
  - 按角色建立成员集合，同一授权角色组合复用并集基数。500 Agent 共用宽角色时，成员集合与组合并集各构建一次。指定 Agent 筛选按需查成员关系。
  - `entry.grants` 仅折叠同角色、同规范来源、同有效授权的记录，真实差异沿用现行合并与展示规则。
- **授权摘要（`authorization-summary.ts`）**：
  - 为每个角色贡献预建 `capabilitiesBySourceKey: Map<CanonicalSourceKey, Capability[]>`，将 `deriveAuthorizationSummary` 与 `templateRefsBySourceKeyOf` 中的线性 `.find()` 降为 `O(1)`；
  - `buildAuthorizationSummary` 复用同一 `roleCompileMemo`，消除对同一 Role 先调 `previewSubjectPermissionsForCandidate` 再调 `compileRoleForAdmin` 的双编译。
- **访问关系图（`access-map.ts`）**：
  - `countOrphanGrants` 预建 `sourceMapIndex`（按 `sourceName` 与 `connection::schema::table` 建 `Set/Map`），消除每个声明表名对 `sourceMapEntries` 的线性 `.filter()`；
  - `foldAccessMapGraph` 预建 `nodeById: Map<string, GraphNode>`，消除边循环内 `graph.nodes.find(...)`。

### 高压加固补充合同（预览摘要化与快确认次序，REQ-0213 提案）

本节为修订提案，待委托人确权后生效。验收映射 [REQ-0213 Spec](lucy-20261207-high-pressure-hardening-spec.md) 的 `SC-09`、`SC-10` 与套件用例 `HPH-09`、`HPH-10`。

#### 预览摘要化与切片让出（`SC-09`，B3）

> 已被 v2 §5.7 与 SC2-18 取代（§V1）；合同与验收数字逐字承接于 SC2-18，原文见 v1.0（`60d2b7ae`）第 156–161 行。

#### 快确认次序（`SC-10`，B4 数据门控）

- **合同变更**：快确认（B-2）的实施次序放到 D171-07 之后。开工判据：B2 后 HWS-02 并发写仍排队超时，且已有可证明的发布基线夹具（候选当前 `readPublishAuthority` 返回 `unavailable / baseline_missing`）。不满足判据则登记「不开工，附数据」，不改本 Spec 其余合同。
- **实施方案**：见 [快确认 Plan](../plans/lucy-20261207-row-policy-fast-confirm-authority-plan.md)。

### 核心流程（伪代码）

```text
serializeGroups(entries):
  return groupByScopeAndTypedPredicates(entries).map(group =>
    selector(group.names, group.template, exactInlinePredicates(group.predicates)))

compileScopedRowGrant(raw, selector, windowCatalog):
  predicates = stableExactDistinct(parseRowPolicyShape(raw), fieldAndTypedOperatorKey)
  matched = intersectEnabledTables(normalizeSelectorOnce(selector), windowCatalog)
  grantsBySource = Map()
  for source in matched:
    bound = bindFields(predicates, windowCatalog.getFields(source.canonicalKey))
    grantsBySource[source.canonicalKey] = stableExactDistinct(bound, boundTypedKey)
  return grantsBySource

preview(candidate, affected, context):
  # 扩展后的 options 接受 windowCatalog 和 roleCompileMemo
  for agent in affected.agents:
    roleGrant = compileRoleSetOnce(candidate, agent.roleSet, context.roleCompileMemo)
    effectiveByAgent[agent.id] = applyOwnConstraints(roleGrant, agent.enabled, agent.constraints)
  # 在每个主体独立应用约束之后才验证最终分支与总量
  for agentPermissions in effectiveByAgent:
    enforceFinalRowsLimits(agentPermissions)
  return projectActualAffectedRelations(affected, effectiveByAgent, context.windowCatalog)

patchWithRowPolicy(request):
  authorizeWriteRoute(request)
  replay = inspectExactRacsReceipt(request)
  if replay.exists: return replay.preservingRequestAndActorChecks()
  with existingPublishFence:
    recheckWriteAuthorizationAndRecovery()
    baseline = readCurrentAuthority()
    context = makeWindowCatalogAndRoleCompileMemo(baseline)
    candidate = resolveRoleForWrite(request, baseline, context)
    proof = classifyConfirmation(request.rowPolicyConfirmation, candidate, baseline, context)
    if proof.invalidOrKnownMismatch: return 409 ROW_POLICY_PREVIEW_REQUIRED
    if proof.legacyWithoutFieldOrMissingAuthorityEvidence:
      if strictPreviewAndCompare(candidate, request, context).failed: return 409 ROW_POLICY_PREVIEW_REQUIRED
    else:
      confirmExactCurrentProof(proof, context)  # 快路径零逐表目录 I/O
    gate = buildRoleGateInput(candidate, baseline, context)
    verifyGateAndRacsBinding(gate, candidate, context)
    return existingClaimIntentAndCASWrite(candidate.canonicalInlinePredicates)

handleTemplateBatch(project, requestedTables):
  base = readRowPolicyViewBase(project)
  fields = cacheByCanonicalSource()
  return projectActualTableTemplatePairs(base, requestedTables, fields)
```

### 验收标准

每个正式延迟门槛使用至少 40 个有效样本计算最近秩 P95，预先冻结镜像摘要、角色与 Agent、模板数、缓存初态及背景负载。所有超时与错误计入原始结果并单独判定。冷暖态、浏览器与 API 以及快确认与严格复算分列。

| 编号 | 验收标准（硬通过／失败门槛） | 验证方式 |
|---|---|---|
| SC-01 | 200 表共享 1 或 5 条谓词时，原始序列化产生 1 或 5 条。精确去重后做 200 或 1,000 次字段绑定，分桶仅遍历每次绑定一次，命名选择器归一化一次。单表覆写、别名和跨 Schema 往返等价 | 单元与往返等价测试 |
| SC-02 | 前台 Chrome 在 `target-3m` 预览、确认保存及二次往返成功。验证 32 条合法、33 条互异拒绝、旧输入精确重复成功后规范落盘、模板与内联结合后真实超限仍拒绝，`eq`／单值 `in`、不同值类型和字符串保持独立。诊断计数正确，拒绝保留草稿并且零写入 | 真实浏览器＋API 正反对照 |
| SC-03 | 200 表 × 20 可达 Agent，每个 Agent 求值至多一次、每个唯一角色实际编译一次、每个规范来源目录读取至多一次、每连接能力读取至多一次。暖态预览 P95 ≤ 1.5 秒，冷态单列 | 服务端调用计数＋规模压测 |
| SC-04 | 计时覆盖锁内基线复核、角色校验、确认、治理 gate 与 RACS 验证。快路径 P95 ≤ 100 ms、零全量预览、零逐表目录 I/O，同一编译身份实际编译一次。四个入口及向导验证绑定与留存；无凭据字段的旧对象或无法证明代次走严格复算。已知漂移、失效或篡改返回 `409 ROW_POLICY_PREVIEW_REQUIRED`、零写入／撤权意图。已记录的 RACS 请求按原合同重放 | 计时、调用计数、过期、淘汰、重启、旧重放、外部改盘与能力漂移对照 |
| SC-05 | 200 表批量只构建一次 `RowPolicyViewBase`，批量及全量模板每个规范表目录读取至多一次。冻结模板数和共享率，记录适用性判断、响应字节和逐键失败等价。暖态 P95 ≤ 500 ms，冷态单列 | 服务端计数断言＋规模压测 |
| SC-06 | 500 Agent 共用宽角色时同一成员集合与角色组合并集各构建一次，授权摘要每个唯一角色实际编译一次。金样本允许折叠完全相同的授予，保留有效授权、排序、计数、失败状态与个人约束 | 等价性快照回归＋调用次数断言 |
| SC-07 | `access-map.ts` 的 `countOrphanGrants` 与 `foldAccessMapGraph` 在 3,000 表 × 200 角色夹具下使用索引查询，输出与优化前金样本 100% 等价且计算耗时 `P95 ≤ 300ms` | 规模基准单测 + 等价对照 |
| SC-08 | `AgentDetail.tsx`（`CTRL-01`）约束序列化继续保持线性无复制；全量既有行权限、ACL 与授权摘要自动化回归 100% 通过，无权限裁决语义变更 | 回归套件 + 静态／单测防退化守卫 |

## 交互合同

- 路由：/admin/roles/:roleId、/admin/row-policies、/admin/agents/:userId、/admin/agents、/admin/roles、/admin/tokens
- 基准页：/admin/agents
- 一件事：治理方在宽角色（≥200 张共享行策略表）与目标规模下编辑、预览并保存角色与 Agent 权限配置，不被虚假谓词膨胀阻断；Agent、角色、令牌三页秒级打开，按能力组看数据能力摘要并按需分页查看逐表明细；模板与行权限视图保持快速响应，保存不断连
- 状态：首访：正常加载角色草稿与行策略分组，宽角色先展示能力组摘要与计数、逐表明细默认折叠，尚无数据时展示正在加载；空：不适用：本条不改变无行策略、无模板或无授权来源时的既有空态；加载：预览、保存、批量模板查询与明细翻页期间展示既有加载态并防重复提交，读模型未发布时列表显示正在加载与占位行；错误：真正超过 32 条互异谓词、预览代次过期（`409 ROW_POLICY_PREVIEW_REQUIRED`）、预览已过期或所涉目录来源冻结时在面板内明确提示原因并保留草稿供重试或重新预览；0 条：不适用：列表与表清单的零条含义不变，Agent 详情逐表明细的筛选无匹配单列为元素「明细零条」；成功：预览与保存均返回 200 并回显无重复的组级谓词，摘要计数与分页明细全集一致；部分：不适用：本条不引入部分成功，能力组超 200 组时的截断展示（总数可见、明细可分页取全）单列为元素「截断」
- 主动作：不新增 primary。不做新的页头按钮。沿用既有保存权限配置、预览影响与确认保存动作
- 决定信息：预览面板展示真实去重后的谓词条数与受影响表／Agent 数量；来源总数、受限来源数、策略组数、能力数与按能力组的工具和行权限摘要；截断、过期、冻结与代次漂移的原因可见
- 术语：角色、Agent、行权限、数据能力、正在加载…、保存权限配置、确认保存均已登记；能力组、预览已过期 本条新增
- 台账：无新台账
- 状态维度：表单脏态、预览校验态、摘要加载态、明细分页态、预览过期态、读取降级态与保存提交态分开呈现。同一状态维度不得互相否定

## 元素清单

- E1｜/admin/roles/:roleId｜首访｜行权限配置区｜正确折叠展示 200+ 表共享行策略分组，不重复展开谓词；可访问的表与行策略区先显示能力组摘要与受影响表数
- E2｜/admin/roles/:roleId｜加载｜保存与预览区｜触发预览与确认保存时进入加载态并防重复点击
- E3｜/admin/roles/:roleId｜错误｜保存与预览区｜真正超 32 条互异谓词、预览代次过期或预览已过期时写明原因并保留草稿；所涉目录来源冻结时显示原因与「重试」，不签发确认
- E4｜/admin/roles/:roleId｜成功｜保存与预览区｜200+ 表宽角色预览与保存返回 200，`affectedTables` 确认流程不变，刷新后二次保存幂等
- E5｜/admin/roles/:roleId｜主动作｜页头与保存区｜不新增主按钮，沿用既有保存权限配置与确认保存
- E6｜/admin/roles/:roleId｜决定信息｜影响预览面板｜准确展示组级谓词数、受影响表数与受影响 Agent 数
- E7｜/admin/row-policies｜首访｜表清单与模板区｜规模档下快速加载去重后的角色授权与批量模板状态
- E8｜/admin/row-policies｜加载｜表清单与模板区｜批量模板查询与视图加载期间展示既有加载态且无 503 中断
- E9｜/admin/row-policies｜错误｜表清单与模板区｜接口失败时面板内写明原因并保留既有重试入口
- E10｜/admin/row-policies｜成功｜表清单与模板区｜展示按角色去重后的行权限表清单与模板可用性
- E11｜/admin/row-policies｜主动作｜页头｜不新增主按钮，沿用既有页面操作入口
- E12｜/admin/row-policies｜决定信息｜表清单与模板区｜准确反映去重后授权角色数、受影响 Agent 数与模板状态
- E13｜/admin/agents/:userId｜首访｜个人行限制区与权限预览区｜正常加载既有个人行限制分组草稿；宽角色 Agent 先显示能力组摘要与计数，逐表明细折叠
- E14｜/admin/agents/:userId｜加载｜保存区与逐表明细区｜保存期间进入既有提交加载态并防重复点击；逐表明细翻页时显示正在加载并防重复请求
- E15｜/admin/agents/:userId｜错误｜保存区与权限预览区｜接口报错时面板内写明原因并保留草稿；预览已过期时写明原因并提供重新预览
- E16｜/admin/agents/:userId｜成功｜个人行限制区｜多表共享个人行限制保存保持线性无复制（CTRL-01 回归）
- E17｜/admin/agents/:userId｜主动作｜保存区｜不新增主按钮，沿用既有 Agent 权限保存动作
- E18｜/admin/agents/:userId｜决定信息｜个人行限制区｜准确展示多表共享行限制的组级谓词条数与生效状态
- E19｜/admin/agents/:userId｜明细零条｜逐表明细区｜筛选无匹配时写明当前筛选条件并可清除
- E20｜/admin/agents/:userId｜截断｜权限预览区｜能力组超 200 组时写明已截断与总组数，并引导用分页明细查看
- E21｜/admin/agents/:userId｜角色检索｜角色选择器｜输入检索词后服务端检索，不逐页拉齐全部角色
- E22｜/admin/agents｜首访｜Agent 列表｜目标规模下第一页行在预算内可见，翻页只取当页
- E23｜/admin/agents｜加载｜Agent 列表｜尚无已发布读模型时显示正在加载…；发布未完成的行以占位行显示，其余行完整
- E24｜/admin/agents｜错误｜Agent 列表面板｜没有可展示列表、断网或鉴权失败时在面板内写明原因，并用该页既有重试
- E25｜/admin/agents｜成功｜Agent 列表｜行与计数和分页一致，写入方写后首读见新代次
- E26｜/admin/agents｜主动作｜页头｜不新增主按钮，不做新按钮
- E27｜/admin/agents｜决定信息｜Agent 列表｜能识别读取降级、占位行与可刷新状态
- E28｜/admin/roles｜首访｜角色列表｜目标规模下第一页行在预算内可见，行内显示绑定 Agent 数，不内嵌成员全集
- E29｜/admin/roles｜加载｜角色列表｜尚无已发布读模型时显示正在加载…；发布未完成的行以占位行显示，其余行完整
- E30｜/admin/roles｜错误｜角色列表面板｜没有可展示列表、断网或鉴权失败时在面板内写明原因，并用该页既有重试
- E31｜/admin/roles｜成功｜角色列表｜行与计数和分页一致，写入方写后首读见新代次
- E32｜/admin/roles｜主动作｜页头｜不新增主按钮，不做新按钮
- E33｜/admin/roles｜决定信息｜角色列表｜能识别读取降级、占位行与可刷新状态
- E34｜/admin/tokens｜首访｜令牌列表｜目标规模下第一页行与"最近使用"在预算内可见
- E35｜/admin/tokens｜加载｜令牌列表｜尚无已发布读模型时显示正在加载…；发布未完成的行以占位行显示，其余行完整
- E36｜/admin/tokens｜错误｜令牌列表面板｜没有可展示列表、断网或鉴权失败时在面板内写明原因，并用该页既有重试
- E37｜/admin/tokens｜成功｜令牌列表｜行与计数和分页一致，写入方写后首读见新代次
- E38｜/admin/tokens｜主动作｜页头｜不新增主按钮，不做新按钮
- E39｜/admin/tokens｜决定信息｜令牌列表｜能识别读取降级、占位行与可刷新状态

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## Terminology Compliance

This feature follows [webui/docs/00-product-terminology-standard.md](../../webui/docs/00-product-terminology-standard.md).

v1.0：沿用既有「角色」「Agent」「行权限」「正在加载…」「保存权限配置」「确认保存」及治理页既有术语。v2.0 新增术语如下。

New terms:
- 能力组（Capability Group）：同一工具子集 × 同一行权限策略组的数据能力元组聚合；用于预览摘要主体，属于 Data Capability Preview（术语标准 882 行）的元组展示形态，不是工具并集或表并集。
- 预览已过期（`PERMISSION_PREVIEW_STALE`）：分页游标所绑定的预览摘要已因配置或目录变化而失效，需重新预览。
- 目录索引（Catalog Index）：仅内部与运维文档使用，不进入 UI 主文案。
- 读模型 `pending`：沿用术语标准「Pending Display State」的「正在加载…」（`webui/docs/00-product-terminology-standard.md:668`），不新增文案或产品概念。

浏览器翻译防御：能力组中的工具名、表名、连接名与 Schema 名 DOM 节点按术语标准加翻译防御，SC2-10 验收。令牌页沿用导航名称「Token 凭据」。
