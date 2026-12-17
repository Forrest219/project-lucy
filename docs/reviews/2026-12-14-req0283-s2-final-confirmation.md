# REQ-0283 S2 终稿确权记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0283 Token 签发成功页 MCP 配置文件下载 S2 终稿确权记录 |
| 文档类型 | Review（终稿确权记录，非收口记录、非开发授权） |
| 版本 | v1.0 |
| 确权日期 | 2026-12-14 |
| 委托人 | xingchen |
| 确权对象 | [REQ-0283 Spec v0.2-draft→v1.0](../specs/lucy-20261214-token-mcp-config-download-spec.md) · [Plan](../plans/lucy-20261214-token-mcp-config-download-plan.md) |
| 效力 | **终稿已确权（S2）**；本记录**不自行构成**开发授权 |

## 1. 确权范围

委托人确认以下合同可作为实施依据：

1. Token 签发成功且 MCP Endpoint 可用时，提供「下载配置文件」次按钮；
2. 文件名＝`{branding.productTitle 安全化}-token-{agentId}-{yyyyMMdd-HHmmss}.txt`；
3. 扩展名统一 `.txt`；正文与当前客户端 Tab 预览／复制同源；
4. 不改 Token API、导航 IA、MCP 片段 schema；复制主路径保留。

开放裁定项：O1／O3 已关闭；O2（Onboarding 下载）默认不做；O4 时间戳用浏览器本地墙钟。

## 2. 边界

- 本记录是**终稿确权**，不是开发授权，也不是功能合同收口／可上线。
- 改运行代码须另有 S3 开发授权口令。
- 2026-12-17 仅把本条目标版本改挂 `v0.44.0`，并把稳定 ID 由旧稿 `REQ-0252` 改为 `REQ-0283`。本次不重新确权，也不把旧授权扩大为合并旧 PR。
