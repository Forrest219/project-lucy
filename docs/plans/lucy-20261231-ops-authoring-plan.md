# REQ-0375 Lucy Ops MCP 自动调用配置作者 Skill 实施计划

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施 Plan / v0.6 · 2027-01-01（验收范围校正版） |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §2–5 · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) §5–6 · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) §3–9 · [治理面](../roadmap/lucy-20261209-governance-plane-unified-architecture.md) §2、§4–5 |
| 架构对齐 | MCP §6.3 · MCP §6.5 · AUTH-01 · AUTH-02 · AUTH-04 · AUTH-05 · AUTH-06 · AUTH-08 · AUTH-09 · AUTH-10 · AUTH-11 · 治理面 §2 · AR-02 · AR-03 · AR-05 · ADJ-004 · ADJ-005 |
| 需求台 | [REQ-0375](../backlog/entries/REQ-0375-ops-authoring.md) · P1（v0.46.1 核心功能及发版阻断项） |
| 台账号 | 无 |
| 目标版本 | v0.46.1 |
| 版本范围 | [v0.46.1 范围单](../releases/v0.46.1-scope.md) · [需求台裁定](../backlog/README.md#ops-authoring-0461) |
| 状态 | S4.1｜[v0.6 功能复验](../qa/uat/suites/req0375-ops-authoring/runs/2027-01-01-v06/report.md) BLOCKED，SC-06 双项原题和重复度量已修复，撤权时序、计划兼容及并发性能等必验证据待补 |
| 授权边界 | 2026-12-31 委托人授权 Claude Code（DeepSeek-Flash）开发与 UAT，Codex 复核并推送独立分支。本轮已授权 Claude Code + DeepSeek-Flash 修复全部 P0、P1 和回归，由 Codex 独立 CR。已恢复 Docker UAT，授权 Claude Code 验证和提交跑次。2027-01-01 已授权按 v0.6 复用有效证据、继续修复和 UAT，由 Codex 独立 CR、提交并推送原分支。不合并 main，不开线、不发布、不交付。 |
| v0.5 修订 | [对抗性评审](../reviews/2026-12-31-req0375-adversarial-review.md) · [整改复核](../reviews/2026-12-31-req0375-v05-cr.md) |
| 合同复审 | [Codex 自审与 Kimi CLI 三轮复审](../reviews/2026-12-31-req0375-contract-review.md) · v0.4 |
| 代码审查 | [独立审查与回归记录](../reviews/2026-12-31-req0375-cr.md) |
| 独立终审 | [S2 独立终审与定稿冻结](../reviews/2026-12-31-req0375-s2.md) · 2026-12-31 |
| 验收夹具 | [lean](../qa/uat/suites/req0375-ops-authoring/fixtures.md) · 复用已有隔离卷，小批量自建，遵循[分档](../qa/uat/scale-baseline.md#0-环境档位选型leanscale) |
| 配对 Spec | [功能合同](../specs/lucy-20261231-ops-authoring-spec.md) |
| 验收 | [UAT-SUITE-REQ0375-OPS-AUTHORING](../qa/uat/suites/req0375-ops-authoring/suite.md) · SC-01～SC-14 |

## 目标

让已获准的配置 Agent 在一个 MCP 连接内完成“说出目标 → 自动选用作者 → 看到候选和审查结果 → 确认后沿原路径提交”。不要求客户安装作者包、增加项目规则、点名工具或让运维逐人开启。首条贯穿场景为订单表的销售额和退款率，最终覆盖全部六项作者。沿用[产品取舍](../specs/lucy-20261231-ops-authoring-spec.md#产品取舍)与[任务来源](../backlog/entries/REQ-0375-ops-authoring.md#来源与背景)。

## 产品取舍

任务：让仅连接服务的治理人员从普通业务描述获得经过对应作者处理的配置候选。

取舍：共享作者规则随服务交付，保留客户端理解意图、已有工具处理事务及用户确认的职责。无配置权限的问数与巡检不加载作者。

可验证结果：同一原题由两种干净宿主独立完成。最小客户端直接预览也能查到自动审查记录，规则负控可复验。

## v0.46.1 交付顺序

- **范围已确认**。本版按一个核心需求安排 B0～B5，六项作者与两条触发路径共同验收。前序 v0.46.0 的范围、顺序和验收分母保持不变。未核定人周与上线日期。
- **版本登记**。按[版本合同 §2.1](../specs/lucy-20261118-version-axis-naming-spec.md#21-目标基线与允许的变更)，待主干可登记下一目标时再由版本负责人单独登记。实际开线须核对前序版本已结束及目标可用。本次不修改产品号、版本投影或制品台账。
- **功能与发布**。S2 与开发授权已记录，本轮获准修复对抗性评审全部 P0、P1 并补自动化回归，已完成五次 [Docker 修复复验](../qa/uat/suites/req0375-ops-authoring/runs/2026-12-31-docker-retest/report.md)，已授权按 v0.6 修复和独立 CR。[功能复验](../qa/uat/suites/req0375-ops-authoring/runs/2027-01-01-v06/report.md) BLOCKED，SC-06 双项原题和重复度量已修复，撤权时序、计划兼容及并发性能等必验证据待补，S4.1。后续在同一候选上核对双宿主、纯 MCP、六项执行证据与原事务。必验失败或缺证时停止放行；如需改变范围，另行提交委托人裁定。

## 开工前置

**S2 独立终审已完成，设计冻结，结论与剩余验证阻断见 [review](../reviews/2026-12-31-req0375-s2.md)。** 设计、协议、限额、事务与规则样例已闭合并写入 [Spec](../specs/lucy-20261231-ops-authoring-spec.md)；开发与 UAT 已获委托人授权（v0.46.1，基线 `ebb37a749`）。下列为原开工条件，现按批次复核证据。B0 已跑隔离基线，B1 已完成离线对拍和镜像制品核对，B2～B4 有分支实现和自动化回归，已覆盖拆分激活对照、单次真实提交与幂等重放。B5 已运行 Day-0 及修复复验，历史恢复、中断续办与 MIP 联验尚未闭合。阶段与台账镜像由流程维护者按审核记录同批同步。

1. **协议与职责（已冻结）**。准备入口 `gov_config_prepare` 已定名并冻结登记（`TOOL_REGISTRY`+控制面派生标记 `derived:true`、双 profile 同名、不可单独授予、角色编辑器不展示、拆分运行时经控制通道同一权威）。可见性与调用级门禁使用原 `allow.ops` 完整匹配派生谓词；逐目标匹配先于任何探查；混合请求按分项 `denied` 原拒绝码处理，整批无权走原拒绝信封。不得以角色 ID、站点身份、业务 Skill 权限或新增默认 grant 替代。核对 REQ-0252 注册表测试计数/工具分级（`accessGrade:"prepare"`、`CANONICAL_OPS_CONTROL_PLANE_TOOLS` 排除）与 WebUI 工具目录零变化。
2. **作者交付（已冻结）**。初始源修订 `20261229.8`；制品由仓内导出器生成到 `deploy/authoring/20261229.8/`，镜像固定 `/usr/share/lucy/authoring/20261229.8/`（root 0555/0444），`.cursor` 不进构建上下文；运行时为随服务编译的确定性 TypeScript 执行器（无 Python/外部命令/网络/模型密钥）。每项输入、可执行规则、诊断码、正反例与离线等价基准按 Spec「S2 冻结：作者制品、规则样例、执行与审计」冻结；B1 出口须证离线与内置对同组正反例产物/诊断一致，差异有版本解释。
3. **事务与资源（已冻结）**。限额：请求体继承 1 MiB；prepare 目标 ≤20（`manifest` ≤1）；`materials`、`candidate`/`base_version` 每项 ≤64 KiB，材料独享 256 KiB，候选与基准版本跨目标共用另一个 256 KiB；prepare 响应 ≤256 KiB；`findings` ≤50/目标、≤200/请求；prepare 执行预算 ≤8 s（排队 ≤2 s、执行 ≤5 s），直接预览作者 ≤3 s 且不延长 120 s 硬截止；worker 池 2、队列 16、内存 128 MiB，隔离临时目录。预览在最终 `perTarget` 后执行作者，`authoring_runs` 与新 v2 计划同事务落盘；新认领在幂等与已受理恢复判定后实时核验 v2 `authoring_digest`/候选摘要/审计行（`ops_plan_authoring_missing`/`ops_plan_authoring_mismatch`），不重新生成；v1 旧计划原合同自然过期/完成；旧版服务对 v2 摘要失配 fail-closed；回退前先处置 v2 在途计划。核对控制面、审计、代理、问询预算（prepare 为 `prepare` 级、不占问数预算）与发送屏障差异。
4. **验收范围（已冻结）**。基线 `ebb37a749`；宿主固定为 Claude Code 与 Codex CLI，另备最小纯 MCP 客户端（仅标准握手与 Tools）；隔离身份、无项目规则/指令/预装包、唯一连接。Claude Code 与 Codex CLI 分别验收，缺宿主不得拿脚本代替。UAT `fixtures.md` 开跑前按此同步锁定宿主版本与镜像摘要；v0.46.1 版本登记仍待版本负责人在主干办理（本功能分支 Dockerfile 现值 `LUCY_VERSION=0.45.1`）。

## v0.5 整改与复核顺序

| 批次 | 责任和出口 | 对应验收 |
|---|---|---|
| R1 原件与恢复 | 作者与适配器维护者分离版本、受信原件和历史候选。核对三类审查、无读权同名、语义及 Wiki 各一份历史快照的预览零生成 | P0-1、3，SC-01、04、05 |
| R2 事务与制品 | 事务维护者区分已受理收敛与新认领。验证单笔认领中断后原键续办、运行期复读、版本边界及镜像单一来源 | P0-2、P1-4，SC-07、11、12 |
| R3 授权和控制通道 | 控制面维护者前置连接裁决、投影下一步、传取消并核实审计，验一体及拆分故障 | P0-4、5、P1-3，SC-09、10、13、14 |
| R4 独立复核 | 移除考题示例，执行 `npm run lint:authoring-parity` 对拍离线和内置正反例，按[兼容矩阵](../../scripts/gates/authoring-parity.compatibility-matrix.json)逐项解释差异。Codex 集成复跑并审查，测试失败回原批 | P1-1、2，SC-01～06、13 |

本轮止于原分支推送。合入前另核主干差异、REQ-0331 版本门禁、范围单与独立审批，不改产品号，不用开发预览代替候选镜像。

## 分批实施与复验

每批只在获授权后开始。所有者列指职责分工。前一批的阶段产物不单独代表功能收口。

| 批次与依赖 | 责任与改动位置 | 工作和出口 | 验收 |
|---|---|---|---|
| B0 · 开工前置齐备 | 验收负责人、MCP 与作者维护者 | 锁定基线 `ebb37a749`、宿主版本（Claude Code、Codex CLI）、身份矩阵、输入与期望；同步 UAT fixtures 的宿主/镜像摘要。先在无作者包宿主实录现有行为，确认四个原预览可达。复跑只增业务规程权限的对照，保留首次结果。建立六项离线规则的独立正反样例 | SC-01～07、13、14 基线 |
| B1 · B0 | 作者与构建维护者，[作者源](../../.cursor/skills/README.md)、[镜像边界](../../.dockerignore)、[构建入口](../../Dockerfile) | 导出版本化制品 `deploy/authoring/20261229.8/`（清单/模板/摘要，无 demo/客户内容/脚本），镜像固定 `/usr/share/lucy/authoring/20261229.8/`（root 0555/0444），`.cursor` 不进构建上下文；实现确定性 TypeScript 执行器与 worker 隔离；空客户卷、存量卷、无仓库镜像均可运行，缺件/摘要错/不兼容/空规则失败。对固定正反例集核对离线 Python 与内置产物/诊断/退出等级，差异有版本解释 | SC-02～06、12、13 |
| B2 · B0，接口冻结后可与 B1 并行 | MCP 与授权维护者，[注册表](../../webui/server/mcp/tool-registry.ts)、[协议投影](../../webui/server/mcp/tool-profile.ts)、[代理](../../webui/server/proxy/mcp-proxy.ts)、[配置授权](../../webui/server/ops/ops-grants.ts) | 注册 `gov_config_prepare`（`derived:true`、`accessGrade:"prepare"`、双 profile 同名、无 legacy 别名、`minLegacyGrant:[]`），补登记表测试/分级排除/派发恒等映射与蛇形豁免；实现派生可见性谓词并接入 `allowedToolNames`/`aclCheck`/拆分运行时控制通道；管理员目录与角色编辑器不展示、`allow.ops` 直接列名无效。工具描述覆盖自然语言起草，完整握手仅短提示；不改变默认角色/模板/令牌。先验最窄授权、旧名、无指引、忽略指引、混合职责、旧客户端无新增必填字段 | SC-01、04、05、09、10、13 |
| B3 · B1 + B2 | 配置与作者维护者，[派发器](../../webui/server/ops/ops-tools.ts)、[语义](../../webui/server/ops/ops-source-batch.ts)、[Wiki](../../webui/server/ops/wiki-adapter.ts) | 实现 prepare 协议（白名单校验、限额、分项状态、changes/findings/next_step、authoring 回执、`authoring_runs`）、材料补全与模板骨架回填、四类直接预览附加 `data.authoring` 与降级路径；先新建/存量复核/直接导入，再表范围、Manifest、Wiki、规程与 Eval 草稿；逐项验证规则负控、未选项零执行、无读权不泄露原值、超限不截断候选；独立部署数据面与控制面共用执行器与权威语义 | SC-01～07、09、10、13 |
| B4 · B3 | 原事务与审计维护者，[计划与提交](../../webui/server/ops/ops-batch.ts)、[幂等](../../webui/server/ops/ops-idempotency.ts)、[发送屏障](../../webui/server/proxy/authorization-barrier.ts) | 实现 v2 计划可选 `authoring` 绑定与摘要（v1 摘要不变）、预览时 `authoring_runs`+计划同事务落盘、提交时幂等重放后核验绑定/候选摘要/审计行、审计失败回落/拒绝、旧版 v2 fail-closed 与 v1 在途兼容、回退前处置 v2 在途；覆盖独立确认、冲突、撤权、换版、重放、未知结果与发送前再裁决 | SC-07～13 |
| B5 · B4 | 独立验收与性能复核 | 锁定目标候选，按下述顺序审查已有证据、复测失败和受影响项、补缺并清场。报告按场景、宿主和候选回链测试台 | SC-01～14 |

## 验收

- **基线、版本与宿主**。基线 `ebb37a749`；候选固定为随服务内置制品（`/usr/share/lucy/authoring/20261229.8/`）且无仓库挂载的最终镜像。真实宿主固定 Claude Code 与 Codex CLI，分别独立验收；另备仅标准握手与 Tools 的最小纯 MCP 客户端。无预装作者包、项目规则/指令、额外服务或第二条连接。v0.46.1 版本登记由版本负责人在主干可登记时办理（本功能分支 Dockerfile 现值 `LUCY_VERSION=0.45.1`）；UAT fixtures 开跑前同步锁定宿主版本与镜像摘要。
- **Day-0**。获授权后在隔离 Compose 中先做约 5～10 分钟的最小贯穿验证。新会话列工具、获准新增样例表配置、语义自动审查、缺口径补问、越界拒绝、合法恢复及原问数。失败保留原样，不先做长跑。
- **正式验收**。按[逐项用例](../qa/uat/suites/req0375-ops-authoring/cases.md)完成双宿主自然请求及最小纯 MCP 对照。每项以用户输入、实际工具轨迹、作者步骤与命中规则、产物、权限及真实写入状态相互印证。记录手动安装和点名次数，以及正常澄清与确认次数。条件具备仍需人工路由则失败。正常澄清/确认与工具许可单列；宿主首轮未调用不得用手工强制后的成功抵消。检查双 profile 同名、无指引/截止降级、旧客户端无新增必填字段、拆分运行时控制通道一致、角色编辑器零可见变化与 `authoring_runs` 审计对照。
- **复验顺序（v0.6）**。先按[套件](../qa/uat/suites/req0375-ops-authoring/suite.md)逐断言核对证据。优先回放 SC-06 B 原题，对照两个宿主各自的规程和 Eval 复核，再补 SC-03 同会话补答及 SC-09 原问数。SC-04/11 共用一笔真实中断，另验两类历史预览。SC-08/12 核对提交读回、制品失效与计划兼容。其余逐行补齐，保留首败及每次回归结果。
- **MIP 分级**。共享授权投影和执行池触发 `mip linked`。性能复核人按 [UAT-MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md)对 SC-14 所列受影响路径做基线与候选对照，附实测报告。合入前再按最终差异复核，扩大影响时追加对应场景。
- **验证面**。仅 MCP。无 WebUI 或导航变更。若实现涉及可见面，先修订设计与套件登记，补真实前台浏览器和 API 分列计时。文档阶段仅运行单文件严格检查、索引、台账、术语、IA 和文档门禁。

## 浏览器验证

不适用：本条不改变用户可见 WebUI 表面。验收入口为真实 MCP 宿主及最小客户端。

## 风险与回退

| 风险信号 | 处置与复验 |
|---|---|
| 宿主只读工具列表，未发起准备，或仍需用户指定作者 | 记录原题与缺失步骤，检查工具描述和自动预览分支。重放同宿主、同题、同权限，禁止把新增手工提示当修复 |
| 内置作者漂移，误把业务文档当命令 | 对照受控清单与负例。隔离异常制品、拒绝受影响作者成功回执，既有问数和合法预览保持可用 |
| 只写角色泄露旧正文，或将增量变成全量覆盖 | 停止该项，核验每项授权和原件版本，回到同身份的合法草稿或重预览。不得临时提权 |
| 并发、版本切换或回执丢失 | 先查原操作与持久结果，已成交只回放。未成交的新版计划完成或失效后才回退服务与作者制品，旧版不能消费新版未决计划。复查数据、权限、旧客户端和问数 |
| 作者异常拖慢非配置请求 | 隔离工作量，拒绝超限输入并提供拆分建议。出现新增退化时阻断收口，按分级补专项实测 |

## 完成定义

1. S1 文档出口为需求台、配对 Spec 与 Plan、测试设计、索引和勾连一致。后续授权及实测结果分开登记。
2. S5 要求 SC-01～14 功能必验断言逐项通过，双宿主原题与盲测、纯 MCP、六项作者正反例、真实事务与局部恢复、受影响 MIP 实测均可复核，清场有记录。FAIL、BLOCKED、NOT RUN 分列，缺证不得升阶。
3. 通过后按治理流程记录独立复核与功能收口，更新镜像。版本负责人在整版候选形成时按[发布取证分工](../releases/v0.46.1-scope.md#发布取证分工)组织验证。客户部署、对外交付和发布另行决定。

## 修订记录

- v0.6 · 2027-01-01 · 按委托人要求区分功能验收与版本取证，沿用 v0.5 运行合同、评审记录与用例编号。保留历史判定，本次校正不变更阶段或发布授权。

- v0.5 · 2026-12-31 · 修复原件、历史预览、恢复优先级、制品、双 profile、取消与审计合同，增加离线对拍及拆分运行时验收。

- v0.4 · 2026-12-31 · 澄清首轮与盲测、恢复预览、批次限额、换版与审计验收。沿用 S2 范围，阶段保持 S4.1。

- v0.3 · 2026-12-31 · S2 独立终审定稿冻结（[记录](../reviews/2026-12-31-req0375-s2.md)）：开工前置逐项闭合为冻结结论；冻结基线 `ebb37a749`、宿主 Claude Code `2.1.346`（DeepSeek-Flash）与 Codex CLI `0.180.0`、版本登记待办、派生授权与角色编辑器不可见、制品目录与离线等价、限额/执行池/审计、v2 计划绑定与 v1/v2 回退、B1～B5 出口与验收补充。
- v0.2 · 2026-12-31 · 确认 v0.46.1 核心排期与验收顺序。原计划批次保留，均未启动。

## Terminology Compliance

This feature follows [Lucy 产品术语规范](../../webui/docs/00-product-terminology-standard.md).

New terms: None.
