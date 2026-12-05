# 2026-12-05 Cursor — REQ-0170 W-A（同候选隔离栈）

| 元数据 | 内容 |
|---|---|
| Suite / REQ | `UAT-SUITE-ENTERPRISE-AOC-ROLES` / **REQ-0170** |
| 范围 | W-A：AOC-01／02／SC-11／SC-18a；同候选 [isolate-r0](2026-12-05-cursor-aoc-isolate-r0.md) |
| 环境 | `http://127.0.0.1:55181`；真实前台 Chrome；登录 `aoc_owner` |
| 总判定 | **W-A 本波 PASS**。整套仍 **NOT PASS**（W-B／W-C 未跑）。开发台仍 S4。≠ 功能合同收口；≠ 可上线 |

## 用例

| 用例 | 结果 | 证据 |
|---|---|---|
| AOC-R0 | **PASS** | 见 [isolate-r0](2026-12-05-cursor-aoc-isolate-r0.md) |
| AOC-01 | **PASS** | `/admin/accounts`：站点角色 vs 授权角色对照；Admin／Ops；Explorer 通常无登录；全启用表在授权角色说明；Consumer 弃用；当前 **Admin（所有者）**。[截图](../2026-12-05-cursor-aoc-isolate-r0/evidence/aoc01-accounts.png) |
| AOC-02 | **PASS** | `/admin/roles/new` 用途说明：本页＝授权角色；不可勾站点三档；Explorer／全启用表说明齐全。[截图](../2026-12-05-cursor-aoc-isolate-r0/evidence/aoc02-role-wizard.png) |
| SC-11（AOC-01 臂） | **PASS** | 「帮助：站点角色 vs 授权角色」→ `/help?section=site-role-vs-access-role`（手册可达） |
| AOC-08／SC-18a | **PASS** | API 仍返回机器枚举 `owner`／`operator`；UI 显示名 Admin（所有者）／Ops（运维）；未改错误码面 |

## 计时（观察窗）

| 证据项 | 模式 | 浏览器 | API |
|---|---|---|---|
| 登录账户页对照表可见 | 前台 | SPA 进页后即时可见（未做冷 p95） | 未单独采样（术语可见性） |
| 新建 Role 用途说明可见 | 前台 | 进 `/admin/roles/new` 后即时可见 | 未单独采样 |

## 未执行

- W-B／W-C 全部；AOC-03+  
- open 模式（W-C）  
- LCR 同候选指针（W-B AOC-06／18）

## 判定

W-A 必做子项本候选通过。整套不得因本波主张 PASS。
