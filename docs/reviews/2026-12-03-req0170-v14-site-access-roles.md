# REQ-0170 v1.4 — 站点角色／授权角色收尾

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-03 |
| 授权 | 委托人确认收尾升级 Spec：二分命名、Admin WebUI-only、Platform Explorer、并集与互斥 |
| 结论 | **S2｜终稿已确权（v1.4）**。待开发授权。≠ UAT PASS；≠ 可上线 |

## 相对 v1.3 的合同变更

| 项 | v1.3 | v1.4 |
|---|---|---|
| 命名 | 企业三档 | **站点角色** vs **授权角色** |
| Admin MCP | `admin_principal_id` 专用通道 | **废止**；Admin 仅 WebUI |
| 全库感知 | 绑定领取 | **Platform Explorer** 授权角色，可多 Agent |
| Agent 绑 Role | 隐含 | 数据面 **并集**；与 `allow.ops` **互斥** |
| SC／UAT | SC-01–20、admin_bound MIP | SC-01–18；MIP 去掉 admin_bound |

## 非变更

- 三站点取值仍为 Admin／Ops／Explorer。
- REQ-0161 工具接通独立合同。
- 不改运行代码直至开发授权。
