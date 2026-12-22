# 加工空间与看板托管 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施 Plan / v0.3-draft |
| 日期 | 2026-12-22 |
| 稳定 ID | REQ-0304 |
| 架构对齐 | MCP §6.1 · MCP §6.3 · MCP §6.5 · AUTH-02 · AUTH-06 · AUTH-07 · AUTH-08 · AR-04 |
| 状态 | S1｜v0.3-draft 草案，待评审；终稿未确权，未获运行代码开发授权，未执行 UAT |
| 授权边界 | 仅文档。获得终稿确权和开发授权前，不修改运行代码、不改导航、不执行 UAT |
| 开发手册 | [逐 PR 的文件、接口、测试和命令](../design/design-2026-12-22-agent-workspace-dev-handbook.md)。与 Spec 不一致时以 Spec 为准 |
| 验收 | [Spec](../specs/lucy-20261222-agent-workspace-and-dashboard-hosting-spec.md) SC-01–SC-28，全部未执行 |

## 目标

按配对 Spec 和[架构方案](../design/design-2026-12-22-agent-workspace-and-dashboard-hosting.md)，交付 Lucy 侧入口与授权、后台服务 `lucy-workspace`、看板查看页和 Compose 部署。

验收按三种使用方式组织。先在不安装扩展的环境验证纯 MCP 问数（SC-27），再用同一套后台分别验证仅加工和可发布角色（SC-01–03），最后逐个停止扩展依赖，复核问数、治理与健康检查（SC-26）。角色组合共用部署，不要求拆成两个服务。

工作量和排期由 Lucy 开发评估，本 Plan 不给工期。

## 开工前置

1. 委托人裁定架构方案 §8 的 C1–C5，并登记到 ADJ 台账。
2. Spec 完成独立终审并终稿确权，另获开发授权。
3. 需求编号已于 2026-12-22 顺延为 `REQ-0304`（`REQ-0299`–`REQ-0303` 被在途 PR #191／#192 占用）；合入前若再次冲突按序顺延并同步索引；需求池登记完成。
4. 确定后台服务的运维负责人。
5. 从最新 `origin/main` 建独立 worktree 和短分支。

## 分支与提交

主分支名 `feat/req0304-agent-workspace-dashboards`。整个功能由 `LUCY_WORKSPACE_ENABLED` 控制，默认关闭，因此可以拆成多个 PR 依次合入 `main`，每个 PR 单独通过四项必检。

| PR | 内容 | 依赖 | 覆盖 |
|---|---|---|---|
| 1 | 合同：工具 Schema、错误码、签名格式、术语登记 | — | 合同测试 |
| 2 | 后台服务骨架：控制库迁移、空间创建、账号隔离、SQL 执行器 | 1 | SC-08、SC-09、SC-10 |
| 3 | 同步与视图：数据集、草稿、试跑、发布、版本 | 2 | SC-05、SC-06、SC-07、SC-11、SC-12、SC-13 |
| 4 | Lucy 授权与转发：角色字段、授权结论、代理分支 | 1 | SC-01 至 SC-04、SC-27 |
| 5 | 看板：上传、修订、快照、更新、审批 | 3 | SC-14、SC-17、SC-18、SC-19、SC-25 |
| 6 | 查看：查看人身份、列表页、外壳页、隔离响应头、角色详情授权区 | 4、5 | SC-20 至 SC-24 |
| 7 | 部署与定时：Compose、Kestra 流程、通知、备份恢复手册 | 5 | SC-15、SC-16、SC-26、SC-28 |
| 8 | 使用说明 Skill、系统手册、端到端 UAT 套件 | 6、7 | 全部复验 |

PR 2、3 与 PR 4 可以并行。PR 2 的安全检查不通过时，停下评审方案，不继续后面的工作。

## 实施步骤

### PR 1 合同

- 新增 `webui/shared/workspace-contract.ts`：9 个工具的 zod Schema、错误码、授权结论和签名载荷类型。
- 在 `webui/docs/00-product-terminology-standard.md` 登记 6 个词条。
- 测试：合法与非法样例；两端序列化结果一致。

### PR 2 后台服务骨架

- 新增 `workspace/`：`src/server.ts`、`src/auth/`、`src/control/`（迁移与仓储）、`src/space/provision.ts`、`src/sql/executor.ts`。
- `executor.ts` 是唯一可以执行用户 SQL 的模块。加一条静态检查：其他文件不得在空间数据库连接上使用拼接 SQL，全仓库不得出现 `SET ROLE`。
- 测试使用真实 PostgreSQL 16 容器，不用模拟替身。把 Spec §4.6 的每一条写成反例测试，至少包括：身份切换加嵌套查询、夹带第二条语句、先关只读再写、大对象写入、跨库连接、读服务器文件、占用咨询锁、超时。

### PR 3 同步与视图

- `src/sync/`：来源适配器（PostgreSQL、MySQL）、类型映射、列变化检查、暂存与替换。
- `src/view/`：草稿重建、一次性试跑、发布归档、依赖查询（读 `pg_depend`，不解析 SQL 文本）。
- 测试：两层视图、下游草稿重建失败、版本固定、改名后引用不变、来源删列、超行数、同步中断后基础表不变。

### PR 4 Lucy 授权与转发

- 新增 `webui/server/workspace/`：`config.ts`、`grants.ts`、`authority.ts`、`gateway.ts`、`internal-routes.ts`。
- 修改 `tool-registry.ts`、`acl.ts`、`mcp-proxy.ts`、`roles.ts`、`tool-profile.ts`，完整清单见开发手册第 2、5 节。
- 测试命名 `webui/server/__tests__/req0304-*.test.ts`，必须包含：
  - `allow.workspace` 不影响 `hasEffectiveControlPlaneWriteGrant`，原 Token 保持有效。
  - 编辑角色其他字段后该授权仍在。
  - 扩展关闭且未配置后台地址和凭据时，Lucy 正常启动，`tools/list`、`initialize` 与基线快照一致，纯 MCP 问数成功。
  - 同一后台对照仅加工与可发布角色，检查工具列表、直接调用和撤销发布授权后的视图试算。
  - 转发排队或超时不占用 `lucy_query` 的容量。
- 同步更新 `req0252-tool-registry-step-a.test.ts` 的冻结数量，以及手册工具清单门禁。

### PR 5 看板

- `src/dashboard/`：修订、上传凭据、页面检查、数据填入、审批判断。
- `src/refresh/`：生成到期任务、领取、执行、重试、二次授权核对、快照切换、失败通知。
- 测试：先验证仅加工角色直接调用不能产生看板修订，再验证发布角色在预设范围内成功发布。每个步骤逐一注入失败，断言旧快照和基础表不变；重复执行；执行中途结束进程后重跑；计算期间收回授权。

### PR 6 查看

- 新增 `webui/server/workspace/viewer-auth.ts`、`viewer-routes.ts`、`frame.ts`。
- 修改 `web-security.ts`：支持按路由选择响应头策略，默认策略逐字不变。修改 `guard.ts` 的 `isPublicApi`，逐条登记路径。
- 前端：看板列表页、看板外壳页、角色详情的加工空间授权区。查看页面不加载管理端的导航和数据请求。
- 测试：用真实 Chromium 加载恶意页面，在另一个端口架接收服务，断言收到 0 次请求。

### PR 7 部署与定时

- `deploy/compose/docker-compose.workspace.yml`、`workspace/Dockerfile`、`workspace/kestra/workspace_refresh.yml`。
- 按所选 Kestra 镜像版本校验流程语法，镜像锁定摘要。
- 先不部署任何扩展组件，留存 Lucy 启动和问数基线。再部署完整后台，分别停止并恢复各依赖，逐次核对问数、治理页面及健康检查。
- 手册：启用、停用、升级、备份、恢复、密钥轮换、常见失败处理。恢复步骤必须实际演练一次。

### PR 8 使用说明与 UAT

- `skills/workspace-dashboard/SKILL.md`：引入表、写视图、写页面、发布的步骤和示例。
- 更新系统手册、`docs/access-control/README.md`、`webui/docs/06-navigation-ia.md` 的非导航路由说明。
- 按开发手册 PR 8 的三种使用方式逐项留证，区分角色授权、查看资格与服务可用性。
- 新建 UAT 套件 `docs/qa/uat/suites/agent-workspace-dashboards/`，登记 INDEX 与 e2e 台账。

## 验收

- **第一梯队（Day-0）**：在 `lean` 夹具上，用纯 MCP 客户端从引入 4 张表做到看板自动更新一次；同时用未授权 Agent 验证拒绝，用对照 Agent 验证 `lucy_query` 正常。
- **安全必过项**：SC-08、SC-09、SC-23、SC-24。
- **完整回归**：SC-01–SC-28 逐项留证。至少用两种不同的 MCP 客户端各走一遍主流程。
- **性能**：局部对照，见 Spec §11。对照查询的非预期错误率必须为 0。
- **本地命令**：`npm run lint:spec-suite`、`cd webui && npm run typecheck && npm test`、`cd workspace && npm run typecheck && npm test`。`workspace` 的检查单独建 CI 作业 `workspace-checks`，不能加进 `spec-checks`：现有合同测试固定了该作业的审计步数。

## 浏览器验证

- 路由：新路由：/dashboards、新路由：/dashboards/:slug、/admin/roles/:roleId
- 视口：1440×900
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16、E17、E18、E19、E20、E21、E22、E23、E24、E25、E26、E27
- 证据：未执行

## 完成定义

- 8 个 PR 全部合入，功能默认关闭。
- SC-01–SC-28 有可复核的证据，安全必过项无例外。
- 启用、停用、备份恢复手册按步骤执行过。
- Spec、Plan、需求池、测试台状态一致。本条收口不表示可上线。

## 风险

| 风险 | 处理 |
|---|---|
| 用户 SQL 越权 | 靠数据库账号隔离，不靠文本检查；反例测试放在 PR 2，最先验证 |
| 改动共享代理文件影响问数 | 只加局部分支；功能关闭时与基线对比；对照查询 |
| 保存角色时丢失新字段 | 保留规则和专门测试；回退说明写明旧版本行为 |
| 看板把数据给了不该看的人 | 可看范围、每次打开复核、超出范围转人工、定期清单 |
| 大表同步拖慢业务库 | 行数上限、只同步所需列和近期数据、限制并发、建议错峰 |
| 新增三个容器增加运维负担 | 默认关闭；开工前确定负责人；备份恢复演练 |
| 用户写的页面质量参差 | 隔离运行、大小上限、Skill 提供写法和模板 |
| Kestra 版本升级导致流程不可用 | 锁定镜像摘要；定时只依赖一个接口，可以替换 |
