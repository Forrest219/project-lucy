# REQ-0155 授权保存后失效访问关系图前端查询缓存

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池条目 |
| 稳定 ID | `REQ-0155` |
| 类型 | 需求 |
| 优先级 | P2（不入既有核心分母） |
| 目标版本 | — |
| 授权边界 | 2026-12-01 REQ-0154 修复轮审阅结论（P2-3）登记为 follow-up。仅入池登记；起草／确权／开发授权均未获得 |

## 来源与背景

REQ-0154（访问关系图进入性能）为暖进入引入前端 `staleTime: 60_000`（`webui/src/pages/admin/AccessMap.tsx`）。后端已通过缓存键授权身份摘要实现"授权变更 → 新键 → 立即重建"，但前端在本仓库**没有**在授权保存 mutation 成功后 `invalidateQueries({ queryKey: ["admin-access-map"] })`。管理员改完 Agent／Role 授权后 60s 内切回访问关系图，前端不发请求，仍显示旧图。

Spec v1.0 已把"≤60s 旧快照＋TTL 上限＋resident-line 快照披露"冻结为可接受行为，故该体验缺口不阻塞 REQ-0154 收口；本条把它做成显式改进项。

## 期望方向

- 授权保存入口（Agent／Role 写路径 mutation 成功回调）顺带 `invalidateQueries({ queryKey: ["admin-access-map"] })`。
- 不放宽 REQ-0154 的 TTL 上限；不改缓存键结构；不改桑基语义。

## 边界与关联

- 不在本条内改 REQ-0154 已冻结的合同（TTL≤60s、键结构、pathRefs 删除层位）。
- [常青需求池](../README.md)
- 关联：[REQ-0154](REQ-0154-access-map-enter-perf.md)
