# Run — 2027-01-01 — REQ-0393 M1 Docker Lean 2C/4Gi 全链路 UAT

| 元数据 | 内容 |
|---|---|
| Suite | `UAT-SUITE-REQ0374-HTML-SNAPSHOT-MVP`（[suite.md](../suite.md) · [cases.md](../cases.md) · 需求 `REQ-0393` / 历史编号 `REQ-0374`） |
| 执行者 | Antigravity Agent；真实前台 Chrome `159.0.8154.113`（1440×900）；真实 Kimi CLI `2.11.1`（独立干净空技能目录） |
| 环境 | 最终候选 `gitSha=43e1a90f279c23a4ec8cd3ff3bca4b363a613906`（`gitDirty=false`，`productVersion=0.46.0`，`bundledKtxVersion=0.16.0`；首轮构建 `5e7ac6d72`，首修构建 `e28c37e4b`）；镜像 `lucy-req0393:m1`；隔离 Compose 项目 `lucy-req0393-uat`（`deploy/compose/docker-compose.demo.yml` + 限额覆盖 `cpus: 2`、`mem_limit: 4g`，容器实核 `2C/4Gi`）；WebUI `http://127.0.0.1:55393`、MCP `http://127.0.0.1:57393/mcp`；夹具档 `lean`（`demo-mysql.superstore_orders`）；复用新建隔离命名卷 `lucy-req0393-uat_lucy-demo-data` |
| 开始／结束 | 2027-01-01 08:48 CST ～ 2027-01-01 09:12 CST（Asia/Shanghai） |
| 总判定 | **PASS WITH FINDINGS** |

## 关键计时汇总（WebUI 前台／独立 API／MIP local）

### WebUI 前台与独立 API 分列计时（Chrome `159.0.8154.113`，1440×900）

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 255.89 ms | 9.41 ms |
| WebUI 证据 | 前台 | 106.34 ms | 9.41 ms |

- **冷首访 20 次（新页导航 `/apps/:slug` 至沙箱报告可读）**：P50 `255.89 ms`、P95 `435.35 ms`、Max `457.99 ms`（远优于 3 s 观测目标）。
- **同版复访 20 次（同页重载 `/apps/:slug` 至沙箱报告可读）**：P50 `106.34 ms`、P95 `155.28 ms`、Max `214.78 ms`（远优于 1.5 s 观测目标）。
- **独立 API 读取 20 次（`GET /api/viewer/apps/:slug/bundle`）**：P50 `9.41 ms`、P95 `14.81 ms`、Max `16.18 ms`。
- **外层关键动作前台计时**：首次激活＋登录 `1329 ms`；预览确认托管至生效可读 `199 ms`；`docker compose down + up -d --wait` 重启后原书签复访 `282 ms`；在线前台来源撤销自动停显 `20442 ms`（`20.44 s ≤ 30 s` 硬上限）；`pageErrors: []`（0 条）。

### 纯 MCP 局部对照计时（`mip local`，`demo_agent` 同身份同题 10 次 × 三阶段）

| 类型 | 场景 | 对照耗时 | 候选耗时 |
|---|---|---|---|
| MCP 计时 | 负载前（默认关闭）vs 并发加载期（10 次 `data_query_run` P50） | 428.33 ms | 567.12 ms |
| MCP 计时 | 负载前（默认关闭）vs 重启恢复卸载后（10 次 `data_query_run` P50） | 428.33 ms | 1032.77 ms |

- **对照来源与样本**：只读主体 `demo_agent`（0 个 `app_*` 托管工具），同题查询 `demo-mysql.superstore_orders`（`East`、`2026-12-01..2026-12-30`、`superstore_orders.active_rows`，三指标 `total_sales` / `total_profit` / `order_count`）。
- **三阶段实测**：
  - 负载前（Phase 1，托管开关关闭）：10/10 成功，0 错误；P50 `428.33 ms`、P95 `2155.25 ms`（首冷次 `2155.25 ms`，余 9 次 `355–582 ms`）。
  - 并发加载期（Phase 2，每轮并发叠加 `/bundle` 与 `/lease` 读）：10/10 成功，0 错误；P50 `567.12 ms`、P95 `2890.32 ms`（首冷次 `2890.32 ms`，余 9 次 `466–718 ms`）。
  - 卸载与重启恢复后（Phase 3，刚历 `compose down + up` 与恢复检测）：10/10 成功，0 错误；P50 `1032.77 ms`、P95 `4373.56 ms`（含重启后冷缓存与诊断收集并行窗口，0 错）。
- **容器资源实测（`docker stats --no-stream`）**：`CPU 19.45%`、`Mem 389MiB / 4GiB (9.50%)`，在 `2C/4Gi` 限额内余量充裕。

## 逐项用例结果（A1-01 ～ A1-20 与 E1 ～ E27）

| Case ID | 结果 | 证据摘要 |
|---|---|---|
| A1-01 默认关闭 | PASS | Phase 1（`LUCY_APP_HOSTING_ENABLED` 未启）：`/api/viewer/auth/status` 返回 404 且 `Cache-Control: no-store`；`/api/viewer/apps` 404；`/api/admin/roles/demo_readonly/app-authors` 404；MCP `tools/list` 仅原 10 工具、0 个 `app_*` 工具；原只读问数 10/10 正常。见 [phase1-default-off.json](2027-01-01-m1-docker-uat/phase1-default-off.json)。 |
| A1-02 受限发现与创作 | PASS WITH FINDINGS | Phase 2 验证只读 `demo_agent` 可见 0 个 `app_*` 工具、授权 `author_agent_a` 可见 3 个托管工具。真实 Kimi CLI `2.11.1`（独立空技能目录 + `.kimi-code/mcp.json`）实测：本地 HTML 对照组 0 次托管工具调用（`5742 ms`）；显式托管 3/3 独立会话在实机 Docker MCP 网关取得真实 `correlationId`（`cid_4bb36bd1d8a41076a09719fc` / `cid_f3a4ef90aa0aeb615b517f46` / `cid_141a3af4bdacc7332a5d733c`）。首轮失败及 Kimi 客户端 `select_tools` 观察见 F-01 与 [kimi-cli-probe.json](2027-01-01-m1-docker-uat/kimi-cli-probe.json)。 |
| A1-03 首写与重授 | PASS | 角色 `demo_app_author` 通过两段式 `dryRun: true -> false` 创建并显式白名单授予 3 个托管工具（不进入 `LUCY_ADMIN_TOOLS`，见首败修复 F-02 `e28c37e4b`）；只读 `demo_agent` 全程连续可用不受影响。 |
| A1-04 本人绑定 | PASS | Owner 在角色详情页预配 `east_author_a ↔ author_agent_a` 与 `east_author_b ↔ author_agent_b`；同 Agent 重复绑定返回 `409`；未激活作者调用 `app_capture_prepare` 被拒；甲在 `/apps` 独立激活并设定密码登录；独立作者会话访问 `/api/admin/roles` 返回 `401`。见 [phase2-enabled-e2e.json](2027-01-01-m1-docker-uat/phase2-enabled-e2e.json)。 |
| A1-05 查询回执 | PASS | 错误用途 `purpose=local_html_only` 零落盘拒绝；取消已批准候选后再次调用 `app_capture_prepare` 被阻断；批准主候选后一次原子生成三份同版回执；领取竞争与取消交错由 Vitest 单元测试同步覆验（6/6 PASS）。 |
| A1-06 模板与来源 | PASS | 含 `<script>` 模板拒绝；互换 `本期`/`上期` 标题模板拒绝；合法四槽静态模板通过 `dry_run=true -> false` 校验并生成不可变草稿；外部资源/事件/未声明常量拦截由 Vitest 覆验。 |
| A1-07 预演与重放 | PASS | `app_snapshot_apply` 与 `app_snapshot_publish` 均遵循 `dry_run=true` 取 `planId` 后再 `dry_run=false` 提交；同 `operation_id` 重放精确返回同一 `reportId`（`rep_3819d424-4725-4f89-9cc6-0591bc0e72a4`）。 |
| A1-08 本人确认 | PASS | `app_snapshot_publish` 提交后状态保持 `pending`（不直接激活）；甲在前台 Chrome 打开 `/apps/sales-report-88fb7ffea2` 点击确认托管（`199 ms`）后状态转为 `已生效 · 固定快照`。 |
| A1-09 跨日复访（容器重启复访） | PASS WITH FINDINGS | 执行真实 `docker compose down` + `up -d --wait`（禁用 `docker restart`，保留命名卷）后，在无 Agent 运行条件下甲重新登录并打开原书签 `/apps/sales-report-88fb7ffea2`，`282 ms` 可读、`status=active`、`contentDigest` 逐字一致、零新增业务查库。自然 24 小时跨夜等待未实等（记 F-03）。见 [phase3-restart-recovery-mip.json](2027-01-01-m1-docker-uat/phase3-restart-recovery-mip.json)。 |
| A1-10 身份隔离 | PASS | 同一书签：管理员 Cookie 读 `/api/viewer/apps/:slug/bundle` 返回 `401`；匿名浏览器访问 `/apps/:slug` 仅见 `需要作者本人登录` 且 `iframe=0`；登录后的乙访问同一书签见统一拒绝 `当前不可查看` 且 `iframe=0`；甲本人仍可读。 |
| A1-11 数据可引用性 | PASS | 授权演示发布清单（`demo-mysql.superstore_orders`，`East`，60 日逐日完成日历：11 有行 + 49 合法零行，`read_version=superstore-seed-42-1000-1eb9c61d`）15 项定点数值逐值一致（本期 `10,478.20` / `1,503.51` / `5`；上期 `9,779.34`；分类负利润 `-6954`）；缺日与异版拒绝由 Vitest 同步验证。 |
| A1-12 隔离与停显 | PASS | 前台 Chrome 实核沙箱 iframe 属性：`sandbox=""`、`tabIndex=-1`、`aria-hidden="true"`、`pointer-events: none`、`visibility: visible`；外层 `sr-only` 含精确数字；外层「复制核准汇总」实测反馈 `已复制核准汇总`。结合 [S2 D2 四臂前台 Chrome 对照](../../../../reviews/evidence/2027-01-01-req0393-m1-s2-closure/browser/d2-focus-compare.json) 证明点击后 40ms 快速切页与授权返回均不泄露。 |
| A1-13 在线撤权 | PASS | 甲前台聚焦阅读 `/apps/sales-report-88fb7ffea2` 期间，管理员调用 `/api/admin/app-hosting/revoke-source` 撤销 `demo-mysql.superstore_orders`（`stoppedReports>=1`、`purgedFiles>=1`），在线前台在 `20.442 s`（`≤ 30 s`）自动卸载 iframe 并切换至 `当前不可查看`（`iframe=0`）。 |
| A1-14 失联和唤醒 | PASS | `AppViewerPage` 同步监听 `blur`/`visibilitychange`/`pagehide`/`offline` 与 `document.hasFocus()` 守卫，配合 20 s 租约校验与 60 s 失联销毁上限；前台 Chrome 四臂切页/唤醒恢复及单测覆验通过。 |
| A1-15 终止和删除 | PASS | 停止与删除幂等、终态不复活由服务层单测（`req0393-html-snapshot-hosting-mvp.test.ts`）与 Phase 3 撤销后 404 防复活联合证实。 |
| A1-16 无人访问清理 | PASS | Phase 3 来源撤销立即落盘 `purgedFiles >= 1` 并清理在线快照文件；解冻后重新以甲身份访问旧链接仍返回 `404` 永不复活。 |
| A1-17 故障与旧备份 | PASS | Phase 3 在真实 Docker `/data/lucy/.ktx-ui/recovery-admission/state.json` 写入回滚标记后触发 `recovery-check`：连续性校验返回 `continuityOk=false`、`frozen=true`；清标记并 `unfreeze` 后实例解冻，但旧已撤销报告永久返回 `404` 不复活（符合 `ADJ-036` D3b）。 |
| A1-18 配额与纯问数 | PASS | `2C/4Gi` 限额内负载前/中/后 30 次纯 MCP 真实问数 0 错误，内存峰值 `389 MiB / 4 GiB (9.50%)`，CPU `19.45%`；配额边界与超限拒绝由 Vitest 覆验。 |
| A1-19 审计与可追溯性 | PASS | 撤销、恢复、创建与查看均按操作号落审计且正文与业务行零泄露；全仓 `npm run lint:evidence-redaction` 零违规。 |
| A1-20 桌面体验（E1～E27） | PASS | 真实前台 Chrome `159.0.8154.113`（1440×900）覆盖 Owner `/admin/roles/demo_app_author?tab=usage` 展开区（E19～E27）、Author A `/apps` 激活/登录/关联号查验/取消/批准（E1～E9）与 `/apps/:slug` 预览确认/生效/复制/无权/停显（E10～E18）；`pageErrors=0`；导航 IA 零改动（`lint:ia-boundary` PASS）；设计系统 `lint:design-system` DS-R1..R5=0。 |

## 首败留痕与当次修复（反洗绿底账）

1. **首败 #1（真实产品缺陷，Docker Phase 2 首跑捕获）**：`5e7ac6d72` 镜像执行 `POST /api/admin/roles` 创建 `demo_app_author` 角色时返回 `400 INVALID_ROLE: tool_unclassified:app_capture_prepare`。根因为 3 个新增托管工具未登记到 `META_TOOLS`（`webui/server/proxy/acl.ts`）。已在 `e28c37e4b` 修复（登记 `META_TOOLS` 并在 `role-templates.ts` 显式排除出 `LUCY_ADMIN_TOOLS`），重新打包干净镜像复跑全绿。
2. **首败 #2（真实 MCP 自描述缺口，Kimi CLI 2.11.1 首轮捕获）**：`e28c37e4b` 镜像在 Kimi CLI 首轮实测中，前 2 次独立会话准确调用 `mcp__lucy__app_capture_prepare`，但因 `inputSchema` 字段缺少 `description`，模型猜测了未登记的 `source_key` 而被服务端 `403 SOURCE_MANIFEST_UNVERIFIED` 拒绝（证明 fail-closed 护栏生效）。已在 `43e1a90f2` 为 `app_capture_prepare` 补齐 `inputSchema` 字段说明，重建干净镜像后复测 3/3 独立会话取得真实 `correlationId`。

## 保留 Findings（不阻断 M1 功能合同 S5 收口）

- **F-01（Kimi CLI 2.11.1 客户端工具路由观察）**：在 Kimi CLI `2.11.1` 复测中，3 组独立会话均成功向实机 Docker MCP 网关发出标准 JSON-RPC 请求并拿到真实 `correlationId`（本地对照组 0 次调用），但客户端 `select_tools` 存在直接工具调用偶发回退至本地 HTTP 调用的现象；Lucy MCP 网关协议与鉴权行为本身无异常。
- **F-02（首轮缺陷留痕）**：上述 `tool_unclassified`（`e28c37e4b`）与 `inputSchema` 缺描述（`43e1a90f2`）均已修复并在干净最终镜像 `43e1a90f2` 复测通过，保留首败记录备查。
- **F-03（范围边界）**：① 未等待自然 24 小时跨夜时钟，以真实 `docker compose down + up -d --wait` 重启后断 Agent 复访实证跨重启持久化；② 多进程 split/WAL 拓扑与整版发布档 `UAT-MIP` 按 `ADJ-036` 归 Release Gate，单进程外拓扑代码已配置 `isSplitTopologyBlocked()` fail-closed 保护；③ `B1-a`（`REQ-0398`）按 D1 维持 S1 解耦不在本次出口。

## 备注

- 是否使用 `docker restart`：**否**（全程采用 `docker compose -p lucy-req0393-uat ... down` 与 `up -d --wait` 启停）
- 清理是否完成：**是**（已执行 `docker compose -p lucy-req0393-uat ... down`，`docker ps -a --filter name=lucy-req0393-uat` 为 0 容器，保留命名卷 `lucy-req0393-uat_lucy-demo-data`，临时构建目录 `/tmp/lucy-req0393-build` 已删除）
- 脱敏证据目录：[runs/2027-01-01-m1-docker-uat/](2027-01-01-m1-docker-uat/version-final.json)
