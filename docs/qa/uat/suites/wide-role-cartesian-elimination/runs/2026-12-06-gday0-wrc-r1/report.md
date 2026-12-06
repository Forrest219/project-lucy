# WRC r1 — 宽 Role 写路径复验（WAL 权威最终候选）

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-06 |
| 候选 | `lucy-v0.40@750f43bc`（`gitDirty=false`）；镜像 `sha256:503b3fc8…`（arm64） |
| 环境 | 隔离 `lucy-gday0`（split WAL 权威）；WebUI `:55178`／MCP `:57883`；2C/4Gi；target-3m 全夹具 |
| WAL 权威 | migration `completed`（sourceDigest `62adbcb1…`）；roles=203／agents=500／tokens=1500；policyRev=2 |
| 结果 | **WRC-R0 PASS；WRC-01 服务端写路径复现 `rss-replace` 替换（请求丢失）；浏览器臂 BLOCKED**；WRC-02–07 前置依赖未满足（写路径失败）→ **NOT PASS** |

## 取证

| 分项 | 实测 |
|---|---|
| WRC-R0 水位 | `check-uat-scale-baseline --profile target-3m` 退出码 0（[evidence](evidence/scale-baseline-check.log)）；`uat_role_wide_3k` 存在 2800 张 enabled 表、其中 200 张共享 1 条内联谓词（`field:c0 op:eq value:1`，`row_access: scoped`）；catalog_bound／small 对照角色齐全 |
| WRC-01 浏览器臂 | 无真实前台 Chrome（本次无浏览器）→ **BLOCKED**；按约束不得以 API 替代主张 PASS |
| WRC-01 服务端写路径 | `PATCH /api/admin/agents/uat_agent_001`（dryRun，roles→`["uat_role_wide_3k"]`）→ **http=000 两次稳定复现**；supervisor 日志 `stopping lucy-control-plane (rss-replace)` → `spawned generation 9 (backoff)`；请求在替换窗口内丢失 |
| 对照组（规模归因） | 同端点同 body 换 `["uat_role_small"]`（20 表）→ **http=200**，diff 正常返回（[evidence](evidence/small-role-dryrun-200.json)）；证明写路径本身可用，失败为宽 Role 规模触发 |
| 零写入确认 | `agents` 表 `uat_agent_001` bindings 仍 `role: uat_role_001`；policy_revisions 仅 token 签发（rev=2，`29f7c80c…`）；无宽 Role 绑定残留 |

## 判定与归因

- `rss-replace` 是 REQ-0143 看门狗的设计内行为（control-plane RSS 超预算即替换防拖死），**但替换窗口吞掉并发写请求**，用户可见为请求丢失（http=000）。
- 与既有台账一致：INDEX CDP-08「宽 Role 预览触发替换」、WRC-01「宽 Role 预览复现控制面替换」为同一缺陷面；**在 WAL 权威最终候选（`750f43bc`）上未修复**。
- 规模门限：2C/4Gi 下 2800 表宽 Role 的绑定写触发；20 表小 Role 不触发。WRC 需要的「≥20 Agent 绑定 wide_3k」夹具因写路径失败**无法挂载**，WRC-02–07 前置依赖未满足。
- ≠ 功能合同收口；≠ UAT PASS；≠ 可上线。

## 边界

- 本跑次为最终候选上的服务端写路径复验；修复（降低宽 Role 写路径 RSS 峰值或替换窗口内请求保活）后需重跑 WRC-01–07 全套。
- 浏览器臂（WRC-01/WRC-05/WRC-07 前台）须真实 Chrome 1920×1080＋即时计时，另行跑次。
