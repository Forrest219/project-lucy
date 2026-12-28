# REQ-0311：面向普通用户的自助工作台（User Portal）

| 字段 | 值 |
| --- | --- |
| 稳定 ID | `REQ-0311` |
| Jira / 追踪号 | 待分配 |
| 类型 | 需求 |
| 优先级 | `P1`（规划 `v0.46.0`；S3 开发授权已获得） |
| 阶段 | `S4.2` |
| 状态 | `S4.2｜终稿已确权，开发授权已获得。2026-12-24 UAT FAIL（USP-01／USP-15）；≠ 功能合同收口；≠ 可上线` |
| 目标版本 | `v0.46.0` |
| 关联 Spec | [`docs/specs/lucy-20261224-req0311-user-self-service-portal-spec.md`](../../specs/lucy-20261224-req0311-user-self-service-portal-spec.md) |
| 关联 Plan | [`docs/plans/lucy-20261224-req0311-user-self-service-portal-plan.md`](../../plans/lucy-20261224-req0311-user-self-service-portal-plan.md) |
| 关联 UAT 套件 | [`UAT-SUITE-USER-SELF-SERVICE-PORTAL`](../../qa/uat/suites/user-self-service-portal/suite.md) |
| 确权依据 | 2026-12-24 · [S2 终稿确权与导航独立确认记录](../../reviews/2026-12-24-req0311-s2-final-review.md) |
| 最后更新 | 2026-12-28 |

## 来源与背景

任务：成员使用自助门户管理凭证，Owner 按已确认的审计合同追溯绑定、签发与停用的操作者和凭证归属。

证据：[#225](https://github.com/Forrest219/project-lucy/pull/225) 候选 `599be490` 的[首轮记录](https://github.com/Forrest219/project-lucy/blob/bb67894753a267cb0fa407226d67ee235b1d2830/docs/qa/uat/suites/user-self-service-portal/runs/2026-12-24-cursor-req0311-lean-docker/report.md#L19-L36)中，alice 已存在，三个 Owner 探测入口均为 503，其中两个报 `ACCESS_GUARD_SYNC_UNAVAILABLE`，24 条底层事件无停用。[后续修订](https://github.com/Forrest219/project-lucy/commit/bb67894753a267cb0fa407226d67ee235b1d2830)调整 token_id 写入，旧失败不能证明新候选现状。

决定：2026-12-28 委托人确认继续定向复验。先核实约定入口和访问前提，使用干净账号在同一最新候选复验。事件缺失查生成，有事件但不可读查读取。两端都能归因才停止该处返工，不根据探测 URL 新增页面或接口。

## S2 v0.2 确权范围

2026-12-24 委托人确认全部设计取舍，并独立确认 Spec §5 导航清单，未授权开发。以下已确认范围保持不变。个人范围按当前绑定批次和本人自签凭证判定，管理员代签独立管理。失去资格时按既有所有者门禁处理旧凭证，保留纯 MCP 主路径。

## 背景与痛点

Project Lucy 作为围绕 `@kaelio/ktx` 构建的 MCP 服务，目前 WebUI 仅提供面向管理员（`owner`）与运维（`operator`）的控制面后台。普通终端用户无法自行创建或轮换个人 MCP Token，也无法自主查看自身已获授权的数据表/行级策略、可用 MCP 工具范围及个人访问日志，导致：

1. Token 签发、续期与客户端配置分发全部依赖管理员人工代劳与线下转发，运维成本高且存在明文传递泄露风险。
2. 终端用户无法核对自己的有效数据权限与工具调用边界，排障时缺乏透明视角。
3. 终端用户无法查询本人 MCP 调用日志，排查查询报错或被拒原因高度依赖管理员介入。

## 核心方案约束（已确认）

1. **目标版本**：计划在 `v0.46.0` 支持。
2. **账号与 Agent 绑定模型**：由管理员预先在账号管理面绑定，严格遵循 **1 个普通用户账号 ↔ 1 个 Agent（1:1）** 映射关系；不支持用户自助注册、不支持 OIDC 首次登录自动创建 Agent、不支持单用户多 Agent 切换。
3. **角色与隔离边界**：在既有 `owner` / `operator` 之外引入 `member`（普通用户）角色，提供独立隔离的 `/api/me/*` 接口命名空间与 `/me*` 自助工作台页面；普通用户严禁访问 `/api/admin/*` 与任何管理员后台页面，且不可绑定高权限 Agent（控制面写权限、全量宽包或委托链 Agent）。
4. **自助能力范围**：
   - 个人 MCP Token 自助签发、续期、吊销及一次性客户端配置复制/下载。
   - 个人有效数据权限只读查询（连接 → Schema → 数据表、能力及行级策略 `final_rows` 摘要）。
   - 个人有效工具调用权限只读查询（按工具分组展示，排除 `AbsoluteDeny`）。
   - 个人专属访问日志只读查询与筛选（强制锁定 `user_id = bound_agent_id`）。

## 治理状态

- **S3 开发授权已获得**（2026-12-24）。见[S3 开发授权记录](../../reviews/2026-12-24-req0311-s3-auth.md)。
- 实施中；UAT 与 MIP 尚未作为验收跑次完成。≠ 功能合同收口；≠ 可上线。
