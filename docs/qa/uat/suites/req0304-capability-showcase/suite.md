# UAT-SUITE-REQ0304-CAPABILITY-SHOWCASE｜Lucy 能力总览与 Agent 自接入体验

> 套件状态：**NOT RUN**（S3｜v1.1，仅本地自动化门禁与单测覆盖，实机 Docker/客户端 UAT 未执行；≠ 可上线）
> 关联需求：`REQ-0304`（目标版本：`v0.45.0`）
> 关联文档：
> - Spec: `docs/specs/lucy-20261222-req0304-capability-showcase-and-agent-onboarding-spec.md`
> - Plan: `docs/plans/lucy-20261222-req0304-capability-showcase-and-agent-onboarding-plan.md`
> - 安全叙事逐条对齐核查：`docs/reviews/2026-12-22-req0304-security-narrative-alignment.md`
> - 验收用例明细：`docs/qa/uat/suites/req0304-capability-showcase/cases.md`

## 1. 套件范围与目标

验证 `REQ-0304` 交付的静态能力总览与 Agent 自接入体验页面（`docs/user-guide/capabilities.html`）、事实源清单（`docs/user-guide/assets/capability-manifest.json`）及漂移门禁（`scripts/gates/capability-manifest.mjs`）满足 `SC-01`–`SC-05` 的验收条件：

1. **事实源零漂移（SC-01）**：清单与页面中的工具数、别名数、条件暴露数、Skill 包数、Wiki 包数及 5 个场景卡片均由代码库真源脚本派生，篡改清单或页面任一侧即触发门禁失败。
2. **能力总览可读性与零编造（SC-02）**：页面复用 `user-guide.css` 视觉体系，离线 `file://` 与本地静态 HTTP 预览（`docs/user-guide/capabilities.html`；本条不改 WebUI 运行代码，不走 `/api/help/guide/*` 白名单）双模式下品牌占位符、翻译防护（`translate="no"` / `class="notranslate"`）与风险标签（仅 `只读（元数据）` / `只读（数据行）`，且 `data_schema_get` / `data_query_explain` 标为 `只读（元数据）`）正确渲染。
3. **四层服务端强制安全叙事一致（SC-03）**：页面 L1–L4 安全护栏与 `gov_*` 1 句控制面边界与 `07/08/09` 规范及 `tool-registry.ts` 一致，不夸大未实现能力，不向查询态用户暴露 `lucy-ops`、具体 `gov_*`/`obs_*` 工具名或写操作标签。
4. **Agent 自接入同源性（SC-04）**：页面 4 个客户端 Tab（`hermes` / `claude-code` / `codex` / `generic`，含 Cursor 说明）生成的接入片段与 `webui/src/lib/mcpEndpoint.ts` 严格结构一致；**Claude Code 与 Cursor（`generic` 片段）双客户端**实机粘贴接入并跑通 `tools/list`。
5. **5 分钟最小验证路径与静态互链（SC-05）**：在 lean Docker demo 栈（`demo-mysql`）上，自 `/api/health` 返回 200 后执行首个接入动作起、至首条 demo `lucy_query` 返回结果止 ≤ 5 分钟（不含镜像构建与代码检出，含纯 MCP 路径）；同时验证 `index.html`、`getting-started.html` 与 `capabilities.html` 间静态互链无断链、无无关正文改写。

## 2. 运行环境与前置条件

- **服务形态**：Docker lean（`demo-mysql`）＋本地浏览器打开 `docs/user-guide/capabilities.html`（离线 `file://` 与本地静态 HTTP 预览对照，不改 WebUI 运行代码）
- **实机客户端**：**Claude Code** 与 **Cursor**（使用 `generic` HTTP 片段）双客户端各完成粘贴配置与 `tools/list` 握手
- **UAT-MIP 豁免说明（`mip: exempt`）**：REQ-0304 仅涉及静态能力总览页、CI 事实源漂移门禁与 Agent 自接入配置片段同源性，未改动 MCP 问询执行算法、ACL 或审计运行代码；按分级验收规则免独立 UAT-MIP。

## 3. 执行与收口规则

- 必须先执行 `UAT-CAP-R0`（本地门禁与同源单测基线），再执行 `UAT-CAP-01`–`UAT-CAP-05` 实机浏览器与客户端验证。
- 实机验证未完成前，本套件状态保持 **NOT RUN**，不得在 `INDEX.md` 或 `e2e-ledger.md` 标记 `PASS`。
