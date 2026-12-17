# REQ-0283 S3 开发授权记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0283 Token 签发成功页 MCP 配置文件下载 S3 开发授权记录 |
| 文档类型 | Review（开发授权记录；非功能合同收口、非上线放行） |
| 版本 | v1.0 |
| 授权日期 | 2026-12-14 |
| 委托人 | xingchen |
| 授权对象 | [REQ-0283 Spec](../specs/lucy-20261214-token-mcp-config-download-spec.md) · [Plan](../plans/lucy-20261214-token-mcp-config-download-plan.md) · [S2 终稿确权](2026-12-14-req0283-s2-final-confirmation.md) |
| 目标 | 按 Spec／Plan 修改 WebUI 运行代码与单测，完成 SC-01–SC-04（及可选 SC-05），推进功能合同收口；**收口不表示可上线** |

## 1. 授权内容

2026-12-14 委托人明示「批准定稿，启动开发」，授权 `REQ-0283` 进入 **S3｜开发中**，允许：

1. 按 Spec／Plan 修改 `NewToken` 及相关纯函数／单测；
2. 使用 Docker lean 夹具做可选浏览器冒烟；
3. 以组件单测为主证据推进后续收口（独立 UAT 套件非本条硬前置）。

## 2. 范围

- 仅 Token 签发成功页下载配置文件 UX；
- 不改 Token API、MCP Proxy、导航 IA、Onboarding／Connections 下载面。
- 2026-12-17 仅改挂 `v0.44.0` 与稳定 ID。历史开发授权保留，但不表示代码已合入 `main`。后续合入须从最新 `origin/main` 开短分支，不得整支回并已封存的 `lucy-v0.43`。

## 3. 签署

| 角色 | 身份 | 日期 | 说明 |
|---|---|---|---|
| 委托人（终稿＋开发授权） | xingchen | 2026-12-14 | 明示「批准定稿，启动开发」 |
