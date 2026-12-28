# 上游只读 API 直连与 MCP 问数实施计划

| 元数据 | 内容 |
|---|---|
| 文档类型 | 实施 Plan |
| 版本 / 日期 | v1.0 / 2026-12-27 |
| 需求与配对 | [REQ-0207](../backlog/entries/REQ-0207-domestic-dashboard-api-data-assessment.md) · [Spec](../specs/lucy-20261227-api-source-mcp-spec.md) |
| 目标版本 | v0.47.0 |
| 排期 | 2026-12-28 委托人批准移出 0.45 核心，解除本项发版阻断。0.46 专项验证与修复，0.47 [核心候选](../roadmap/README.md#req0207)。保留 UAT FAIL 与既有授权 |
| 专项测试 | [分轮计划与准入条件](../qa/uat/suites/api-source-mcp/special-test-plan.md) · [P7 夹具与真实 Agent 复验](../qa/uat/suites/api-source-mcp/runs/2026-12-28-ksxc-p7.md) · [P8 关联完整性与三轮对照](../qa/uat/suites/api-source-mcp/runs/2026-12-28-ksxc-p8.md) |
| 状态 | S4.2｜v1.0 终稿已确权，开发授权已获得，UAT 返工 |
| 独立终审 | [S2 终审](../reviews/2026-12-27-req0207-api-source-mcp-s2-review.md) · 三轮意见、处置与授权边界 |
| 授权边界 | 2026-12-27 委托人授权多 Agent 启动开发，推进至 S5。按实测判定，导航与发布范围不变 |
| 验收 | [UAT-SUITE-API-SOURCE-MCP](../qa/uat/suites/api-source-mcp/suite.md) · [逐项剧本](../qa/uat/suites/api-source-mcp/cases.md) · [测试台](../qa/uat/INDEX.md) |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [配对 Spec](../specs/lucy-20261227-api-source-mcp-spec.md) · [愿景](../governance/vision.md) §1、5、6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) |
| 设计章节 | [页面蓝图](../../webui/docs/design-system/25-new-page-blueprint.md) · [浮层](../../webui/docs/design-system/15-components-overlay.md) · [状态](../../webui/docs/design-system/16-patterns-states.md) · [配置页](../../webui/docs/design-system/20-patterns-page-layout.md) |
| 架构对齐 | MCP §6.2 · MCP §6.3 · MCP §6.5 · MCP ADR-04 · AUTH-01 · AUTH-02 · AUTH-03 · AUTH-06 · AUTH-07 · AUTH-08 · AUTH-09 · AUTH-10 · AUTH-11 · AUTH-12 · 治理面 §2 · 治理面 §4 · 治理面 §5 · AR-02 · AR-03 · AR-05 · ADJ-004 |

## 目标

用同一个已授权操作完成固定参数查数与限定语义分析。用户沿用现有 MCP 地址、客户端和凭据。管理员只维护上游操作、口径和授权，免建同步表、加工任务、定时任务与独立 MCP 服务。跨源关联或历史重建仍按已有产品路径评估。版本范围同时涵盖 A 和 B，不能以导入成功或单个示例接口可用结案。

## 版本安排与交接

- **0.45**　移出验收分母，保留失败记录。运行实现留在 [草稿 PR #271](https://github.com/Forrest219/project-lucy/pull/271)，本轮仅同步合同与规划。
- **0.46**　QA 先复核索引同步、过滤参数和关联追问，再由各模块负责人在独立分支修复已证实问题。集成负责人核对最新主干、冲突和差异，固定候选后执行下表第 7 批全量联验。原跑次只作对照。
- **0.47**　QA 提交逐项结论及剩余风险，产品负责人按专项计划决定是否纳入核心。未满足合同继续返工。版本级取证与发布另行裁定。

## 开工前置

1. 已对照[总纲](../roadmap/lucy-20261212-product-architecture-framework.md)复核主干、操作准入、兼容矩阵、权限结构和容量，完成术语登记和交互六问。独立终审与处置已落盘。开工时重新核对主干及跨合同变更。
2. 已取得单条 S3 开发授权，核对版本开线约束。按[开发治理](../governance/DEVELOPMENT.md)从最新 `origin/main` 建专用 worktree 和短分支，PR 回 `main`。本方案不改变一级分组、二级菜单或页内分页 Tab。
3. 固定基线及候选 Git SHA、镜像摘要、站点身份、Agent 授权摘要、客户端与资源限制。功能夹具按 [fixtures](../qa/uat/suites/api-source-mcp/fixtures.md) 用 Docker `lean`、2C／4Gi、小批量自建，复用隔离卷。专项水位按 [MIP 原合同](../qa/uat/suites/mcp-inquiry-performance/fixtures.md)，不得拿 lean 代替。
4. 原始对照先记录无 API 能力的事实，再用同身份等价数据库读数作可比对照。基线缺功能不得计零延时。准备独立上游服务、正式服务身份与上游隔离测试分区、证书信任、异常控制、网络证据和脱敏样本。禁止借用客户生产凭据。

## 多 Agent 执行分工（2026-12-27）

实测追加修复范围。SC-13／14 的 SQLite 对照在 WebUI 换代后写入成功，执行层重载连续拒绝。前台组补换代回收旧进程停机回执，正控只允许已回收的指定进程，保留整实例停机及未知文件。SC-10／16 的拆分撤权未通过代理热装，治理组补同一前版证据下的跨代比较并交换和乱序负控。以上均保留首次失败，必须回到原路径复验。

| 责任 | 工作树分支及范围 | 交接条件 |
|---|---|---|
| 集成与验收 | feat/0207-api-source-mcp，批次 0、4、5、7。负责 MCP 注册、权限、语义、审计与代理接线，维护台账 | 固定各接口及正负对照，集成后复核全部 SC、浏览器、真实 Agent 及专项证据 |
| 上游执行 | feat/0207-exec，批次 1。负责声明、导入、隔离证明、网络与结果 | 受限 HTTP 执行器及失败路径测试，交管理和 MCP 复用 |
| 治理发布 | feat/0207-admin，批次 2、3 的管理写入与权限存储。负责所有者入口、预览、提交、回执及授权失效 | 管理合同、角色读写与失败恢复测试，交前端和集成验证 |
| 前台交互 | feat/0207-ui，批次 6。负责连接和角色既有入口 | E1–E18 对照及交互测试，无导航调整 |

各组按冻结合同并行编写测试与模块，再依赖序接线。集成分支独占候选环境，未完成合同不升 S4。S4 实测首败保留并返工；仅在测试台有通过判定与跑次证据时同步 S5。

## 实施步骤

下列目录为主干触点或拟新增位置。每批先写能失败的正反测试，按依赖串行接通。未经授权不执行。

| 批次及依赖 | 责任与文件级边界 | 完成判据 |
|---|---|---|
| 0 协议与夹具 | 平台与 QA 在 `webui/server/__tests__/`、`deploy/compose/` 补合成上游和双身份回放。锁住现有 `tools/list`、R1、角色授权、问询预算、日志及原数据库结果作为对照 | 建立 SC-01–16 预期、故障注入点和脱敏证据槽。明确配置停用或无资产时的原行为 |
| 1 声明与出站，依赖 0 | 后端在拟新增 `webui/server/modules/api-sources/` 分离解析、规范化、类型映射、目标策略、凭据引用和有界 HTTP 执行。显式区分 offline 与 trial，校验独立分区依据、执行证明及正式凭据并冻结有时限的证明。配置与运行结果分区。接口参数逐项编译，禁止通用请求转发 | SC-01、02、08、09。合法内网端点可达，无权限、非法目标和不完整数据无法越过对应边界。仅内测，不接用户流量 |
| 2 发布与恢复，依赖 1 | 治理后端从 [index.ts](../../webui/server/index.ts#L1109) 核对普通及拆分写路由、单写者归属。新模块持有声明修订、操作回执、目标代次及墓碑。复用 [ACK 通道](../../webui/server/runtime/access-guard-ack.ts) 的代次核验模式，补充域内出站／发送屏障、保护与运行两次确认、启动恢复和对象失效 | SC-03、10、16。写入冲突、崩溃重放、回退和停用可对账。此时默认拒绝业务访问 |
| 3 授权与投影，依赖 2 | 权限组沿 [roles.ts](../../webui/server/admin/roles.ts) → [policy-runtime.ts](../../webui/server/admin/policy-runtime.ts) → [acl.ts](../../webui/server/proxy/acl.ts) → [authorization-barrier.ts](../../webui/server/proxy/authorization-barrier.ts) 补齐对象、代次与完整分支。同步角色预览、复制、导入、旧客户端写入、WAL、失效推导与审计 | SC-04、05、10、14。按 Spec §3.2 分支四元组比较、注册与撤权，不合并同模式异域分支，支持范围选择。旧角色空增量。多角色不拼权，收窄覆盖已进入请求和未发送响应 |
| 4 工具与 A，依赖 1–3 | MCP 组修改 [注册表](../../webui/server/mcp/tool-registry.ts)、[协议投影](../../webui/server/mcp/tool-profile.ts)、[代理](../../webui/server/proxy/mcp-proxy.ts)。在旧名翻译与捕获前绑定可信入口。按 Spec §3.1 先做工具通道校验，再按对象类型路由。接入问询准入、取消、重试、输入留痕、结果去值与 api-1 结构校验及三载体投影，保留数据库 v1。授权发现按资产生成，不把接口逐条注册 | SC-04–06、09–12、14。真实只读 GET 和 POST 成交，权限失败无上游请求。未完成 B 时只能记录 A 的阶段证据 |
| 5 语义 B，依赖 4 | 语义与 MCP 组在同模块实现单操作能力匹配和无损下推。与 A 共用最终授权、执行、[可核对信息](../../webui/server/proxy/answer-verifiability.ts)与预算。按声明分流后再进入数据库专用编译，禁止对 API 做表扫描或失败改走 SQL | SC-07、08、11、14。日趋势两种模式与独立上游真值一致，未支持形状可在纯 MCP 修正。原语义库路径不变 |
| 6 WebUI，依赖 2–5 | 前端在 [连接管理](../../webui/src/pages/connections/ConnectionOverview.tsx) 的新建连接抽屉和 [已保存角色](../../webui/src/pages/admin/RoleDetail.tsx) 的现有编辑区接线。新建角色按原流程保存后再授权。处理空态、结果冲突、代次过期、失焦、恢复和中止 | SC-01–05、13、14。E1–E18 和 API 实测成对落盘。无新导航，原数据库创建和旧角色编辑仍可用 |
| 7 联验与止损，依赖全部 | QA 与运维将功能、兼容、持久化扫描和 MIP 实测绑定同一候选。使用真实宿主及纯 MCP，完成撤权、并发、重启恢复、旧配置升级、关闭功能与回退 | SC-01–16 全量可追溯。独立登记历史首败与复验，测试台据实更新 |

**跨批禁止项**。不改 KTX 上游、Moz 仓库、外部同步任务或既有 Staging 数据。不把 API 操作写成伪造的物理表。源配置读写、工具定义、权限裁决及审计各有单一事实源。产品启用前必须具备同版本的管理面与运行面，禁止新管理面向不识别新授权的旧运行端发布。

## 验收

- 文档阶段执行配对文件严格校验、`npm run lint:spec-suite`、`npm run lint:inventory-stage`、`npm run lint:terminology`、`npm run lint:ia-boundary` 和差异检查。开发后另跑 WebUI 设计系统、类型、受影响单元与集成测试及主仓要求的 CI。
- Day-0 先做一轮 5–10 分钟核心验证。新增并发布一个操作，显式给旧 Agent 加新工具和范围，合法查数、异区拒绝、字段限制、纯 MCP 修正、撤权、再授权、数据库读数和运行 ACK 同场核对。再在专用窗口跑完整套件、故障及性能对照，不用快验替代。
- 实现新增执行器、共享权限分支与并发放大风险，定为 `mip linked`。联动 [UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md) 的真实 Agent、MCP、否定／恢复、延时与并发场景。新接口实验独立统计，保留原题、对照及基线。明确区分功能限额与全局性能预算。
- 主证据按下节登记。按既有 [UX 轨道](../roadmap/lucy-20261207-lucy-0-45-ux-ui-unification.md)交叉复核时另测 1440×900 和 1280×800 桌面布局，检查抽屉焦点、错误恢复与字段可读性。
- 使用前台 Chrome，每个元素保留路径、身份、动作、关键状态、截图与时间线。分别记录导航至 primaryReady、动作至结果可见、同场管理 API 耗时及 MCP 往返。禁止用浏览器后台标签或仅 HTTP 替代。见[逐项观测](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/browser/index.md)。

### REQ-0207 · D21 执行器修订（2026-12-28）

按[共享计划](lucy-20261123-mcp-inquiry-performance-baseline-plan.md)修复完整会话校验、逐操作对账与失败优先级。再补清理状态和小样本分支，验证双百分比互换、错误有效行、跨月、遗漏退货状态与同名负责人。离线逐一核对 P8–P11 原始会话，分列原判、独立核验、业务、交付、证据缺口和新判。无完整原始尝试的历史跑次不补造，保持 0.47 候选，暂不启动 P12。

**分步取证复核**。先复现单条 SQL 判据遗漏先行查询的情况，按订单和区域业务键验证独立结果。补混合状态、重复退货、同名负责人、凭据错配和跨轮顺序负控，再按相同输入离线复算并保留原判。不调整正式门槛，不启动 P12。

**三项验收**。在上一步结果基础上，按[共享规则](../specs/lucy-20261123-mcp-inquiry-performance-baseline-spec.md#d21-dimensions)区分答复、任务与连接。P11-S01 应为 PASS、PASS、BLOCKED。独立复跑 P8–P11 两次，对照 60 个会话和 132 轮的输入、业务判据、失败与缺证明细、总判及重放摘要，单列跨维度重叠和证据限制。保持数值容差与正式门槛，暂不执行 P12。

## 浏览器验证

- 路由：/connections、/admin/roles/:roleId
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16、E17、E18
- 证据：docs/reviews/2026-12-27-req0207-api-source-browser.md

## 风险与回滚

| 触发 | 即时动作 | 恢复条件 |
|---|---|---|
| 上游契约漂移、越界、失信或密钥风险 | 中止受影响请求，隔离操作或整连接，阻断结果，保留脱敏追踪号。安全停用不能依赖故障上游重新连通 | 更正目标或契约、重新核验、发布、显式重授并复跑拒绝与合法路径 |
| 配置持久化后丢失运行回执，或重载期间权限范围未知 | 保持收窄保护，按原操作号恢复。禁止将旧缓存当作授权依据 | 权威修订和令牌权限一致、运行 ACK、审计对账后单独刷新展示 |
| 直连拖慢其他查询、出现超限或无法取消 | 停止接纳直连，取消在途并释放专用槽，复测原数据面和管理面 | 查明慢点和资源泄露，重跑混合负载与受影响 MIP |
| 需要退回旧构建 | 先隔离直连，导出仅配置的受控备份。用当前写入器撤销新授权并核验无残留，保留墓碑与审计。旧版若不能无损读取清理后的配置，维持关闭并前向修复 | 旧版预检、数据库合法／拒绝对照和原角色编辑通过才切换。严禁还原过期全量权限或复活密钥 |

## 完成定义

S2 已完成合同定稿与台账同步。多 Agent 已交付[集成候选](../qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-integration.md)，追加[C8–C9 分段与恢复](../qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-segments.md) · [C6–C7 返工验证](../qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-rework.md)，详见[接入说明](../runbooks/api-source-mcp.md)。据测试台真实跑次、必要 MIP、未解决缺陷与恢复证明判定功能收口，同批同步需求台、开发台和索引。缺证保留原判，不以局部验证代替整套或发布取证。
