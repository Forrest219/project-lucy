# REQ-0304 Lucy 能力总览与 Agent 自接入体验 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v1.1 |
| 日期 | 2026-12-22 |
| 稳定 ID | REQ-0304 |
| 目标版本 | `v0.45.0`（2026-12-22 委托人排定） |
| 本次优化计划版本 | `v0.45.0` |
| 优先级 | P1（不入既有核心分母） |
| 架构对齐 | AUTH-01 · AUTH-06 · AR-04 |
| 状态 | S3｜v1.1：随 Spec v1.1 闭合 Gemini 独立终审 6 项阻断（[闭合记录](../reviews/2026-12-22-req0304-gemini-r1-closure.md)）；已获委托人 S3 开发授权（2026-12-22），按 Task 1–4 实施中；不改运行代码；≠ 可上线 |
| 授权边界 | 已获 S2 终稿确权（v1.1）与 S3 开发授权（2026-12-22）；仅限本 Plan Task 1–4 范围（静态页、生成脚本、门禁、核对清单、互链与 UAT 骨架）；不改运行代码、不改 MCP 工具合同、不改权限/审计语义、不新增导航页面；≠ 可上线 |
| 验收 | Spec SC-01–SC-05（门头数字准确含双篡改负例、场景卡步骤真实且不越界、安全叙事不夸大、自接入话术同源可复现、最小验证路径 5 分钟含起止计时口径）；S3 后按本 Plan Task 1–4 执行 |
| 主 Spec | [lucy-20261222-req0304-capability-showcase-and-agent-onboarding-spec.md](../specs/lucy-20261222-req0304-capability-showcase-and-agent-onboarding-spec.md) |
| 关联 | [REQ-0304 需求正文](../backlog/entries/REQ-0304-capability-showcase-and-agent-onboarding.md) · [v0.45.0 范围单](../releases/v0.45.0-scope.md) · REQ-0283（`mcpEndpoint.ts` 同源）· REQ-0252（Tool Registry）· REQ-0214（0.45 视觉统一）· REQ-0261（品牌机制） |

## 目标

以阿里云域名 CLI 能力页为对标，在不改任何运行时行为的前提下，交付一份数字真实、步骤可复现、安全承诺不夸大的 Lucy 能力总览页：量化门头（Tool Registry 派生＋门禁）、4–6 张带风险标注的场景步骤卡（限问数面）、服务端强制口径的四级安全叙事、与 `mcpEndpoint.ts` 同源的 Agent 自接入话术，以及 5 分钟最小验证路径。

## 开工前置

1. **S2 终稿确权**：已完成（2026-12-22；初轮确权后经 Gemini 独立终审复核发现 6 项阻断，已在 Spec/Plan v1.1 全部闭合，结论见 [闭合记录](../reviews/2026-12-22-req0304-gemini-r1-closure.md)；开放问题 6 项全部闭合）。
2. **S3 开发授权**：由委托人另发明示授权；未获授权前禁止改运行代码，仅可文档起草、只读取证与夹具设计。
3. **边界核对**：复核 `webui/server/mcp/tool-registry.ts`（问数面过滤口径、`conditional` 与 `write` 标记）、`webui/src/lib/mcpEndpoint.ts`（`buildMcpConfig`／`buildCodexMcpToml`／`clientServerName`）、07/08/09 spec 与 REQ-0200，确认 D1–D6 不引入第二套口径。
4. **IA 确认**：默认落 `docs/user-guide/` 静态面；若需挂 WebUI 帮助中心/导航，先获委托人针对当次清单的独立明示确认（导航 IA 红线）。

## 实施任务（S3 后执行）

1. **Task 1 — 门头快照与门禁**：实现 `scripts/` 下 manifest 生成脚本——以 `tool-registry.ts` 为唯一真源，过滤 `domain ∈ {data, context}` 且 `toolClass !== "ControlPlane"`，canonical/legacy alias 分列计数，`conditional` 工具计入总数并单列标注；业务 Skill 从根级 `skills/`、知识包从根级 `wiki/` 派生并显式排除 `lucy-ops/`（禁止扫描 `config/wiki/`）；写入 `docs/user-guide/assets/capability-manifest.json`；注册 `lint:capability-manifest`（含 `lucy-ops` 混入硬校验、manifest/HTML 双侧比对）并挂 CI；HTML 模板从快照渲染，禁手抄（SC-01）。
2. **Task 2 — 场景卡与步骤校验**：产出 4–6 张场景卡内容（每卡任务摘要＋编号步骤＋风险标注），工具从问数面 registry 派生白名单解析（canonical 或 alias；`gov_*`／`obs_*` 出现即 fail），风险标注仅只读两类（写态即 fail）；术语 lint（`lint:terminology`）随内容生产跑（SC-02）。版式对标阿里云域名 CLI 能力页、视觉执行 Lucy 现行设计系统（D6），静态页先行落地，精修随 REQ-0214。
3. **Task 3 — 安全叙事对齐**：按 Spec D3 新四级（只读硬锁→鉴权与行列/口径门禁→问询预算与受控续查→审计留痕）逐条与 07/08/09 spec、REQ-0200 及 registry 实查核对，形成核对清单留痕；管理面写操作仅一句边界声明（SC-03）。
4. **Task 4 — 自接入话术同源与最小路径验证**：展示页配置片段直接调用/复用 `mcpEndpoint.ts` 的 `buildMcpConfig`／`buildCodexMcpToml`／`clientServerName(brandSlug)` 与 `MCP_TOKEN_PLACEHOLDER`（Cursor 归入 `generic` 片段），与 REQ-0283 成功页同一函数同源；结构化 diff 校验；Claude Code 与 Cursor（generic 片段）各实测粘贴接入并跑通 `tools/list`；lean Docker demo 栈按 SC-05 起止计时口径实测 5 分钟路径（含纯 MCP）；从 `index.html`/`getting-started.html` 加互链；S3 后立 UAT 套件 `UAT-SUITE-REQ0304-CAPABILITY-SHOWCASE` 骨架并更新三台账（SC-04、SC-05）。

## 验收

- Spec SC-01–SC-05 全部满足：篡改 manifest 或 HTML 任一侧门禁 fail；卡片工具名全部解析到问数面且风险标注只读态；安全叙事无未实现承诺；配置片段与 `mcpEndpoint.ts` 占位输出结构化 diff 为空且双 client 实测接入；5 分钟路径在 lean Docker 复现（按起止计时口径）。
- UAT 只认测试台 INDEX＋runs 落盘证据；话术接入实测与计时证据落盘。

## 完成定义

- Spec 终稿经 S2 确权（v1.1，含 Gemini 独立终审闭合）；获 S3 授权后按 Task 1–4 实现并通过验收。
- 新增脚本/门禁随 CI 生效；UAT 套件 `UAT-SUITE-REQ0304-CAPABILITY-SHOWCASE` 于 S3 后立套件登记 INDEX；跑次报告与脱敏证据落 `docs/qa/uat/`。
- 更新 Spec／Plan／backlog／e2e-ledger 状态；`docs/user-guide/` 既有页仅新增互链，无内容口径改写。

## 风险

- **数字漂移**：工具面随版本演进导致门头失真；Tool Registry 派生＋CI 门禁，杜绝手抄。
- **叙事夸大**：安全故事若承诺超出服务端实现即构成虚假宣传；Task 3 核对清单须逐条留痕。
- **口径分裂**：展示片段与 `mcpEndpoint.ts` 若不同源会互相矛盾；同一函数复用＋结构化 diff 校验。
- **范围蔓延**：挂 WebUI 导航属 IA 变更，易被顺手带入；默认 docs 静态面，越界须独立确认。
- **运维面泄露**：`lucy-ops` 或 `gov_*` 混入门头/卡片/话术；`lint:capability-manifest` 硬校验 fail 兜底（Gemini F-01/F-03 已闭合口径）。
- **品牌回退缺失**：离线 `file://` 打开时品牌占位无回退值；D6 明确默认回退 `lucy`（Gemini F-08 已闭合口径）。

## 浏览器验证

不适用：本条交付物为 `docs/user-guide/` 静态文档面，非 WebUI 应用表面，不新增 WebUI 页面/按钮/导航。若 S2 后将总览页挂入 WebUI 帮助中心或导航，须另立 UI 增量并补齐真实前台浏览器验证＋即时计时（与 API 耗时分列）。
