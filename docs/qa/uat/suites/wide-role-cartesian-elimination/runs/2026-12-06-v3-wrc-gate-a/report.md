# WRC Gate A — 候选 v3／v3b（Plan v1.2 T5＋T6）实机复验：宽 Role 绑定通过，收窄解绑被守卫 IPC 上限拦截

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-06（23:47 起至 12-07 00:35） |
| 撰写 | Cursor Agent |
| 候选 v3 | `lucy-v0.40@aa368ae0`＋本批补丁（`evidence/v3-candidate.patch`：`acl.ts`／`agents.ts`／`access-governance-gate.ts`＋测试）；镜像 `project-lucy:v3-candidate`＝`sha256:b209819fa8ff…`（arm64，`BUILD_REVISION=aa368ae0…-dirty`） |
| 候选 v3b | v3 ＋并行会话未提交的展示路径共享解析补丁（`evidence/v3b-catalog-display.patch`：`row-policy-catalog.ts`／`catalog-yaml-cache.ts`，sha256 `8469c6ec…`）；镜像 `project-lucy:v3b-candidate`＝`sha256:609b54df2103…` |
| 对照 | `project-lucy:v3-control`＝`sha256:016155a36cd2…`（同 HEAD、无补丁），仅用于启动期 A/B |
| 构建 | `.worktrees/v3-candidate` 干净 worktree；`lucy-builder-host`；基础镜像经本机 `127.0.0.1:5001`，worktree 内把两条 FROM 摘要改为本机仓库重打包摘要（与 v2 候选同法，见 [错题](../../../../../lessons/2026-12-06-gday0-uat-runbook-findings.md)） |
| 环境 | 隔离 Compose 项目 `lucy-v3-wrc`（demo＋split＋split-wal＋override），WebUI `:55179`／MCP `:57884`／MySQL `:53309`；2C/4Gi；新卷 `lucy-v3-wrc_lucy-demo-data`；未触碰主 demo 栈与 `debug-main` |
| 夹具 | 单体模式 bootstrap 自有管理员 → `seed-target-3m` → 一次性 `stage-access-wal`（imported：roles 223／agents 560／tokens 1680，policyRev=1）→ split WAL 权威；水位 check exit 0（`evidence/scale-baseline-check.log`，WRC-R0 PASS） |
| 结论 | **Gate A 硬指标（宽 Role 绑定 200 且无 `budget_rss_replace`）在 v3b 达成；但发现两条新阻断：①宽 Role 收窄解绑 100% 返回 503（守卫载荷超 IPC 128 KiB 硬上限）；②控制面宽请求后常驻 ≈590 MiB，连续操作仍会触发替换级联**。v3（无展示路径补丁）提交路径仍触发替换 |

## 分项实测

| 候选 | 操作 | 结果 | 墙钟 | 控制面 RSS（前→峰） | supervisor 事件 |
|---|---|---|---|---|---|
| v3 | 宽 Role dryRun（uat_agent_001） | 200，sources 2800／capabilities 5600 | 2.9 s | 486→681 | 无 |
| v3 | 宽 Role 提交 | **请求丢失**（替换） | 13.3 s | 570→753（被替换） | `budget_rss_replace` |
| v3b（干净启动） | 宽 Role dryRun ×3（uat_agent_002） | 3/3 200 | 1.27／1.12／0.90 s | 281→409／409→623／526→550 | 第 2 次 admission pause→resume，无替换 |
| v3b | 宽 Role 提交 ×3（含首轮 2 次＋干净 1 次） | 3/3 200 | 4.39／3.69／3.78 s | 483→595 等 | 首轮无替换；干净轮 admission pause |
| v3b | 宽→小 收窄提交 | **5/5 503 `ACCESS_GUARD_SYNC_UNAVAILABLE`**，角色保持 wide | 2.1–4.1 s | — | 期间伴随替换级联 |

本地对照（同夹具 2,800 表、进程内）：仅 v3 补丁时冷提交 59.6 s／堆峰 +513 MiB（`readResolvedManifestFile` 逐表整份清单重解析，来自无 phase 的 `resolveEffectivePermissionsForAdmin` 展示路径）；叠加展示路径共享解析后冷提交 1.1 s／堆峰 +143 MiB。

## 新发现 1：收窄守卫载荷超 IPC 硬上限（确定性，非时序）

- 宽→小收窄的 `revocation_guards.guard` 为 **937,328 字节**、`affected` **5,581** 条（每个被撤销的 主体×工具×来源 一条）。
- `createUdsIpcClient` 的 `IPC_DEFAULT_MAX_REQUEST_BYTES = 128 KiB`，超限在客户端直接抛 `PAYLOAD_TOO_LARGE`；`activate` 捕获后返回 `unknown` → 守卫落 `not_committed`（安装到解决仅 10–30 ms）→ 用户侧 503。
- 影响面：任何守卫枚举超过约 700 条引用的收窄写入（单 Agent 解绑宽 Role；更甚者 WRC-05 的 500 Agent 共用宽角色时对该角色的任何收窄）。**宽 Role 一经绑定即无法经产品主路径解绑**——触碰「主路径可用性优先」。
- 归属：REQ-0171 AWL 撤权守卫协议（`access-guard-client.ts`／`access-guard-channel.ts`／`ipc/uds-provider.ts`），不在本批 T5／T6 文件范围；并行会话正在改同组文件（`GuardRef`：release 仅传身份）。

## 新发现 2：控制面常驻水位逼近预算

- 空闲 281–305 MiB；一次宽请求后常驻约 550–611 MiB（目录缓存、源表映射与 V8 堆不回落），单次宽请求瞬时再增 100–200 MiB；替换阈值 640 MiB。
- 被替换的新代控制面冷启动预热自身即可达 690–750 MiB，引发级联替换（启动期 A/B：对照镜像同样出现 1 次启动替换，属既有现象，非本批引入；本批补丁不在启动路径上——`previewAgentPermissionsForAdmin`／`buildSharedCompileContext` 仅由请求处理器调用）。

## 判定

- Gate A 硬指标：v3b **达成**（宽 Role 绑定 dryRun 3/3、提交 3/3 返回 200，干净启动下无 `budget_rss_replace`）；v3 **未达成**（提交路径依赖展示路径修复）。
- 软指标：dryRun 墙钟 ≤3 s 达成；提交 3.7–4.4 s 未达成；堆增量 ≤60 MiB 未达成。
- **整体不满足进入 C 段条件**：收窄解绑 503 为确定性主路径阻断；v3b 依赖的展示路径补丁属并行会话未提交工作。
- ≠ UAT PASS；≠ 功能合同收口；≠ 可上线。

## 边界

- 浏览器臂未执行（服务端阻断未解除前不跑）。
- 本跑次只覆盖 WRC-R0 与 WRC-01 服务端臂；WRC-02～07 未执行。
- 隔离栈与卷保留供复验；口令与引导密钥仅在 `/private/tmp/lucy-v3-wrc-private`（0700／0600），不入仓。
