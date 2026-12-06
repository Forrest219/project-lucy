# WRC 复验 — 候选 v3c（T5 展示路径并入＋D171-05 守卫身份摘要）：收窄解绑恢复，控制面瞬时水位仍越替换线

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-07（00:53–01:03，UTC 2026-12-06 16:53–17:03） |
| 撰写 | Cursor Agent |
| 候选 v3c | `lucy-v0.40@9a642974`（含 REQ-0171 `f449e9e4`＋D171-05 需求台登记）＋本批未提交补丁（`evidence/v3c-candidate.patch`，sha256 `2c39b6b1…`）：REQ-0172 T5（`acl.ts`／`agents.ts`／`access-governance-gate.ts`＋并入的展示路径共享解析 `row-policy-catalog.ts`／`catalog-yaml-cache.ts`）与 D171-05（`access-guard-ack.ts`／`access-guard-channel.ts`）及对应单测；镜像 `project-lucy:v3c-candidate`＝`sha256:0f5a76bf6ed7…`（arm64，`gitSha=9a642974…`，`gitDirty=true`） |
| 构建 | `.worktrees/v3-candidate` 重置到 `9a642974` 后套补丁；`lucy-builder-host`；基础镜像经本机 `127.0.0.1:5001`，两条 FROM 摘要改为本机仓库重打包摘要（同 Gate A）；212 s |
| 环境 | 隔离 Compose 项目 `lucy-v3-wrc`（demo＋split＋split-wal＋override），WebUI `:55179`／MCP `:57884`；2C/4Gi；沿用 Gate A 卷 `lucy-v3-wrc_lucy-demo-data`（创建于 15:51:02Z，未重建、未 seed）；只换镜像 `up -d --no-build`，35 s 内 Docker healthy；主 demo 栈与 `debug-main` 未触碰 |
| 一致性 | 7 个改动文件在主工作树／构建 worktree／容器 `/app` 三处 sha256 一致；`/api/health` 的 `ktxRuntime.ready=true`、`policy.healthy=true`（`evidence/upgrade-snapshot.txt`） |
| 结论 | **D171-05 解除：宽 Role 收窄解绑 6/6 到达服务端即 200，零 503；收窄守卫（937,328 字节）6/6 走到 `released`；收窄后 MCP 合法问数可用、宽 Role 独有表 `table_forbidden`**。**未解除：控制面每次宽写入瞬时 RSS 树 647–926 MiB，越过 640 MiB 替换线；替换后的新代冷启动预热再越线，形成约 30–60 s 级联，期间 WebUI 连接被拒** |

## 方法

- 脚本：`inbox/req0172-t5/wrc01-cycle.mjs`（临时，未入仓）。`cycle` 模式：收窄到 `uat_role_small` 与绑定 `uat_role_wide_3k` 交替 N 轮，末尾再收窄一次；对象 `uat_agent_001`；同窗采样控制面 RSS 与 supervisor `events.ndjson`。
- 第 1 轮（r1）：N=5，步间 4 s。**r1 的 RSS 列作废**——采样器按命令行匹配时命中了自身 shell（读数恒为 1 MiB）；状态码、墙钟与 supervisor 事件有效。
- 第 2 轮（r2）：修正采样器（只匹配 `node … lucy-control-plane` 进程，并累加其全部子孙进程，含约 80 MiB 的诊断子进程），N=3，步间 15 s。
- 收窄后主路径探针：`inbox/req0172-t5/mcp-narrow-probe.mjs`，为 `uat_agent_001` 签发 30 天探针 Token（仅存私有目录 0600，未打印）。

## 分项实测

| 轮次 | 步 | 操作 | 状态 | 墙钟 | RSS 树 前→峰（MiB） | supervisor |
|---|---|---|---|---|---|---|
| r1 | 0／2／4／8 | wide→small 收窄 | 4/4 200 | 3.97／3.58／3.26／4.26 s | （作废） | #8 后 `budget_rss_replace`（878 MiB） |
| r1 | 1／3／5 | small→wide 绑定 | 3/3 200 | 4.35／3.40／5.12 s | （作废） | #5 后 `budget_rss_replace`（858 MiB） |
| r1 | 6／7／9／10 | 收窄／绑定 | **连接被拒（status 0，1–2 ms）** | — | — | 每步窗口内均有 `rss-replace` 与 `child_spawn` |
| r2 | 0 | small→small（无变更） | 200 | 4.90 s | 324→679 | admission pause→resume |
| r2 | 1 | small→wide 绑定 | 200（sources 2800／capabilities 5600） | 4.60 s | 249→849 | `budget_rss_replace` |
| r2 | 2 | wide→small 收窄 | **连接被拒** | — | 675→733 | 新代预热越线再替换 |
| r2 | 3 | small→wide 绑定 | 200 | 4.63 s | 488→926 | `budget_rss_replace` |
| r2 | 4 | wide→small 收窄 | 200（sources 20） | 4.20 s | 500→647 | 无 |
| r2 | 5 | small→wide 绑定 | 200 | 4.60 s | 255→661 | 无 |
| r2 | 6 | wide→small 收窄 | 200 | 4.83 s | 262→801 | admission pause |

汇总：宽→小收窄到达服务端 6/6 返回 200（r1 #0／#2／#4／#8，r2 #4／#6），0 次 503；5 次失败全部是替换窗口内的连接被拒，不是业务拒绝。对照 Gate A（v3b）：同一收窄 5/5 返回 503 `ACCESS_GUARD_SYNC_UNAVAILABLE`。

## 守卫与主路径核验

- 权威库 `revocation_guards`（`evidence/revocation-guards.json`）：v3c 启动后宽收窄守卫 6 条（937,328 字节）全部 `released`，小守卫 5 条 `released`，无 `pending`／`claimed` 残留；Gate A 期间的 6 条宽收窄守卫为 `not_committed`（即当时的 503）。
- 收窄后 MCP 探针（`evidence/mcp-probe-after-narrow.json`）：工具面 `lucy_catalog`／`lucy_query`／`lucy_continue_question`；`lucy_catalog` 只列 20 张表（含 `t_00001`，不含 `t_00021`）；`lucy_query` 统计 `count(t_00001.c0)` 成功（2.9 s）；`lucy_query` 统计 `count(t_00021.c0)` 返回 `table_forbidden`。约束生效与合法用户可用两侧均成立。

## 未解除：控制面瞬时水位

- 空闲 RSS 树 250–325 MiB。每次宽写入（无论绑定还是收窄）瞬时峰 647–926 MiB，替换线 640 MiB；supervisor 约每 2 s 采样，峰值是否被采到决定是否替换（r2 #5 峰 661 MiB 未被替换）。
- 收窄与绑定的峰值同量级，说明收窄写入本身也要编译宽 Role 的旧状态（撤销分析枚举 5,581 条引用并序列化 937 KB 守卫），而不只是响应体大小问题（收窄响应仅 12 KiB）。具体分项尚未剖析。
- 替换后的新代冷启动预热即达 640–730 MiB（与 Agent 当前是否绑定宽 Role 无关：r1 #8 收窄成功后的两次新代仍越线），因此一次越线会引发 2–4 次连环替换，约 30–60 s 后才稳定。Gate A 已记录对照镜像同样存在启动期替换，属既有现象。
- 修正：Gate A 判定「v3b 宽 Role 绑定无 `budget_rss_replace`」在本轮不稳定——r2 三次宽绑定有两次触发替换。Gate A 硬指标在 v3c **未稳定达成**。

## 判定

- D171-05：**实机解除**（收窄解绑主路径恢复，守卫走完 `released`，MCP 两侧核验通过）。
- WRC-01 服务端臂：宽绑定与收窄均可成交，墙钟 3.3–5.1 s（软目标 3 s 未达成）；**控制面瞬时水位越替换线未解除**，连续宽写入会造成 WebUI 30–60 s 不可达。
- **仍不满足进入 C 段条件。** ≠ UAT PASS；≠ 功能合同收口；≠ 可上线。

## 边界

- 浏览器臂未执行；WRC-02～07 未执行（`NOT RUN`）。
- 本轮只对一个 Agent 做串行写入，未覆盖 WRC-05 的 500 Agent 共用宽角色。
- 隔离栈、卷与探针 Token 保留供复验；口令、引导密钥与探针 Token 仅在 `/private/tmp/lucy-v3-wrc-private`（0700／0600），不入仓。
