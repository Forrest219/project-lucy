# REQ-0311 用户自助工作台 — 隔离 Docker lean UAT 跑次（2026-12-24）

| 项目 | 内容 |
|---|---|
| 套件 | `UAT-SUITE-USER-SELF-SERVICE-PORTAL` |
| 关联需求 / Spec | `REQ-0311` · [Spec v0.2](../../../../../specs/lucy-20261224-req0311-user-self-service-portal-spec.md) |
| 候选提交 / 镜像 | `599be490ebe2711319377df69eb38d903b88ef4e`（`gitDirty=false`，`lucyVersion=0.44.2`，KTX `0.16.0`）· 镜像 `sha256:5212ef548ed7d97bfb7a5e2cf9e9f6a9a67a81f13b0031af1459aa7cf0c92596` |
| 环境档位与卷 | Docker `lean`，隔离项目 `lucy-req0311-uat`（`docker-compose.demo.yml` + `split.yml` + `split-wal.yml`），复用 named volume `lucy-req0311-uat_lucy-demo-data`。WebUI `http://127.0.0.1:55178`，MCP `http://127.0.0.1:57883/mcp`。鉴权 `required`。 |
| 浏览器 | 真实前台 Chrome，视口 1440×900 |
| MIP | `mip linked`，关联 [UAT-MIP](../../../mcp-inquiry-performance/suite.md)。本跑次 **NOT RUN** |
| 结论 | **FAIL**。USP-01 绑定审计不可由 Owner 查询；USP-15 责任审计无法对账。其余用例有子集通过、夹具缺口或未全量执行。套件不能 PASS。≠ 功能合同收口；≠ 可上线 |

脱敏原始观测见同目录 [`evidence.json`](evidence.json)。截图不含凭证明文、完整哈希或 Cookie。

## 1. 用例执行结果

| 用例 ID | 实测观测 | 判定 |
|---|---|---|
| `USP-R0` | required：Owner 登录 180 ms；`GET /api/admin/tokens` 200 / 273 ms；`GET /api/admin/admins` 200。operator 登录后只见 `admin-owner`／`ops-operator`，写账号 403 `OWNER_REQUIRED`。Owner／Ops 访问门户 403。最后 Owner 删除／降级 400 `LAST_OWNER_REQUIRED`。前台 operator `/admin/accounts` 937 ms，不见 alice，无「新建账户」。open／bootstrap／unavailable 未另起副本 | 未全量。required 子集通过；其余模式 **BLOCKED** |
| `USP-01` | 后建 bob／charlie 成功；重复 alice 409；非成员绑定 400 `BOUND_AGENT_MEMBER_ONLY`；operator 写入 403。alice 在开工探测中已存在，本跑次不是「从无 alice 开始」。Owner 列表可见绑定。`GET /api/admin/config-audit` 与 `GET /api/admin/audit` 在本 split WAL 栈 503 `ACCESS_GUARD_SYNC_UNAVAILABLE`；`GET /api/admin/portal-events` 503。sqlite `portal_events` 有 `bind` 记录，但 Owner 无可用查询入口 | **FAIL**（绑定审计不可查） |
| `USP-02` | 占用 409、禁用 403 `BOUND_AGENT_DISABLED`、写权 403 `AGENT_PRIVILEGED_FOR_SELF_SERVICE`、存量凭证 409 `AGENT_HAS_EXISTING_TOKENS`、并发绑定恰一成功。前台下拉对上述原因置灰。`agent-wide-all` 实际角色为 `demo_readonly`，仍可绑定；`agent-delegated` 未建 | 未全量。宽包／委托 **BLOCKED**（夹具未构成合同样本） |
| `USP-03` | alice／bob／charlie 口令登录到 `/me`。伪造参数不能读到 bob 列表。对 bob 凭证续期／吊销 404，bob 凭证未变。成员深链 `/admin/accounts`、`/overview` 回到 `/me`。OIDC 测试提供方未配置 | 未全量。口令隔离子集通过；OIDC **BLOCKED** |
| `USP-04` | 前台签发 201，701 ms，`private, no-store`。明文对话框出现。复制 Token 与三类配置均与本次明文一致；下载 `claude_desktop_config.json`／`mcp.json`／`mcp-http.json` 均含本次明文后已删除。关闭、刷新、登出后页面无明文，存储键仅 `lucy.sidebar.collapsedGroups.v1` | 本用例已观察步骤通过 |
| `USP-05` | 缩短／相等窗口外续期 400，严格延长 200。两枚新凭证均可 `data_query_run`。吊销一枚两次均 204，该枚立即 401，另一枚仍可查询。`docker compose restart lucy` 后 gitSha 仍为 `599be490`，已撤凭证仍 401，保留凭证查询 2324 ms 成功。过期／永久异常样本与已撤续期 409 未构造 | 未全量。重启持久化子集通过 |
| `USP-06` | 停用后登录 401；重新启用后登录 200，绑定不自动恢复。在途流、首次写权／宽包／委托变更未全文执行 | 未全量 |
| `USP-07` | `/api/me/permissions` 200 / 146 ms，`state=ok`。前台 915 ms，展示 `committed`、表 1、工具 3，无后台链接／谓词／角色泄露。夹具仍是 `superstore_orders` 单表，未建 `demo.sales.orders`／`products`／payroll 与 east／west | 未全量。单表投影子集通过；合同两表夹具 **BLOCKED** |
| `USP-08` | 前台工具权限：查询 `lucy_query`、语义读取 `data_query_run`、元数据 `lucy_catalog`，Wiki／写入空组保持为空。AbsoluteDeny／未分类负例未注入 | 未全量 |
| `USP-09` | alice、UID、`agent-alice` 三者不同。`limit=2` 连续翻页，非法 limit／时间 400。重启后本批日志 12 条，结果均为 `allow`。预算终止、未知值、截断与不可解析样本未注入 | 未全量 |
| `USP-10` | charlie 首访 898 ms，出现首访说明。alice 解绑重建后凭证空态、日志空态可见。四页错误／重试与筛选重置未全跑 | 未全量 |
| `USP-11` | 门户 Bearer 初始化／列工具／合法表查询成功，未授权表拒绝。无门户账号的既有代签 Bearer 初始化 200。撤销后拒绝见 USP-05。Cursor 宿主未启动，改用等价纯 MCP HTTP 客户端 | HTTP 纯 MCP 子集通过；Cursor 宿主 **NOT RUN** |
| `USP-12` | 绑定中代签 409 `BINDING_ACTIVE`；成员改 operator 400 `ROLE_KIND_CHANGE_FORBIDDEN`。过期未撤接管、解绑接手、同名重建未全文执行 | 未全量 |
| `USP-13` | 额度将满时并发申请得到 201 与 409 `TOKEN_QUOTA_EXCEEDED`。解绑插入、反向确认、会话失效与缺归属 503 未全文执行 | 未全量 |
| `USP-14` | 匿名 `GET /api/auth/status` 200；匿名 `/api/admin/admins` 401；member `/api/me/profile` 200，管理路由 403；Owner／Ops 门户 403。open／bootstrap／unavailable 与无 WAL 对照未另起副本 | 未全量。required 子集通过 |
| `USP-15` | sqlite `portal_events` 24 条：`bind` 7、`issue` 9、`renew` 1、`revoke` 6、`unbind` 2；`actor_kind` 含 member／owner；15 条带 `token_id`；无明文哨兵。停用账号未写入 `disable` 事件。Owner 侧 `config-audit`／`audit`／`portal-events` 均不可读，无法按用例对账 actor、binding_id、token_id | **FAIL** |
| `USP-16` | 候选未提供提交失败／发布失败／关闭中断注入开关 | **BLOCKED** |
| `USP-17` | 前台分列计时见下表。门户与既有 Bearer 的局部 MCP 时延已记录。UAT-MIP 真实跑次未执行 | 未全量。MIP **NOT RUN** |

## 2. 前台与 API 分列计时

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 1413 ms | 180 ms |
| Owner 打开 `/admin/accounts` | 前台 | 949 ms | `/api/admin/admins` 200 |
| alice 登录并进入 `/me` | 前台 | 1239 ms | 529 ms |
| alice `/me` 概览 | 前台 | 905 ms | `/api/me/profile` 200 |
| alice `/me/tokens` | 前台 | 911 ms | `/api/me/tokens` 200 / 110 ms |
| alice `/me/permissions` | 前台 | 915 ms | `/api/me/permissions` 200 / 146 ms |
| alice `/me/audit` | 前台 | 920 ms | `/api/me/audit` 200 / 120 ms |
| charlie 首访 `/me` | 前台 | 898 ms | `/api/me/profile` 200 |
| 前台签发 Token | 前台 | 701 ms | `POST /api/me/tokens` 201 |
| operator `/admin/accounts` | 前台 | 937 ms | `/api/admin/admins` 200 |

同窗 `/api/branding` 与 `/api/admin/ui-usage/page-view` 在本 split 栈返回 503，页面仍完成 primaryReady。MCP 兼容套件本跑次 **NOT RUN**。

## 3. MCP 局部对照（非 UAT-MIP）

| 场景 | 结果 | 耗时 |
|---|---|---|
| 门户 Bearer `initialize` + `data_query_run` 合法表 | 成功 | 1827–3084 ms |
| 门户 Bearer 查询未授权表 | 拒绝 | 91 ms |
| 吊销后同一 Bearer `initialize` | 401 | 9 ms |
| 保留 Bearer 重启后查询 | 成功 | 2324 ms |
| 既有代签 Bearer `initialize` | 200 | 57 ms |

UAT-MIP 要求的真实 Agent／规模跑次未执行，不得把上表当作 MIP PASS。

## 4. 截图

- [Owner 账号页](screenshots/owner-accounts.png)
- [Owner 新建普通用户](screenshots/owner-create-member.png)
- [operator 账号页](screenshots/ops-accounts.png)
- [alice 概览](screenshots/alice-overview.png)
- [alice 凭证空态](screenshots/alice-tokens.png)
- [alice 凭证列表](screenshots/alice-tokens-list.png)
- [alice 工具权限](screenshots/alice-permissions.png)
- [alice 访问日志空态](screenshots/alice-audit.png)
- [charlie 首访](screenshots/charlie-overview.png)

## 5. 未通过与未覆盖

1. Owner 无法查询绑定／签发／续期／吊销／解绑审计；停用未落 `portal_events`。
2. 夹具未按 fixtures.md 建成两表行策略、真宽包、委托 Agent、独立恢复 Owner、OIDC 测试提供方。
3. USP-06／12／13／16 的在途、转交、并发插入与故障恢复未全文执行。
4. `mip linked` 的 UAT-MIP 真实跑次未执行。
5. 本隔离栈执行中曾因控制面 RSS 触发 429，重启 `lucy` 后恢复；该次 429 不记为产品通过。
