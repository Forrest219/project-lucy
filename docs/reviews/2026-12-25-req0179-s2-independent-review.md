# REQ-0179 MCP initialize 注入 Current Identity — S2 独立终审记录

| 字段 | 内容 |
|---|---|
| 评审日期 | 2026-12-25 |
| 评审对象 | [REQ-0179 Spec v0.4](../specs/lucy-20261203-mcp-initialize-current-identity-spec.md) · [Plan v0.4](../plans/lucy-20261203-mcp-initialize-current-identity-plan.md) · [Backlog Entry](../backlog/entries/REQ-0179-mcp-initialize-current-identity.md) |
| 基线锚点 | `main @ 2a8feae9` (`webui/server/proxy/mcp-proxy.ts` L4367/L4372/L4455/L4503/L4643/L14333–14340, `webui/server/proxy/identity.ts` L106) · 对齐 `REQ-0262 v0.4 (S2)` |
| 评审结论 | **PASS WITH MINOR → READY（已全部收口至 v0.4 S2 终稿；未授予 S3 开发授权）** |
| 剩余 Major 阻塞 | 无（0 项） |

## 核对结论

1. **标题锚点与源码现状一致**：已将历史旧标题校准为 `main @ 2a8feae9` `mcp-proxy.ts` L4372 (`buildBasicInstructions`) 与 L4643 (`buildRoleAwareInstructionsUntimed`) 实值 `# MCP Gateway Data QA Runtime Instructions`，并与 `REQ-0262 v0.4` 对齐。
2. **双路径延迟与身份来源边界清晰**：核对 `decideInitializeInstructions`（1s 超时预算、`INSTRUCTIONS_WORK_MAX_CONCURRENT = 20`）及 `integration` 静态直通路径（L14333–14340）；确认 `Identity`（`identity.ts:106`）携带 `userId`/`tokenLabel`/`tokenHashPrefix`/`workloadClass`，而 `displayName`/`roles`/`roles[id].description` 来自 30s TTL 缓存 `AccessConfig`。
3. **非 0182 子波独立边界**：清晰维持 `REQ-0179` 独立于 `REQ-0182` 完整配置助手伞形的归属，不混算为 0182 四子波之一。

## Minor 项收口记录

1. **确定性插入回退位置**：Spec v0.4 明确当 `## Visible Scope` 段落缺失时，将 `Current Identity` 确定性插入在 `# MCP Gateway Data QA Runtime Instructions` 标题之后、首个 `## ` 二级标题之前。
2. **`basic`／`integration_static` 非阻塞快照读**：Spec v0.4 明确这两条低延迟路径仅允许读取内存缓存快照（禁止触发磁盘/异步阻塞 I/O 或占用并发槽位）。
3. **单行清洗防注入**：Spec v0.4 要求对 `displayName` 与 `role.description` 执行单行清洗（折叠/移除换行与控制字符），防止破坏 Markdown 标题层级或注入伪指令段落。
4. **禁止无界缓存**：Spec v0.4 显式禁止按 `agentId` 维护无界 `Map<agentId, string>` 拼接缓存，防范多 Agent 场景内存泄漏。
