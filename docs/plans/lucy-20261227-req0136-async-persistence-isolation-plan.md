# REQ-0136 安全台账与审计库异步持久化隔离 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 | Plan |
| 稳定 ID | REQ-0136 |
| 台账号 | 无 |
| 版本 | v1.1（跨批容量补订已确权） |
| 阶段 | S4.1 |
| 状态 | S4.1｜第二梯队待验，[V10 独立 CR](../reviews/2026-12-27-req0136-v10-cr.md) · [管理权限 CR](../reviews/2026-12-27-req0136-ap00-cr.md)，V9 冻结，[V10 复验](../qa/uat/suites/req0136-async-persistence-isolation/runs/2026-12-27-codex-v10.md)，[AP-00 补验](../qa/uat/suites/req0136-async-persistence-isolation/runs/2026-12-27-codex-ap00.md) 后完整 Day-0 通过，专项及联验待结 |
| 优先级 | P0，目标版本待排期 |
| 授权边界 | 2026-12-27 委托人批准 V10 限范围解冻。仅允许三类独立有键协议流水使用现有合批及相应测试。V9 冻结。完整 Day-0 通过后方可执行专项 MIP 和关联联验。未授权发布或部署。 |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-06 · AUTH-08 · AUTH-11 · 治理面 §4 · AR-01 · AR-02 · AR-03 |
| 关联 | [需求](../backlog/entries/REQ-0136-audit-trace-async-writer-and-tiering.md) · [Spec](../specs/lucy-20261227-req0136-async-persistence-isolation-spec.md) · [Plan](../plans/lucy-20261227-req0136-async-persistence-isolation-plan.md) |
| 验收 | [UAT-SUITE-REQ0136-ASYNC-PERSISTENCE-ISOLATION](../qa/uat/suites/req0136-async-persistence-isolation/suite.md) · SC-01 至 SC-10 · [专项 MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md) |
| 夹具档 | lean 小批量自建，联验按[规模基线 §0](../qa/uat/scale-baseline.md)复用已有卷 |
| 开发与复验 | [取消链与配对复核](../qa/uat/suites/req0136-async-persistence-isolation/runs/2026-12-27-codex-exit59.md) · [前轮验证与中断](../qa/uat/suites/req0136-async-persistence-isolation/runs/2026-12-27-codex-v11.md) · [集成 CR](../reviews/2026-12-27-req0136-cr.md) · [实栈 FAIL](../qa/uat/suites/req0136-async-persistence-isolation/runs/2026-12-27-codex-disconnect.md) · 保留历史三次 FAIL、过载换代、断连流水缺口和重复登记及复验记录。 |
| 容量复审 | [V9 首拒与补订建议](../reviews/2026-12-27-req0136-capacity.md) · 补订不授权新候选。 |
| 独立终审 | [v1.1 容量补订通过](../reviews/2026-12-27-req0136-v11-final.md) · [v1.0 三项独立终审通过](../reviews/2026-12-27-req0136-s2.md) |

## 目标

将 [Spec](../specs/lucy-20261227-req0136-async-persistence-isolation-spec.md) D1 表列写入移出主线程，保持强制提交、最终授权复核、预算和终态事实。按 [AR-01/02/03](../roadmap/lucy-20261212-product-architecture-framework.md) 分工。前台只复验现有显示，沿用 Spec 交互合同豁免，未授权新增页面。冷热归档后续独立排期。

## 开工前置

1. 独立终审、S2 回链与委托人 S3 授权已具备。按 [DEVELOPMENT](../governance/DEVELOPMENT.md) 从当时有效主干建独立工作树，核对分支、合入顺序和上游差异。不得以未合并 0316 的脚本、补丁或阶段为主干事实。
2. 锁定候选前对比 MCP、权限、治理面、[架构裁定](../governance/arch-decisions.md)、[安全 ADR](../access-control/adr-20261018-security-ledger-and-context-acl.md) 和 0219/0220 差异。登记全部写入口、共用句柄、启动恢复、停机顺序和返回值依赖。列出主线程仍可达的自动 checkpoint、临时 DDL、busy 等待和同步回退，逐条证明不在 D1 或纳入消除。不能证明则阻断。
3. 测试先行。用小批量自建 lean 合成卷重现基线，逐库捕捉事务和探活同窗，确认未注入时真值。按[夹具](../qa/uat/suites/req0136-async-persistence-isolation/fixtures.md)登记指纹。验证现有合法最大载荷和并发可容纳。约束不相容时先评审，禁止通过压低既有容量过关。需改持久 schema、部署拓扑或新通道时另行审查兼容和回退。
4. 主干和 0316 独立分支现有 REQ-0327 指向不同需求。本条只沿用 0136，若引入该分支先解决编号和实际依赖，禁止覆盖腾讯云条目。

## V10 复验与剩余工作

1. 候选 `244717f6d` 完成三种协议流水合批和回归。V9 保持冻结。当前仅保留复验证据，不扩大运行代码变更。
2. 委托人批准按 Admin 和 Ops 的实际权限修订 AP-00。独立会话分别核对允许读、所有者专属写、非法角色、匿名与撤权，不增加角色。完整 Day-0 已复算通过。
3. 完整 Day-0 通过后执行剩余边界、长锁与混部、AP-09 和关联套件。专项 MIP 须按指纹确认正式基线，现有两个种子均不可作为已接受基线。各套件独立判定，全部达标后再审 S5。

## V9 冻结后的验证顺序（v1.1）

1. 主控冻结 V9 与原始失败，分别核对无采样、轻量观察、原命令采样与延迟回执的时序。独立验证人按 [AP-05](../qa/uat/suites/req0136-async-persistence-isolation/cases.md) 复算第一处拒绝、项数与字节守恒。对照实验只用于归因。
2. 主控确认补订范围和独立终审结论，Claude Code 只在隔离副本进行原型比选，先交付跨批反例、分阶段收费表与正常吞吐基线。保持总额度、授权检查和截止时间不变，先对比相邻独立协议流水合批与现状，核对最早期限、同键顺序、单项隔离、整批回滚、迟到确认及普通项公平性。只有可解释地消除积压且正常流量无损，才提交解冻建议供委托人决策。若不成立，回审容量与调度，不顺延出候选。
3. 主控独立 CR，复核原节奏会话、满盘结果分类、投影与释放、权限正反例及 Day-0 全部最小对。相同候选通过后再执行第二梯队及关联联验。解冻前可核对 MIP 指纹和已接受基线的可用性，不能以种子替代。

### 配对后的决策点

[冻结期复核](../reviews/2026-12-27-req0136-v11-final.md)的限范围解冻建议已获委托人批准。Claude Code 先固化 V9 跨批首拒及取消负控，再仅对 writer.ts 中独立有键的 protocol/initialize、protocol/DELETE 和 notification/notifications/initialized 放开既有合批资格并补回归。不得改变持久化顺序、权限、额度、截止或失败语义。主控复核源码和事务反例后锁定同一候选，执行完整 Day-0。任一合法请求新增拒绝或终态、账务、回收无法核对即停，不进入下一梯队。沿用正式 MIP 与关联验收门槛。

## 实施顺序与验收

下列工序按授权顺序推进。跨域并行仅限独立工作树，集成前由同一负责人核对共用文件与事务边界。

| 步骤 | 文件与施工责任 | 先失败后通过的核验 |
|---|---|---|
| 1 取证和协议 | 运行时负责人定义两库命令、回执、容量、截止时间和代次，先做对照程序。列出所有 import、生产打包路径、只读句柄和实际可写连接 | AP-00/01/05。真实 Docker 进程加载线程和 SQLite 原生模块，探针与采样失联有反例 |
| 2 安全事件 | 安全负责人接入 security/store、ledger、response-commit、sse-*、proxy/admission、ingress-registry 与 mcp-proxy。保留授权、操作 ID、错误与终态所有者 | AP-02/03。分别中断入口、派发、准备与终态，读回持久证据后才断言 |
| 3 审计写 | 审计负责人迁移 proxy/audit、trace/evidence、security/projector，维护父子、游标和积压语义。预算负责人同时核对 question-experience、question-budget-lifecycle 和预算适配器 | AP-04/07。验证提交未确认、并发最终余量、跨窗口取消、事务回滚与归因守恒 |
| 4 恢复和资源 | 运行时负责人接入 runtime/response-ledger-startup、启动准入及 app 关闭流程。停止顺序遵守 D3。独立审查连接、停机、恢复与脱敏 | AP-05/06/08。按次保存线程与进程身份、未决命令和复原后同请求结果 |
| 5 统一验收 | 测试负责人绑定最终集成候选，先跑 Day-0，随后跑完整故障矩阵、性能与联验，复核原负控不可被洗绿 | AP-09/10 及全部前项复核。以同候选证据更新 INDEX 和三台账，任一必做缺证不得收口 |

## 验收

对照 [cases](../qa/uat/suites/req0136-async-persistence-isolation/cases.md) 逐项列出预期、实际、原始证据、失败归属和恢复。真实纯 MCP、管理 API 和前台浏览器分别取证。共享准入、权限和调度命中高风险，在开工和合入前复核专项 MIP 范围，禁止局部均值代替。混部先完成认证与夹具准备，再起算 900 秒实际发压。需要适配主干脚本的截止时间和业务真值采集，禁止直接以进程总耗时判定。按需复用 scale 合格卷，参照 [规模基线 §0](../qa/uat/scale-baseline.md)。保持原有 CI 分层和触发条件，本计划不新增命令或作业。

## 风险与回退

- 单写者阻塞会积压。按库独立计量，超过上限受控拒绝，释放后核查真实槽位。不得重启绕过故障预算。
- 线程崩溃可能留下已提交但未确认的事务。禁止新旧线程重叠写入，禁止重放问数或把迟到 ACK 当准入。无法收敛时维持受影响域关闭，保留公共健康和诊断。
- 退出或版本回退先停新业务、确认所有线程退出、取一致性备份并保留水位。只允许回到通过安全回归且能解释当前库结构、未决键与恢复语义的版本。读回双库事实、核对 ACL、预算、游标和未决项后才重开。不能证明兼容则保持隔离并转人工恢复，禁止回滚数据抹掉已提交事实。
- 清理只针对本次合成栈，Compose down 保留命名卷。权限、令牌与诊断注入恢复并核查。

## 完成定义

文档冻结需独立终审阻断清零、三台账及形态门禁通过。实现完成另需实际文件清单、测试前后证据、独立代码审查、同候选必做实测全部通过和测试台回链。改动候选须重验，保留首败。功能收口不构成版本签发。

## 浏览器验证

不适用：本次不改变用户可见 WebUI 表面，无新交互设计验收。既有路径回归仍为必做，按 AP-07/10 用真实前台浏览器对照现有审计详情、权限与恢复可见性，首屏和操作完成时间与 API 耗时分列，缺证阻断。任何显示合同变更触发重新评审。
