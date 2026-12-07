# hph-b3-t8 实现笔记（REQ-0213 SC-06）

| 元数据 | 内容 |
|---|---|
| 文档名称 | hph-b3-t8 实现笔记 |
| 文档类型 | Checklist |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-08 |
| 撰写人 | Claude (Builder) |

- 助手 `UpstreamLaneGate` / `classifyUpstreamLane` / `UPSTREAM_LANE_CAPS` 留在 `mcp-proxy.ts` 并导出。
- Token 键：`Identity.tokenHashPrefix`（缺失时退回 `userId`）。不只按 userId。
- 上限：initialize/catalog 4/8/5000ms；query 2/4/5000ms；read 2/4/5000ms。每 token×lane 独立。
- 挂点：上游转发前获取，内层 try/finally 释放（含读完上游 body）；超时或队列满在 forward 之前返回 HTTP 200 JSON-RPC error，`data.retryable=true`、`retryAfterMs`。现有 busy 响应无 Retry-After 头，故未加。
- 全局 initialize 槽位（20 / 5ms）不变，lane 在其外层。`toolBucketForSc06` 未动。
- 文案「任务较多，请稍后重试。」在本工作树未检索到已登记位置，直接使用该句；请核对。
- 环境：worktree 的 `webui/node_modules` 软链相对路径失效，本地改指主仓库 node_modules（未提交）。
