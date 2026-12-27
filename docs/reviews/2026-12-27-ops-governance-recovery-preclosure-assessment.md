# 配置助手、职责分授与单实例恢复 · 收口前评估

2026-12-27 · 评估基线 `main@e672c2fcec7fb425a68f7fc70a479d14f36acb7b` · 结论 **需修订，暂不整体收口**

| 元数据 | 内容 |
|---|---|
| 文档类型 | 跨模块设计与体验评估，附 2026-12-27 合同处理记录 |
| 关联需求 | REQ-0182、0175–0178、0251、0253、0174 |
| 原始证据 | 以下一至五节固定在评估基线，文中阶段与缺口按当时快照保留 |
| 后续处理 | 第六节及[多 Agent 计划](../plans/lucy-20261203-ops-full-config-assistant-program-plan.md)，修订起点 `efbd44c94`。原授权、历史跑次和单条判定各自保留 |

## 一、结论

最容易让客户误判的三个时刻是“已授权”“已发布”“已恢复”。第一句可能只指配置了登录账户，第二句可能只指更新了 Wiki，第三句可能只指目标卷可以启动。建议让用户在每次交接时看到**谁能做什么、哪一步已生效、谁还要做什么、用什么结果证明结束**。

保留四波分工和现有页面。优先解决首次授权入口、受托身份关系、Wiki 新建可见范围、凭据交付、恢复隔离与重新开放。现有 0175 维持历史 S5 和 PASS WITH FINDINGS，其证据不能支持“原业务问数不受影响”或完整助手就绪。0251 Phase 1 仍可独立评估，C2 联验不反向阻塞其本体。单实例恢复与助手分别裁定。

### 四类人的完成标准

| 人与问题 | 从哪里开始 | 可观察的完成标准 | 体验判断与补偿 |
|---|---|---|---|
| P1 问数方赵六，原来的问题还能问吗 | 原 MCP 客户端、原业务问题 | 正确范围、同一期间、依据与独立参考结果一致，未授权范围仍不可得 | 目标持平。重签时有额外操作，须交付新接入配置并让本人原题成功，见路径 5、7 |
| P2 数据治理王五，我要改哪些东西 | 业务反馈、已有知识与语义入口 | 看清哪些要改、哪些保持、谁确认，以消费者实际采用结案 | 目标改善。分步失败保留成果和草稿，从未完成项继续，见路径 3、4 |
| P3 系统运维李四，能否恢复服务 | 脱敏诊断、企业运维入口 | 能判断影响范围和恢复进度，明确何时交给所有者和业务方 | 目标改善。隔离时仍能查任务、补材料，见路径 6、7 |
| P4 管理层张三，兼任所有者时谁还拥有权限 | 登录账户、授权角色、Agent、凭证及审计 | 明确授予者、实际执行者、最终使用者，能证明撤回和接任 | 目标改善。授予资格与日常执行分开，兼岗逐项授予，见路径 1、2、5 |

以上为目标体验判断，未经本轮现场测量。CIO 仅在企业明确授予时兼任所有者。岗位、登录账户、Agent、授权角色、Token 各自有用途。**用户先选任务和范围，再看到缺失条件**，无需先理解技术字段。参见 [MCP总纲 L41–54](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/design/design-2026-12-11-mcp-capability-architecture-spec.md#L41-L54)、[权限总纲 L116–122](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/design/design-2026-12-12-permission-authorization-architecture-spec.md#L116-L122)、[旅程Spec L90–97](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261207-journey-ux-unification-spec.md#L90-L97)。

## 二、审阅基线与限制

采用 [架构框架 L17–26](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/roadmap/lucy-20261212-product-architecture-framework.md#L17-L26) 与 [架构框架 L47–62](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/roadmap/lucy-20261212-product-architecture-framework.md#L47-L62) 的正文归属，权限总纲管授权不变量，MCP 总纲已批准部分管接口，治理面合同限定于对应对象。结合 REQ-0214 的 J1–J6 串联入口。需求阶段按子 Spec 头、开发台和合并代码交叉判断，验收按测试台、原跑次和驱动脚本辨别。只作评估，不替代终稿确权、开发授权、正式交互签字、客户验证或发布取证。

| 范围与文档 | 当前证据 | 本次可支持的表述 |
|---|---|---|
| REQ-0182 v0.5 [Spec L22–35](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261203-ops-full-config-assistant-program-spec.md#L22-L35) · [Plan L43–49](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/plans/lucy-20261203-ops-full-config-assistant-program-plan.md#L43-L49) | S2 伞形，无独立 SC | 仅 C1a/C1b/C2/C3，四波分别收口且各自测试台 PASS 才能宣称完整就绪 |
| REQ-0175 v0.5 [Spec L22–35](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261203-ops-config-assistant-wiki-content-spec.md#L22-L35) · [Plan L11](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/plans/lucy-20261203-ops-config-assistant-wiki-content-plan.md#L11) | S5，历史 15/16，见 [原报告 L25–44](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/qa/uat/suites/ops-config-assistant-wiki-content/runs/2026-12-25-req0175-lean/report.md#L25-L44) | 已授权 Wiki 正文和对象授权写入有实测，原问数对照失败及其他缺证见 F06 |
| REQ-0176 v0.3 [Spec L51–58](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261203-ops-config-assistant-semantic-publish-spec.md#L51-L58) · [Plan L19–31](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/plans/lucy-20261203-ops-config-assistant-semantic-publish-plan.md#L19-L31) | S2，未获开发授权，NOT RUN | 校验与单表维护可用范围按已有合同，整批发布 MCP 未开放 |
| REQ-0177 v0.4 [Spec L156–163](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261203-ops-config-assistant-access-governance-spec.md#L156-L163) · [Plan L70–72](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/plans/lucy-20261203-ops-config-assistant-access-governance-plan.md#L70-L72) | S3，NOT RUN | 服务端权限补强已验证部分，受托角色与行策略 MCP 未交付 |
| REQ-0178 v0.4 [Spec L129–135](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261203-ops-config-assistant-credentials-spec.md#L129-L135) · [Plan L67–71](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/plans/lucy-20261203-ops-config-assistant-credentials-plan.md#L67-L71) | S3，NOT RUN | 凭证门禁、吊销预演等已有基础，受托 Agent 与 Token MCP 未交付 |
| REQ-0251 v0.2 [Spec L44–61](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261212-ops-duty-separation-spec.md#L44-L61) · [Plan L19–34](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/plans/lucy-20261212-ops-duty-separation-plan.md#L19-L34) | S2，未获开发授权，未登记套件 | 职责分授和迁移是目标行为，三项开工前置仍需取证 |
| REQ-0253 v0.3 [Spec L39–55](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261212-delegated-metric-maintenance-spec.md#L39-L55) · [Plan L8](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/plans/lucy-20261212-delegated-metric-maintenance-plan.md#L8) | S3，未登记套件 | 遥测排除与写入保护已有部分实测，按职责编辑指标未开放 |
| REQ-0174 v0.3 [Spec L83–117](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261212-instance-consistent-backup-recovery-spec.md#L83-L117) · [Plan L43–61](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/plans/lucy-20261212-instance-consistent-backup-recovery-plan.md#L43-L61) | S3，未登记套件 | 恢复引擎与双容器样例已有记录，全流程恢复未验收 |

状态交叉依据为 [三台账 L63–65](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/governance/e2e-ledger.md#L63-L65)、[三台账 L121–124](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/governance/e2e-ledger.md#L121-L124)、[测试台 L139–142](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/qa/uat/INDEX.md#L139-L142)、[实机记录 L5–7](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/reviews/2026-12-25-v045-batch2-s3-wave3-uat-evidence.md#L5-L7)、[实机记录 L18–30](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/reviews/2026-12-25-v045-batch2-s3-wave3-uat-evidence.md#L18-L30)、[工具注册表 L388–610](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/webui/server/mcp/tool-registry.ts#L388-L610)。Wave-3 为特定候选的工程实测，不能外推到本次主干全量 UAT。未启动 Docker、真实浏览器、客户实例、故障注入或实时 MCP，未处理实际凭证。下文的产品文案、分工和补验场景均为评估建议。

## 三、发现列表

### F01 · 阻断首次自助配置的宣称 · 谁给助手第一份权限

**路径断点**　所有者在登录账户页新建运维账户后，可能以为已给助手授予相同范围。实际上 C2/C3 需 Agent 自身工具授权与有效委托同时成立。角色页的配置运维复制固定两项工具，已存控制面摘要只读，显示工具、资产种类、连接。Wiki 所需目录、具体对象和可授角色上限无法从这份摘要核清。现有 Wiki UAT 通过 Owner API 准备夹具，未证明普通管理员能从空实例走完界面配置。

**建议**　0251 负责在现有账户页区分“给人分配职责”和“委托助手”，0175/0177/0178 各自明确对应工具授权由哪一个受支持入口配置或核对。列出目标 Agent、实际工具及对象、可授上限、有效期和缺失项。没有配置入口时明确给运维交接步骤与可用的 WebUI 业务路径，不能把复制模板描述成完成授予。

证据　[登录账户 L293–321](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/webui/src/pages/admin/AdminAccounts.tsx#L293-L321)、[登录账户 L427–461](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/webui/src/pages/admin/AdminAccounts.tsx#L427-L461)、[角色详情 L1564](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/webui/src/pages/admin/RoleDetail.tsx#L1564)、[角色详情 L1632–1648](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/webui/src/pages/admin/RoleDetail.tsx#L1632-L1648)、[手册 L1794](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/SYSTEM_HANDBOOK.md#L1794)、[UAT L18–24](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/qa/uat/suites/ops-config-assistant-wiki-content/suite.md#L18-L24)、[验收脚本 L819–855](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/scripts/uat/req0175-wiki-mcp-uat.mjs#L819-L855)、[0177 L163](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261203-ops-config-assistant-access-governance-spec.md#L163)。验收见路径 1、2。

### F02 · 阻断委托闭环 · 人与 Agent 后续关联由谁确认

**合同缺口**　0251 要求实时取主体职责与委托的交集，0177/0178 又允许纯 MCP 用户没有登录账户。子合同要求“后续绑定”立即改变裁决，但未在本组合同中定位到能证明绑定关系成立、变更、解除的统一来源与操作流程。委托记录里的可选 UID 不能单独证明当前确无绑定。这个问题也影响人员离职时如何列全待处理项。

**建议**　0251 与 0177 共同明确关系的权威来源、维护者和生效时间，0178 消费同一结论。分开处理经确认无绑定、已绑定有效、绑定关系未知或已失效。仅第一类能按无站点账户规则走，已绑定时按当前职责取交集，关系未知或失效时不得静默降为无绑定。绑定变化先重验相关委托和旧预演，保留无关的合法读取。不能用同名、邮箱或请求自报推断。需要实测纯 MCP 身份后来绑定、停用、同名重建及无关用户同时问数。

证据　[0251 L46–49](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261212-ops-duty-separation-spec.md#L46-L49)、[0177 L158–163](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261203-ops-config-assistant-access-governance-spec.md#L158-L163)、[0178 L131–135](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261203-ops-config-assistant-credentials-spec.md#L131-L135)、[权限总纲 L249–253](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/design/design-2026-12-12-permission-authorization-architecture-spec.md#L249-L253)。验收见路径 2、5。

### F03 · 阻断 Wiki 分授边界确认 · 新建第一版时谁决定读者

**设计与操作感知不一致**　Spec 与手册强调正文工具不改访问权限，新增文档又必须声明初始读者。代码区分新建、替换与修改，正文和访问工具授权参数不同。实测脚本也在首次上传时给出读者。现有材料不能让授权人明确判断“只给写作权”是否同时允许决定新文档的初始受众。此处是合同表述与实现的差异，未据此推定发生生产越权。

**建议**　0175 明确首次可见范围的单一规则。优先采用所有者预设且已批准的初始范围，超出时交授权人单独确认。若允许明确委托作者选择，须给出可选上限及对应授权入口。新建预演写出“新文档将对谁可见”，替换、版本恢复显示“保留现有读者”。分别验证单篇新建、批量新建、替换、恢复和单独改读者，覆盖受限、空范围和扩大可见范围，保证合法作者仍有可完成的路径。

证据　[0175 L48–62](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261203-ops-config-assistant-wiki-content-spec.md#L48-L62)、[0175 L172–176](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261203-ops-config-assistant-wiki-content-spec.md#L172-L176)、[手册 L3860–3861](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/SYSTEM_HANDBOOK.md#L3860-L3861)、[工具定义 L245–269](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/webui/server/ops/control-plane.ts#L245-L269)、[Wiki实现 L615–667](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/webui/server/ops/wiki-adapter.ts#L615-L667)、[Wiki实现 L689–738](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/webui/server/ops/wiki-adapter.ts#L689-L738)、[Wiki实现 L855](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/webui/server/ops/wiki-adapter.ts#L855)、[Wiki实现 L1135–1137](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/webui/server/ops/wiki-adapter.ts#L1135-L1137)、[验收脚本 L1011–1037](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/scripts/uat/req0175-wiki-mcp-uat.mjs#L1011-L1037)。

### F04 · 阻断凭据交付宣称 · 签发成功后谁真正拿到凭证

**合同缺口**　C3 已明确一次响应、持久化与运行确认、同键重放不再交付明文。但丢回包时的 `plaintext_already_delivered` 只能说明服务端不再返回明文，无法证明目标人收到。套件要求明文仅本机私有，尚缺受托助手、MCP 宿主和最终接收人之间的交付边界。已有 WebUI 下载合同限定在签发成功页，不覆盖 MCP 交接。

**建议**　0178 明确支持的私有接收端、接收人核对、交付失败提示和取证边界。将“凭证已创建”“接收未确认”“新身份已完成首问”分列。普通会话和可留存的工具输出仅展示脱敏状态。宿主无法保证私有交付时，保留已授权的 WebUI 交接路径。丢回包先查脱敏结果，确需替换时显式吊销后重新签发，禁止把重试当成第二次取明文。用接任者自己的客户端完成首问，另验旧身份拒绝。

证据　[0178 L55](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261203-ops-config-assistant-credentials-spec.md#L55)、[0178 L134–135](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261203-ops-config-assistant-credentials-spec.md#L134-L135)、[0178 L168–172](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261203-ops-config-assistant-credentials-spec.md#L168-L172)、[UAT L8–10](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/qa/uat/suites/ops-config-assistant-credentials/suite.md#L8-L10)、[配置下载 L21–26](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261214-token-mcp-config-download-spec.md#L21-L26)、[配置下载 L75–82](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261214-token-mcp-config-download-spec.md#L75-L82)、[治理面合同 L239–247](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/roadmap/lucy-20261209-governance-plane-unified-architecture.md#L239-L247)。

### F05 · 阻断安全恢复宣称 · 隔离结果、合法接管与重新开放仍需串通

**已有证据**　历史跑次在一个容器调用函数，记录无基线返回隔离、匹配基线返回已恢复。另一个独立卷复启，旧 Cookie 被拒，原所有者重新登录成功。记录未证明无基线的目标卷启动后历史 MCP 凭证仍全部被拒，也没有完成隔离下的治理接管、重签和原题复验。缺此证据不能宣布恢复安全，亦不能推断线上已经发生凭证复活。

**实现缺口**　捕获检查指标移动日志和文件变化，仍缺跨进程统一冻结。收集清单未见显式纳入旧式权限文件及若干发布代次文件。安全摘要比较尚未覆盖职责与权限策略代次，差异分类还参考导出时间，时间不能证明撤权覆盖。恢复函数返回状态，主干生产调用方中未找到完整任务入口、隔离准入与执行层重新采用的连续证据。按存在的存储模式核对清单，不能仅从样例有三个库就判断丢库。

**建议**　0174 将“恢复到独立卷、准入判定、接管、执行层核验、业务复验、允许切换”逐步交接。明确安全基线由谁在撤权后更新、如何独立保管和确认可信，缺材料时谁可确认当前有效的本地密码所有者。无可核验所有者则保持隔离，给出缺失材料和接手人。对新策略代次、旧授权模式和中断恢复各给出准入依据。未完成核对不得开放历史凭据或自动切换。主机操作留在企业授权的运维入口。

证据　[0174 L63–79](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261212-instance-consistent-backup-recovery-spec.md#L63-L79)、[0174 L83–117](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261212-instance-consistent-backup-recovery-spec.md#L83-L117)、[恢复引擎 L997–1027](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/webui/server/recovery/consistent-recovery.ts#L997-L1027)、[恢复引擎 L1078–1104](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/webui/server/recovery/consistent-recovery.ts#L1078-L1104)、[恢复引擎 L821–847](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/webui/server/recovery/consistent-recovery.ts#L821-L847)、[恢复引擎 L1287–1345](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/webui/server/recovery/consistent-recovery.ts#L1287-L1345)、[实机记录 L24–30](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/reviews/2026-12-25-v045-batch2-s3-wave3-uat-evidence.md#L24-L30)、[Plan L49–66](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/plans/lucy-20261212-instance-consistent-backup-recovery-plan.md#L49-L66)。验收见路径 7。

### F06 · 阻断沿用历史结果证明完整体验 · Wiki 验收覆盖弱于判据

| 原判据 | 驱动与实际证据 | 应补的验证 |
|---|---|---|
| CAW-09 变更前后保持原问数 | [原报告 L38](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/qa/uat/suites/ops-config-assistant-wiki-content/runs/2026-12-25-req0175-lean/report.md#L38) 记为 FINDING（FAIL）。[验收脚本 L1553–1565](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/scripts/uat/req0175-wiki-mcp-uat.mjs#L1553-L1565) 在 Wiki 写操作之后连续读两次工具和目录，中间无目标变更 | 先冻结真实业务身份、工具集合与原题参考值，再改正文和访问范围，最后同身份复问，核对无新增权限。只更换夹具仍不足 |
| CAW-11 编辑、恢复、访问保存，CAW-16 规则采用 | [验收脚本 L592–622](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/scripts/uat/req0175-wiki-mcp-uat.mjs#L592-L622) 记录入口可见。[验收脚本 L657–721](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/scripts/uat/req0175-wiki-mcp-uat.mjs#L657-L721) 实做上传覆盖、复读标记、未授权拒绝，业务题另留人工确认。[跑次记录 L214–294](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/qa/uat/suites/ops-config-assistant-wiki-content/runs/2026-12-25-req0175-lean/report.json#L214-L294) 与 [原报告 L8–17](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/qa/uat/suites/ops-config-assistant-wiki-content/runs/2026-12-25-req0175-lean/report.md#L8-L17) 未见完整动作或业务题真值 | 真正操作编辑保存、版本恢复与授权保存，记录页面及 API 耗时。原消费者答一题受规则影响的题和一题无关事实题，分别核验 |
| CAW-15 撤权、写故障、重启重放 | [验收脚本 L1669–1710](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/scripts/uat/req0175-wiki-mcp-uat.mjs#L1669-L1710) 验证外部改版冲突与重新预演。[验收脚本 L1042–1045](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/scripts/uat/req0175-wiki-mcp-uat.mjs#L1042-L1045) 有正常同键重放 | 增加真实进程撤权与故障窗口，保留实际落盘、运行确认、重启后仅一次效果及最终合法请求 |
| CAW-10/17 首授、扩权、失权重授 | [验收脚本 L1611–1666](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/scripts/uat/req0175-wiki-mcp-uat.mjs#L1611-L1666) 覆盖首次被拒、吊销后重提及追加权限保留原钥。该段未见失去全部写权后再次授予 | 增加完整失权、重授、旧钥拒绝与新钥可用的独立证据 |

依据 [UAT L39–49](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/qa/uat/suites/ops-config-assistant-wiki-content/suite.md#L39-L49)。保留原始记录与历史判定。以上为证据覆盖不足，不能把所有未见证据的分支记为产品 FAIL。0175 维护者可先补关联既有等效实测，再只补跑缺项。

### F07 · 阻断完整助手联合验收 · 子套件缺少 14 项新增 SC 的显式映射

| 套件 | 现有映射 | 缺少 | 重点 |
|---|---|---|---|
| 0176 [UAT L12–17](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/qa/uat/suites/ops-config-assistant-semantic-publish/suite.md#L12-L17) | 01–10 | [0176 L154–157](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261203-ops-config-assistant-semantic-publish-spec.md#L154-L157) 的 11–14 | 合法批次、失败恢复、原题对照、身份范围 |
| 0177 [UAT L12–17](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/qa/uat/suites/ops-config-assistant-access-governance/suite.md#L12-L17) | 01–14 | [0177 L169–173](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261203-ops-config-assistant-access-governance-spec.md#L169-L173) 的 15–19 | 独立读取、委托上限、撤销、兼岗 |
| 0178 [UAT L12–21](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/qa/uat/suites/ops-config-assistant-credentials/suite.md#L12-L21) | 01–12 | [0178 L168–172](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261203-ops-config-assistant-credentials-spec.md#L168-L172) 的 13–17 | 交接、高危拒绝、单次交付、重放 |

14 指未列映射的成功标准数量，不能换算为失败数或强制新增 14 个独立跑次。0251、0253、0174 的独立测试套件仍未登记。建议复用下节任务串联既有 SC，按子项保留判定，0182 不增加独立产品功能或第二套台账。

### F08 · 重要体验缺口 · 一次业务修订跨越多个独立提交

总纲明确排除指标等外围项，但实际修正口径时，用户会同时提到指标、规程和语义。0253 的指标维护主要承接 WebUI 端点。0176 的语义发布不覆盖所有业务资产，校验报告不能代替可发布计划。其 §10 还要求提交时复核 0251 策略摘要，安排并行工作时须保留该依赖。

建议 0182 用一份任务说明串联各子项回执，逐项列出是否相关、责任人、当前入口、实际效果和复验结果。没有关联证据就标“待确认”。指标草稿、知识可见、语义采用、业务题正确各自成立。发现局部成功时保留已完成项，只重试未完成项，需撤销时按资产独立确认。不得承诺一次确认跨系统原子生效。

证据　[0182 L96–118](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261203-ops-full-config-assistant-program-spec.md#L96-L118)、[0176 L130–147](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261203-ops-config-assistant-semantic-publish-spec.md#L130-L147)、[0176 L166–168](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261203-ops-config-assistant-semantic-publish-spec.md#L166-L168)、[0253 L41–55](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261212-delegated-metric-maintenance-spec.md#L41-L55)、[指标页面 L56–58](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/webui/src/pages/Metrics.tsx#L56-L58)、[指标API L431–503](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/webui/server/metrics.ts#L431-L503)、[页面路由 L575–595](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/webui/src/app/App.tsx#L575-L595)。

### F09 · 重要合同分歧 · 职责注册、交互和迁移

0251 第 51 行描述 WebUI 端点与 MCP 能力映射到同一工具注册表，0253 明确 WebUI 专有能力不得混入 MCP 工具全集。建议 0251 统一能力标识与判定规则，分别登记站点端点和 MCP 工具，给出对照及未分类检查。241 是 Plan 当时的统计，开工时须重新盘点。旧实例启用前逐人核对保留与收窄的任务，不能用已有角色名称自动推断新授权。见 [0251 L47–60](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261212-ops-duty-separation-spec.md#L47-L60)、[0253 L41](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261212-delegated-metric-maintenance-spec.md#L41)、[Plan L19–34](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/plans/lucy-20261212-ops-duty-separation-plan.md#L19-L34)。

**0251 交互六问的静态预评**　原文件 Q1–Q6 仍为未评，以下不构成签字。现有账户页页头主操作是“新建账户”，站点角色对照已有帮助链接，登录账户与授权角色分开说明的基础可以沿用。[登录账户 L293–386](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/webui/src/pages/admin/AdminAccounts.tsx#L293-L386)、[0251 L149–180](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261212-ops-duty-separation-spec.md#L149-L180)、[0253 L252–273](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261212-delegated-metric-maintenance-spec.md#L252-L273)。

| 问题 | 预评 | 收口前要能看见的内容 |
|---|---|---|
| Q1 任务起点 | 需补 | 首访区分新建账户、维护已有人员职责、委托现有 Agent、升级旧策略。无需为纯 MCP 用户新建账户 |
| Q2 主动作 | 原则明确，布局待核 | 保留已有新建入口，行内进入编辑。每个阶段仅一个主动作，预演后才显示确认，撤销和中止独立确认 |
| Q3 空与错误 | 需补 | 尚未启用、本人无权、没有匹配、加载失败、运行确认中分别提示。仅无匹配提示清筛选，失败保留草稿 |
| Q4 决策信息 | 需补 | 显示生效前后差异、接手人、本人额外权限、未变范围、受影响 Agent 与旧凭据处理。无权查看详情时给安全摘要 |
| Q5 控件 | 已指定，未验证 | 复用既有表单、抽屉、确认框与局部加载。长范围可核对，键盘返回保留原筛选，没有新增分组、菜单或分页 |
| Q6 术语 | 部分覆盖 | “站点角色”“授权角色”已有区分。补齐用户可理解的“职责范围”“委托助手”“已保存，等待生效”及撤回提示，内部字段不当产品角色 |

0253 的 Q1–Q6 已有设计态通过记录，仍需按范围投影校验受限绑定、普通保存和高影响确认。当前页面与服务端仍主要按所有者判断。验收时要检查读取、部分字段不可见、仅修改说明、导入越界和误清绑定。见 [0253 L185–198](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261212-delegated-metric-maintenance-spec.md#L185-L198)。

### F10 · 文档一致性 · 历史快照与当前阶段分列

- [0182 L23–27](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261203-ops-full-config-assistant-program-spec.md#L23-L27) 仍汇总各子项 S2，[Plan L83](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/plans/lucy-20261203-ops-full-config-assistant-program-plan.md#L83) 保留更早草稿状态。[UAT L9](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/qa/uat/suites/ops-config-assistant-access-governance/suite.md#L9) 和 [UAT L9](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/qa/uat/suites/ops-config-assistant-credentials/suite.md#L9) 仍写 S1。[0253 L10](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261212-delegated-metric-maintenance-spec.md#L10) 与 [0253 L279](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261212-delegated-metric-maintenance-spec.md#L279) 分别写 S3、S2。建议现值以子 Spec 头为准，历史信息注明日期。
- 对本组 8 对 Spec/Plan 做相对文件链接检查，[0182 L15](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261203-ops-full-config-assistant-program-spec.md#L15) 和 [0176 L15](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261203-ops-config-assistant-semantic-publish-spec.md#L15) 各有 2 个失效引用。0251 应指向 [0251 L1](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261212-ops-duty-separation-spec.md#L1)，0252 应指向 [REQ-0252 L1](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261212-mcp-tool-registry-and-compatibility-spec.md#L1)。建议同时同步其版本标注。
- [范围单 L39–48](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/releases/v0.45.0-scope.md#L39-L48) 列出职责分授与助手四波，未在该版本范围单找到 0174、0253 的独立条目。需求池中的目标版本不单独支持交付承诺。范围归属待版本负责人核对。
- 上述两处标作 0262 的链接虽可打开，实际落到 [REQ-0260 L5–8](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261212-codename-stop-bleeding-spec.md#L5-L8) 的 REQ-0260，应指向 [REQ-0262 L5–9](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261212-system-contracts-decodenaming-spec.md#L5-L9)。文字一致性与文件存在性须分别核查。

## 四、未发现问题或应保留的设计

1. **入口与边界**　现有页面已能承载账户、角色、Agent、Token、指标、Wiki、发布工作台与发布记录。建议沿用已有入口做任务交接，未发现必须新增导航的理由。[页面路由 L570–610](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/webui/src/app/App.tsx#L570-L610)
2. **兼岗与纯 MCP**　显式授予允许兼岗。限制性委托不能给自身补权，纯问数用户无需开通站点账户。普通窄范围维护与高危授权有不同责任人。这些原则在总纲和子项一致，运行覆盖仍需验证。[权限总纲 L116–122](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/design/design-2026-12-12-permission-authorization-architecture-spec.md#L116-L122)、[0178 L150–160](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261203-ops-config-assistant-credentials-spec.md#L150-L160)
3. **状态与撤回**　持久化、运行确认、列表展示、最终送达分别取证的方向合理。撤回委托不应误撤同一 Agent 的无关读取。单凭账户停用也不能结案。[治理面合同 L239–247](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/roadmap/lucy-20261209-governance-plane-unified-architecture.md#L239-L247)、[权限总纲 L279](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/design/design-2026-12-12-permission-authorization-architecture-spec.md#L279)、[MCP总纲 L76–82](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/design/design-2026-12-11-mcp-capability-architecture-spec.md#L76-L82)
4. **恢复范围**　保留单实例、独立目标卷、合法所有者受控接管与原题复验。不扩大为通用宿主机 MCP 操作、外部业务库备份、多副本切换或零损失承诺。[0174 L46–55](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261212-instance-consistent-backup-recovery-spec.md#L46-L55)

## 五、补充验证与完整操作路径

以下路径是对既有 SC 的组合建议。每条只需选择能完成目标的最小操作，遇到缺权、冲突或故障时保留已完成事实。J 编号引自 [旅程Spec L86–116](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261207-journey-ux-unification-spec.md#L86-L116)。表中“入口”含目标设计，尚未开放项按第二节边界执行。

| 路径与主责 | 起点、主动作与交接 | 空态、失败与原路继续 | 成功及退出依据 |
|---|---|---|---|
| 1 首装或从旧模式迁移，所有者与系统运维，J1/J6 | 登录账户 → 确认当前模式 → 对照旧权限和拟保留任务 → 逐人选职责与范围 → 指定接手人 → 预演并激活 | 新实例无职责时保留首位所有者治理入口。旧实例有遗漏则不切换。持久化后等待生效时可查询，重启续办或由所有者显式中止 | 只诊断、只治理、兼岗分别成功，越界拒绝，原问数仍可用。0251 SC-01–10 的 Phase 1，DUTY-01–07 |
| 2 准备首个受托助手，所有者，J6→J4 | 选助手与目标范围 → 核对正式授权角色和 Agent → 按首次获写规则处理旧凭证 → 确认工具授权、委托及有效期 → 助手无 WebUI 登录完成普通任务 | 没有合适角色时指向受支持的准备入口。缺工具或缺委托分别提示。预演后撤回则重读，不能继续提交 | 受托对象成功，别的对象拒绝，解除委托后旧计划失效，原无关问数继续。0251 SC-02 Phase 2、0177 SC-15–19、0178 SC-13/17 |
| 3 修正业务口径，数据治理与业务方，J2→J3 | 用原题与独立参考值复现 → 只选相关知识、语义、指标 → 分项预演 → 按可用入口变更 → 执行确认 → 原人原题复核 | 无需改动的资产显式跳过。无合法批次时保留已有 WebUI 发布工作台。冲突重读，部分完成只续办缺项，未验证前保留旧结论或提示待核对 | 有关题结果正确，无关题不回退，越界仍拒绝。0175 SC-09/11/13–17、0176 SC-11–14、0253 SC-08 |
| 4 维护指标，数据治理与指标责任人，J2 | 指标清单 → 选域 → 导入预览或草稿编辑 → 核对来源 → 有权者单独确认认证、移动或废弃 → 查回回执 | 无来源可合法保存未绑定草稿。未知或被遮蔽的原绑定不误清。导入越界先整批拒绝，实际写故障逐项核对，保留映射 | 普通维护可一轮保存，高影响动作逐项复核。跨域移动无半成品，其他域无泄漏。0253 SC-01–08 |
| 5 入职、转岗及离职，所有者与受托治理人员，J4/J6 | 入职先核对角色和静态行策略 → 绑定 Agent → 安全交付 → 本人首问。离职分别清点账户、职责与委托、Agent、各 Token 和共享角色，接任者使用独立身份 | 无 WebUI 账户时仍清点 MCP 凭据。共享角色变化先看影响集。高危转所有者，部分撤回保留待办，交付丢失按 F04 处理 | 旧会话与新调用均受约束，接任者能完成原范围任务，无关用户可用，审计保留原人。0177 SC-16–19、0178 SC-04/06–08/13–17 |
| 6 巡检和异常分派，系统运维，J5 | 获授健康与脱敏诊断 → 分清技术故障或口径问题 → 有主动动作权限时按原合同执行并复核，否则转责任人 | 无缓存显示未知。无动作权保留诊断，口径问题转数据治理。对外只交接可披露的范围与关联号 | 不引入业务读取或隐式重载，无关合法问数同窗通过。0251 SC-01/03/07，DUTY-01/06 |
| 7 恢复旧备份，系统运维 → 所有者 → 数据治理 → 原用户，J5/J6/J4/J2 | 维护窗口固定源实例与恢复点 → 核对完整性及带外安全基线 → 独立卷恢复 → 准入或隔离接管 → 执行层复核 → 原客户端验活 | 无可用点时停止切换。超时释放冻结。缺可信基线保持隔离，由核验后的所有者处理历史凭据。缺可信所有者则继续隔离。中断按原任务查回 | 已撤身份不得复活，原 Cookie 拒绝，合法身份或重签身份原题正确，源卷未覆盖，单一写者，实际耗时可核。0174 SC-01–08 |

### 建议用同一组业务问题做交接验证

以“华东区上月已支付且未退款订单额”为例。固定期间和已批准口径，在隔离夹具中准备华东有效订单 100、华东已全额退款订单 40、华东未支付订单 20、华南有效订单 70。下列数值是测试设计，未实测。

- **改口径前后**　用只看华东的原身份记录基线。先只改规程就不得宣布计算已变。语义发布并确认采用后，原题独立期望为 100，华南记录不可见。另问华东原始订单总笔数，按独立定义仍为 3。用另一位仅看华南的合法用户核对 70。
- **分工与撤回**　系统运维能诊断，未授业务读取时拿不到订单。治理人员仅改获授范围。给新人接入后本人答题。先撤治理委托验证无关查询仍可用，再按离职流程收回相关凭据，旧会话和新连接都不能继续原访问。
- **恢复交接**　选择在离职前捕获、正确口径发布后的恢复点。分别用较新可信基线、缺失基线、不能证明当前所有者三组条件验证。缺证时先验隔离与恢复入口，补证或受控重签后由接任者复问 100，不把目标卷健康当作完成。

建议回执样例，仅展示当前人有权了解的内容。

> **规程已更新，销售额计算仍待发布。** 数据治理负责人可在发布工作台核对本次变更。发布后请用原账号复问上月销售额。
>
> **配置已保存，运行服务尚未确认。** 请查看本次操作进度，无需再次提交。原有问数是否受影响，以已核验的范围为准。
>
> **恢复卷已准备，业务访问仍隔离。** 缺少可核对的最新撤权记录。请系统运维补齐安全基线，或由经核验的所有者处理旧凭据。暂不切换服务。

### 收口顺序与证据归属

1. **先统一决定**　权限与配置助手负责人确认 F01–F04，恢复负责人确认 F05，Spec 维护者同步 F08–F10。优先裁定新建读者、委托关系、私有接收端与隔离接管责任人。
2. **先补现有证据缺口**　0175 维护者按 F06 复核旧报告，测试负责人按 F07 将增量映射进原套件，并登记三项缺失套件。保留历史失败与原始跑次。测试记录注明实际基线、独立身份、前后状态、未授负控、合法对照及原题真值。
3. **分别验证再合并判断**　0251 本体、0174 恢复、0176 发布前置分别跟踪。0251 合同明确后联验 0177/0178 与 0253。0176 仍需合法批次、W-B/G31、D8 消费链和开发授权。正式 UI 证据按各项合同使用真实前台浏览器，页面就绪、API 等待、人工选择分别计时。0251 原 Plan 的 1920×1080 与 0214 旅程的 1440×900、1280×800 分开记录。纯 MCP 使用独立凭据，不以后台会话代替。见 [Plan L40–45](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/plans/lucy-20261212-ops-duty-separation-plan.md#L40-L45)、[旅程Spec L99–116](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/specs/lucy-20261207-journey-ux-unification-spec.md#L99-L116)、[Plan L53–55](https://github.com/Forrest219/project-lucy/blob/e672c2fcec7fb425a68f7fc70a479d14f36acb7b/docs/plans/lucy-20261212-instance-consistent-backup-recovery-plan.md#L53-L55)。
4. **只在证据支持范围内宣称完成**　四波功能与测试结果分别满足 0182 后判断完整助手。职责生效、指标委派与整实例恢复各自判定。三组共同旅程另行列证，保留未通过项，不能由本报告产生开发、导航、上线或发布授权。

## 六、2026-12-27 多 Agent 执行与差异处理

委托人批准前述评估后，三条文档线并行修订，协调人整合恢复、总纲与台账。下表记录对原发现的处理，原始快照保留供追溯。所有补遗为设计与验收要求，不产生新的开发授权、交互签字或功能通过结论。

| 原发现 | 已写入的处理 | 仍需取得的证据 |
|---|---|---|
| F01、F02、F09 | [职责分授](../specs/lucy-20261212-ops-duty-separation-spec.md) 定义首次开通、兼岗、四态关系、撤回、分开登记及六问预评。[指标维护](../specs/lucy-20261212-delegated-metric-maintenance-spec.md) 补齐受限编辑与跨资产验证 | 0251 正式交互签字仍未评。全量端点分类与实际授权需独立核验。本次路由文档门禁统计 243 条已注册 REST 路由，不能当作受保护端点分类已完成 |
| F03、F04 | [Wiki §10.4](../specs/lucy-20261203-ops-config-assistant-wiki-content-spec.md) 将首次读者约束为所有者预批集合。[C2 §8.4](../specs/lucy-20261203-ops-config-assistant-access-governance-spec.md) 和 [C3 §7.4](../specs/lucy-20261203-ops-config-assistant-credentials-spec.md) 明确关联撤回、私有交接与原题验活 | 补验授权准备、读者上限及安全交付。缺少私有端时在签发前转合法 WebUI |
| F05 | [恢复 D6](../specs/lucy-20261212-instance-consistent-backup-recovery-spec.md) 补跨角色接管、带外基线更新和切换前复核 | 真实进程统一冻结、目标卷在线隔离、旧身份拒绝、新身份与原题正控 |
| F06、F07 | [Wiki 复验](../qa/uat/suites/ops-config-assistant-wiki-content/suite.md) 保留 CAW-09 FAIL，逐项描述其他证据缺口。三个助手子套件补齐 14 个映射，新增职责、指标、恢复三个套件 | 7 套共映射 93 个条目内唯一 SC，计数仅说明文档覆盖。旧结果不改，补验及新增套件均 NOT RUN |
| F08、F10 | [总纲 §9](../specs/lucy-20261203-ops-full-config-assistant-program-spec.md) 与[语义发布](../specs/lucy-20261203-ops-config-assistant-semantic-publish-spec.md) 对齐多步回执、语义采用与原题复问。更正引用、正文和索引的现值，保留历史判定 | 0176 仍有开工前置。0174、0253 在[版本范围单](../releases/v0.45.0-scope.md)单列待核，不改变拉取清单 |

### 交叉复核

独立复核发现，部分冻结未确认就返回可能跳过释放，且全局隔离与局部可用混写。修订后的捕获流程按任务释放已持有的冻结，IR-01 验迟到确认及重试，IR-04／05 分验过期基线、全局拒绝和局部开放。另补 CAC-16 的发送前撤权和 CAW-02／03／14 的初始读者预设换版。以上均待运行验证。

### 独立数据消费反馈

在独立空目录中只给两个 CLI 虚构书店交易和角色范围，未提供产品源文件、客户数据或实际业务权限。两店分别对应第五节两组交易。两次均为独立自然语言计算，不属于产品 MCP 调用、真实权限验证或 UAT。

| 消费 Agent | 单独计算的期望 | 评审采纳与限制 |
|---|---|---|
| Claude Code（本机配置的 DeepSeek-Flash） | 甲店 100 元、3 单，乙店 70 元、1 单 | 保留原始笔数与净额双校验，业务手册更新后须实查。拒绝直接推断接入失败必然是未获授权 |
| Kimi Code CLI | 甲店 100 元、3 单，乙店 70 元、1 单 | 加入恢复后现任人员成功和离职身份拒绝双臂，不承诺未实现的自动通知 |

两者均要求门店人员只获得本店数据。真实补验须以独立身份分别调用，禁止用包含两店数据的合成题回答代替行权限隔离证明。用户提示应说明已知状态与下一步，原因未知时保留原问题和可披露的关联号。
