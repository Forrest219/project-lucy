# REQ-0290：角色化首问引导与可执行问数建议

| 字段 | 内容 |
|---|---|
| 稳定 ID | `REQ-0290` |
| 类型 | 需求 |
| 优先级 | `P1`（候选；目标版本待排期；不入既有核心分母） |
| 漏斗阶段 | `S3｜`（以 Spec 头部为唯一事实源） |
| 目标版本 | —（待排期） |
| 关联 Spec | [Spec](../../specs/lucy-20261218-role-aware-first-question-guidance-spec.md)（v1.0） |
| 关联 Plan | [Plan](../../plans/lucy-20261218-role-aware-first-question-guidance-plan.md)（v1.0） |
| UAT 套件 | [`UAT-SUITE-ROLE-AWARE-FIRST-QUESTION-GUIDANCE`](../../qa/uat/suites/first-question-guidance/suite.md) · **NOT RUN** |
| 前置依赖 | `REQ-0252`（工具注册表／双 Profile 命名派生）· `REQ-0259`／`REQ-0284`（失败信封唯一生产者）· 既有 `lucy_catalog`／skills／metrics 可见性过滤 |
| 评审记录 | [2026-12-18 Kimi Code 独立评审 R1](../../reviews/2026-12-18-req0290-spec-kimicode-review-r1.md)（CHANGES REQUESTED；已按 P1/P2 修订至 v0.2-draft）；v1.0 终稿已确权并获运行代码开发授权（S3，2026-12-18 委托人明示，无需 Codex CLI） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。已登记并完成 Spec／Plan／测试台套件起草、终稿确权（S2）与运行代码开发授权（S3，2026-12-18 委托人明示，无需 Codex CLI）；§8 开放问题已按推荐答案裁定；按子合同 A／B 两波实施；UAT 未执行；≠ 可上线 |

## 来源与背景

- 提出日期 / 来源：2026-12-18，委托人在 project-lucy 会话中提出「当前很多用户连接了 Lucy 的 MCP 之后，并不知道该如何使用」，并要求先做服务端方向第一项（角色化首问引导）。
- 痛点：连接成功只解决「通道」，用户在三个时刻仍卡住：
  1. **首问前**：不知道实例里有什么数据、自己能看哪些、从哪个问题开始；
  2. **首问中**：不知道怎么说才查得到（时间范围、指标口径、跨表来源怎么选）；
  3. **问砸后**：空结果、无权限、选表歧义、缺口径时，不知道下一步怎么改问法。
- 现有能力与缺口：
  - `initialize` instructions（`webui/config/data-qa-instructions.md` + role-aware 动态生成）是给模型的问数规则，不是给用户的能力清单／可复制问法。
  - `lucy-connect`（`REQ-0254`）止于「接入 + 首次问数验证」；`REQ-0283` 只交付客户端配置；HelpCenter／`docs/user-guide` 依赖 WebUI 登录，纯 MCP 问数方没有 WebUI 账号。
  - MCP Proxy 已有 `prompts/list`、`resources/list` 通道，尚未用于问数引导。
  - 失败信封与空结果 `next_step` 已有结构化基础，但各类别「用户可执行的下一步」不完整。
- 受影响画像（详见 Spec §2）：问数方 `↑`；治理方／运维方／管理层 `＝`。

### 2026-12-29 · Comate 问询 20525 补证

- 任务：渠道标识筛选连续返回空结果后，用户需要知道下一步如何核对字段（LUCY-055）。
- 证据：客户端报告通用建议提及公司和产品线。服务端核实在同一映射表按相同词查内部名得 0 行、外部名得 41 行。原始建议是否每次可见仍待核实，见 [REQ-0356](REQ-0356-empty-result-field-guidance.md)。
- 决定：转向 [REQ-0356](REQ-0356-empty-result-field-guidance.md) 跟踪仅按可见字段提示维度的增量。原条目保留分类、无记录披露与合法恢复路径，未改变既有验收范围。

## 期望方向（非实现承诺）

1. **角色化可问清单（Starter Questions）**：按当前 Token／Role／Agent 实际可见范围，基于已治理元数据动态生成 1–5 条可直接复制的示例问法（带来源依据），不手写静态「问题大全」，不泄露不可见对象，遵守 ACL 与行权限。
2. **复用现有交付通道**：经 `initialize` 动态 role-aware instructions、`lucy_catalog` 增量字段、MCP `prompts/list`／`prompts/get` 下发；不新增第二套查询接口或权限模型，不在 instructions 复制第二份规则正文。
3. **首会话引导**：用户以寒暄或模糊需求开场时，模型先给简短角色化引导与可复制示例，再进入正常问数；首个发言已是具体数据问题时走最短路径，不插播、不增加往返。
4. **拒绝／空结果的可执行下一步**：对无权限、来源歧义、缺口径、参数用法、空结果、上游失败给出分类说明 + 可复制下一步；沿用既有失败信封唯一生产者；符合「第一性原理：主路径可用性优先」。
5. **覆盖纯 MCP 部署实况**：无 WebUI 账号、无本机 Skill 安装能力的客户端也可获得引导；不依赖特定客户端 UI 能力。
6. **可验证出口方向**（留待 Spec 细化）：`lean` 夹具档、复用隔离栈 named volume；多权限角色验证示例不越权、可见范围与 `lucy_catalog` 一致；`mip local` 对照；约束触发与合法用户仍可用成对验收。

## 非目标与边界

- 不开发新问答界面；不增删改一级分组、二级菜单项或页内分页 Tab。
- 不新增查询 API／不绕过 ACL、行权限、问数预算；不修改 KTX 源码。
- 不维护手写静态「业务问题大全」或第二份业务口径／目录副本。
- 不替代接入安装（`REQ-0254`）与配置交付（`REQ-0283`），不替代失败信封生产者（`REQ-0259`／`REQ-0284`）。
- 不做移动端／窄屏；不默认关心 Helm／K8s 客户拓扑或发布取证。

## 开放问题

全部开放问题已于 2026-12-18 按推荐答案由委托人明示终稿确权（无需 Codex CLI），裁定见 [Spec §8](../../specs/lucy-20261218-role-aware-first-question-guidance-spec.md#8-开放问题裁定2026-12-18-终稿确权)：模型无状态自判；starter 来源优先级与预算（≤5 条／单条 ≤120 字符／小节 ≤600 字符／保持 1 秒决策线）；固定 Prompt 保留名（`data_starter_questions`／`lucy_starter_questions`）；下一步优先复用既有信封字段；不内置效果度量；子合同 A／B 分两波实施分列判定。

## 关联

- 常青需求池：[`docs/backlog/README.md`](../README.md)
- 相关需求：[REQ-0254](REQ-0254-lucy-connect-skill-onboarding.md) · [REQ-0283](REQ-0283-token-mcp-config-download.md) · [REQ-0259](../specs/lucy-20261212-inquiry-failure-feedback-spec.md) · [REQ-0284](REQ-0284-orderby-dimension-alias-and-error-envelope-consistency.md)
- 相关事实源：`webui/config/data-qa-instructions.md` · `webui/docs/07-mcp-auth-proxy-spec.md` §4.4 · `docs/governance/DEVELOPMENT.md`（第一性原理、画像、MIP、三台账）
- 配对 Spec / Plan：[Spec](../../specs/lucy-20261218-role-aware-first-question-guidance-spec.md) · [Plan](../../plans/lucy-20261218-role-aware-first-question-guidance-plan.md)
