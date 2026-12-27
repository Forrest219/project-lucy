# 配置助手、职责分授与安全恢复 · 集成裁决

2026-12-27（上海） · [前置审阅](2026-12-27-ops-governance-recovery-preclosure-assessment.md) · [测试台](../qa/uat/INDEX.md)

> 以下保留当时的候选结果。[后续联验与阶段变化](2026-12-27-ops-phase1-decision.md)另列。

## 结论

本轮批准整体推进、隔离验收、Commit 和 PR。八项中，REQ-0175 保留 S5，本次复验通过且有保留项。其余七项维持 S3。正式全套未执行的条目保留 NOT RUN，已执行的局部检查及失败另列。该候选不宜合并或启用到工作实例。未调整导航，未改 KTX 上游，未切流。

| 需求 | 本轮可核验范围 | 继续推进的条件与负责人 |
|---|---|---|
| [0175 知识](../qa/uat/suites/ops-config-assistant-wiki-content/runs/2026-12-27-integration/report.md) | 已有授权下，正文作者、读者负责人和独立问数人完成操作。分支和两版集成镜像均 17/17 | 主审保留 PASS WITH FINDINGS，初始授权由管理 API 准备，故障注入分层见跑次。历史 CAW-09 失败仍可追溯 |
| [0251 职责](../qa/uat/suites/ops-duty-separation/runs/2026-12-27-integration/report.md) | 明确授权与停用清单、原操作查回、同会话收窄、委托撤销 | 权限线补逐任务交接和激活故障矩阵。当前仍有 73 个普通操作无受托路径，不能要求依赖这些任务的实例启用 |
| [0253 指标](../qa/uat/suites/delegated-metric-maintenance/runs/2026-12-27-integration/report.md) | 目录、同一授权内解析来源、单次草稿保存、状态动作、操作账本、导入中断与按组恢复 | 指标线完成全部浏览器交互、来源变化、原题和恢复后旧回执。未决写入仍会阻止后续写入 |
| [0174 恢复](../qa/uat/suites/instance-consistent-backup-recovery/runs/2026-12-27-integration/report.md) | 真镜像、独立卷、带外检查点、同凭据、执行层重载、重启拒绝与原题复验 | 恢复线补全拓扑冻结、独立局部准入、WAL 分支重签及 IR 业务基线。受信源必须保持可读，启动代变化要重新核验 |
| [0177 角色](../qa/uat/suites/ops-config-assistant-access-governance/runs/2026-12-27-integration/report.md) | 角色与行策略只读，兼容别名，受影响助手范围校验 | 授权线须让委托、对象、引用集合共同参加存储锁内终判，复用原写入与恢复链，再开放窄包及模板变更 |
| [0178 凭据](../qa/uat/suites/ops-config-assistant-credentials/runs/2026-12-27-integration/report.md) | 助手和凭据只读，旧格式识别，脱敏回包 | 身份线补助手写入、单轨幂等与私有交付。当前无已核验的接收端，不能将明文交给模型或普通工具回执 |
| [0176 发布](../specs/lucy-20261203-ops-config-assistant-semantic-publish-spec.md) | §3 前置复核，既有批量合同回归。未注册发布工具 | 发布线先拿到合法 staged 计划、建批与独立消费 D8、W-B/G31 关闭证据。semantic-batch-routes.ts 的校验报告不能用作发布计划 |
| [0182 总体](../specs/lucy-20261203-ops-full-config-assistant-program-spec.md) | 分模块列出能力与下一步 | 主 Agent 在 0175–0178 各自出口及跨模块联验通过后再裁决完整配置助手 |

## 操作路径与风险

1. 所有者在登录账户页区分人员职责、助手委托和业务问数。默认沿用原模式。预检同时展示会停用的操作和无接手人的账户。启用后不能一键回到旧模式。缺少接手路径时保持原模式，先安排有权人员处理业务。
2. 政策提交绑定代次、摘要及操作号。确认未知先查原结果。相同绑定可分别委托角色与助手，撤回其中一项不连带撤销另一项。变更绑定须先清理原委托。停用账户、吊销钥匙、取消助手委托各自核对。
3. 治理者只能看到获授指标。普通草稿直接保存，涉及状态、移动、绑定等高影响变更先核对影响。未知结果查原回执。知识正文恢复保留当前读者，语义执行需另核验，最终以原问数身份复问。
4. 运维仅在专用离线源、独立空卷及受信当前权威上演练。缺证时目标保持隔离。验证文件后还要验证服务、执行代及业务，凭据更新必须以安全权威为准。恢复包不包含外部业务库。

## 基线、分工与验证

- 基线为 main 的 efbd44c94 和文档 PR #258 的 116d10083d4a5969409d5023aedf82738e7feb6c。通过独立工作树整合职责、指标、知识和恢复四条线。主 Agent 负责只读工具、交叉审阅、整合测试及裁决。各工程分支的测试数量有重叠，不相加。
- 前一集成镜像 sha256:a22df6d0997b34617a256895456ffbeb82dc77c71188237e9f2f080f93e32ea1。协议修正前的本机验收镜像 sha256:53184161f639d43b354b169a8b46b74e4b060dec1947aced0a6c381a3e6768a3。均为上述文档基线加工作树代码，镜像报告 dirty。只运行本机 Docker 夹具。
- 协议修正前定向 Vitest 42 文件 840 项通过，包括权限、Wiki、指标、恢复和语义批量回归。首次沙盒禁止监听导致语义回归失败，获准监听后 4 文件 38 项通过，最后又纳入组合回归。早期别名路由和对象代次类型问题均已修复。类型检查通过。本机仓库全量测试未运行。
- 交叉审阅发现逐对象加载会混用不同权限代，旧格式凭据可能漏报，历史撤销项可能堵塞列表，同一助手无法并存多个委托。现以同一策略快照生成清单并在返回前复核，按原身份解析器识别凭据，按绑定关系限制多委托。恢复目标启动时核对独立审计代次与准入标记，执行代过期后重验。

## 协议修正与复验

[PR #262](https://github.com/Forrest219/project-lucy/pull/262) 指向 main，包含前置 #258。[首轮 Lucy CI](https://github.com/Forrest219/project-lucy/actions/runs/52025947495) 第一次执行基于 1c5c7958c8c1b55c309e47546a6d65760ede108d，基线 efbd44c94ae5382d01bdabcc1c5870048045f26d。spec-checks 检出新代号，workflow-contracts 检出手册工具数断言滞后。远端 PR 档 MCP 作业成功，场景回执含 SEED_ONLY。

1. 按 REQ-0262 收敛四个新别名至 ops_role_read、ops_row_policy_read、ops_agent_read、ops_token_read。规范名仍为 gov_ 系列。指标确认采用 X-Gateway-Confirm-Digest 和 X-Gateway-Operation-Id。已存在的旧操作号头保留读取，冲突时拒绝。同步 Spec、API 与测试。手册校验从 43 项调整为 47 项并核对新增工具。未放宽冻结基线。
2. 在上述提交加修正的工作树构建镜像 sha256:c99c415d5af06fee7e68f05eb727affddc9823f1616f08c2953c70ff83b6b8c4。代号冻结对照 origin/main、手册和冻结相关 20 项、权限与指标定向 Vitest 31 项通过。[受托读取](../qa/uat/suites/ops-config-assistant-access-governance/runs/2026-12-27-integration/mcp-neutral.json) 18 项符合预期。早期前台、Wiki 与恢复记录仍归原镜像。
3. [本机 MIP](../qa/uat/suites/ops-duty-separation/runs/2026-12-27-integration/report.md) 首轮 FAIL，隔离复验 340/340，哨兵通过，仅 SEED_ONLY。[追加 Wiki 数据消费](../qa/uat/suites/ops-config-assistant-wiki-content/runs/2026-12-27-integration/report.md) 首轮中断，清理后复跑 17/17。两次异常的归因仍未确定。Claude Code 与 Kimi 对同一份只读合成投影复算一致。正式性能与跨模块验收继续保留。

### 首轮三个 Vitest 分片与前台复核

- 角色授权页控制面名单、建模开关前后工具数以及 Skill 与 Wiki 的用量排除清单未同步，已修正。浏览器还复现了仅核对名称时四个别名进入普通授权候选的问题。改为同时检查候选的规范名。[末次角色页与 MCP 证据](../qa/uat/suites/ops-config-assistant-access-governance/runs/2026-12-27-integration/report.md) 对应 f35a253a 镜像，普通问数候选继续可见，四个控制面别名不再出现。
- 访问写入状态两套测试在缺少 ktx.yaml 时触发职责拒绝。开放模式从显式项目根重新读取账户策略，配置损坏仍拒绝。语义导出夹具用普通文本模拟审计库，触发恢复隔离。正常路径使用真实 SQLite，新增损坏库拒绝导出的回归。未改变恢复放行条件。
- 首轮分片二的 trace-evidence 两项延迟为 86.17 ms 和 51.05 ms，均高于 50 ms，原因未明。相同阈值在本机单文件 40 项通过。其余定向复验 18 文件 156 项通过。CI 汇总 spec-and-webui 与 ci-required 随首轮失败。远端结果按修正后的 PR 提交单独核对。
