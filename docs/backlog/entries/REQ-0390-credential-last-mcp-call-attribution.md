# REQ-0390 凭据最近业务使用与前缀碰撞归属

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | REQ-0390 |
| 类型 | 缺陷／增强（问题验证后降级暂缓） |
| 优先级 | P2 |
| 目标版本 | —（0.46.1 待证） · [2027-01-02 规划](../README.md#plan-046-0102) |
| 阶段 | S1｜问题验证待证（v0.2，0198 已合入，重评后继续暂缓），未确权，未授权开发 |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。2027-01-01 委托人授权自 REQ-0378 按 MECE 拆出并由主理人完成问题验证与套件优化。仅文档更新，未授权开发、UAT 或发布。 |

## 来源与背景

- **任务**：治理或运维方在 `/admin/agents/:userId` 查看凭据活跃状态时，希望能看到不与协议握手混淆的“最近业务使用”，且在凭据哈希前缀碰撞时不把同一条调用记录误复制给多张凭据。
- **证据**：2027-01-01 基于主干 `4b583cec1` 在隔离临时项目与 SQLite 审计库调用 `GET /api/admin/agents/u1` 与 `GET /api/admin/tokens` 执行 3 组对照，并核对[术语规范](../../../webui/docs/00-product-terminology-standard.md)与 `docs/req0198-split@cd6e58e45`：
  1. **390-A（已证实，低概率一致性缺陷）**：同用户 `u1` 配置两张同 19 字符前缀凭据（`sha256:123456789012aaaaaaaa`、`...bbbbbbbb`），写入 `15:10 lucy_query` 与 `15:20 tools/list`。`GET /api/admin/agents/u1` 的 `stats` 已正确标记 `credentialMetricsReason: "token_prefix_collision"`（`usedCredentialsLast7d: null`），但同响应 `tokens[]` 与 `GET /api/admin/tokens` 均未检查 `hasUserTokenPrefixCollision(user)`，将相同的 `last_used`/`last_tool`/`last_business_use` 同时复制给了 `tok-a` 和 `tok-b`。随机 SHA-256 48-bit 前缀在单用户 10 张凭据下碰撞概率约 $1.6\times 10^{-13}$，无现场受损记录，属防御性口径一致问题。
  2. **390-B（反证：跨用户已隔离）**：另一用户 `u2` 持有同前缀凭据 `...cccccccc` 且无审计行，`GET /api/admin/tokens` 返回 `undefined`，跨用户不串数据。
  3. **390-C（反证：协议更新 `last_used` 系既有合同设计；差异在页面漏显 `last_business_use`）**：核对[术语规范 L621–622](../../../webui/docs/00-product-terminology-standard.md)，「最近 MCP 访问（`last_used`）」明确定义为全历史最后一条 `access_log`（含协议请求），「最近业务使用（`last_business_use`）」才是默认用量业务调用。实测 `GET /api/admin/tokens` 已正确返回 `last_business_use: 15:10` 与 `last_used: 15:20 (tools/list)`；仅 `AgentDetail.tsx:1650` 尚未展示 `last_business_use`。此外，REQ-0198 v1.7（`docs/req0198-split`）E6、E30–32 已承接将硬编码「最近 MCP 访问」改为协议中性「最近访问」及协议标签，且 `channel` 列尚未合入主干。
- **重评决定**：2027-01-01 委托人指定 REQ-0198 合入后重评。PR #369 已合入（`d870590c3`）。在 `551a4ee47` 静态复核，`Tokens.tsx:365–366,491–493` 已区分最近业务使用与最近访问，`AgentDetail.tsx:1698–1699` 仍仅显示最近访问，`agents.ts:728–736` 与 `tokens.ts:702–712` 仍按前缀取值。保留两个剩余场景，复用凭据页核查活跃度。未新增现场阻断证据，继续 S1/P2 暂缓，出现真实归属争议或清理误判再评估。未运行 UAT，未获开发授权。

## 任务与依据

- 承接 [REQ-0378](REQ-0378-webui-mcp-tool-names.md) 拆分出的凭据活跃度展示与归属一致性问题；与 [REQ-0198](REQ-0198-governed-semantic-data-api.md) 分工：协议标签与协议中性「最近访问」归 0198，本条仅关注碰撞归属守卫与 Agent 详情展示既有「最近业务使用」。
- 依据：[愿景](../../governance/vision.md) §1、§5、§6，[治理面](../../roadmap/lucy-20261209-governance-plane-unified-architecture.md) §2，[术语规范](../../../webui/docs/00-product-terminology-standard.md) L621–622。

## 期望方向（非实现承诺）

- `agents.ts` 与 `tokens.ts` 在同用户存在 `token_prefix_collision` 时，碰撞凭据行不返回推断的 `last_used`/`last_tool`/`last_business_use`，界面明示“无法区分凭据”。
- Agent 详情复用既有 `getLastBusinessUseMap` 展示「最近业务使用」，与「最近访问 / 最近 MCP 访问」并列，不新造第二套统计定义。

## 非目标与边界

不接管 REQ-0198 的 `channel` 列、协议标签与「最近访问」文案改造；不新增凭据存储；不涉及工具名称统一与历史检索（归 REQ-0378）。

## 关联

[常青需求池](../README.md) · [Spec](../../specs/lucy-20270101-credential-last-mcp-call-attribution-spec.md) · [Plan](../../plans/lucy-20270101-credential-last-mcp-call-attribution-plan.md) · [REQ-0378](REQ-0378-webui-mcp-tool-names.md)
