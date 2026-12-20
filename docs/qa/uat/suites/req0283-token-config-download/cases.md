# UAT-SUITE-REQ0283-TOKEN-CONFIG-DOWNLOAD 用例清单

本套件覆盖 `REQ-0283`（Spec v1.3）SC-01–SC-06，当前状态：**PASS WITH FINDINGS**（[2026-12-18 跑次](runs/2026-12-18-mavis-req0283-token-config-download.md)）。

| 用例 ID | 映射 SC | 验收面 | 核心断言（可证伪） |
|---|---|---|---|
| `TCD-R0` | 前置 | docker / webui | 冻结候选代码提交 `3adb0ae9` 与镜像 `project-lucy:req0283-lean` digest；`/api/health` `gitSha=3adb0ae9…`、`gitDirty=false`；隔离项目 `lucy-req0283-lean`、端口 `55183`／`57883`、Chrome `159.0.8154.107` 真实前台 1440×900；跑后 `down` 保留卷。 |
| `TCD-01` | SC-01 | webui / unit | 成功页在片段可用时渲染 `data-testid="snippet-download-button"`、文案「下载配置文件」、与「复制当前配置」同为 secondary；页脚唯一 primary 为「我已保存，关闭」。 |
| `TCD-02` | SC-02 | webui / unit | 文件名＝`{productSlug}-token-{agentId}-{yyyyMMdd-HHmmss}.txt`（产品名取 branding `productTitle` 并安全化、扩展名恒 `.txt`）；下载正文与当前 Tab `snippet-active` 预览及复制内容逐字符一致；切换 Tab 后正文变、同次签发文件名不变。 |
| `TCD-03` | SC-03 | webui / unit | MCP Endpoint 不可用分支（含 `LUCY_PUBLIC_MCP_URL=not-a-url` 真实栈）不渲染片段区，从而不渲染下载按钮；仅明文 Token＋诊断可见。 |
| `TCD-04` | SC-04 | webui / unit | 「复制当前配置」主路径回归：`new-token.test.tsx` 全量通过；真实浏览器复制写入剪贴板正文＝当前预览，Toast「客户端配置已复制」。 |
| `TCD-05` | SC-05 | webui（真实前台） | 在 `/admin/agents/demo_agent/tokens/new` 与 `/admin/tokens/new` 覆盖 E1–E12（configured／unavailable／fallback 三阶段）；前台分列计时与同窗口 API 耗时；下载手势收到 `download` 事件、文件名／正文／成功 Toast 正确。 |
| `TCD-06` | SC-05 失败分支 | webui / unit | 下载失败（Blob／object URL 抛错或返回 `ok=false`）弹引导改用「复制当前配置」的失败 Toast，不静默失败、不弹成功 Toast，复制仍可用。 |
| `TCD-07` | SC-06 | static gate | `lint:spec-docs`、`lint:e2e-ledger`、`lint:uat-verdict`、`pm:gaps:check` 与 WebUI `lint:terminology`／`lint:ia-boundary`／`lint:url-driven-input`／`lint:copy-surfaces`／`lint:button-feedback`／`lint:design-system`、`typecheck`、`build` 对改动面 0 新增违规。 |
