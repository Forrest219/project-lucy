# 2026-12-07 统一候选 e59f9994 Gate A（WRC-01）复验

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0172 Gate A（WRC-01）统一候选复验 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-07 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | [WRC01 修复 Plan v1.2](../../../../../plans/lucy-20261206-wrc01-agents-patch-rss-remediation-plan.md) 验收与资源档口径、[fix4 Gate A](../2026-12-07-fix4-gate-a/report.md)、批 2A 统一候选 |
| 适用范围 | 批 2A 统一候选的 Gate A 判定（服务端臂＋前台 Chrome 臂）；不代替 WRC-02–07 |
| 输出位置 | docs/qa/uat/suites/wide-role-cartesian-elimination/runs/2026-12-07-e59f9994-gate-a/report.md |

## 结论

**Gate A PASS**：WRC-01 在统一候选上服务端与前台两臂均通过，五次冷启动和全部宽 Role 写入零 `budget_rss_replace`、零 `child_replace`，24/24 写请求 HTTP 200，无请求丢失。WRC-02–07 未在本候选复跑，本跑次只更新 WRC-01 分项，不改写套件整体判定。

## 候选与环境

| 项目 | 实测 |
|---|---|
| 候选 | 工作树 `codex/req0161-s5-candidate` 提交 `e59f9994193ae39d6f366ac60ec422ad55ec1c25`，`/api/health` `gitDirty=false` |
| 镜像 | `project-lucy:req0161-e59f9994`，`sha256:b8d4c0318323c1bf9f0aea018edb9e2f268b0462485b6876ea220af1208a2551`（[容器](evidence/r0/container.txt)） |
| 拓扑 | 独立 Compose `lucy-161-ga`，split＋WAL 权威，Lucy 2 CPU／4 GiB |
| 夹具 | `target-3m` 水位脚本退出 0（[水位](evidence/r0/scale-baseline.txt)）。WAL 复核 224 Role／560 Agent／1,681 凭据；`uat_role_wide_3k` 2,800 表、200 张同组共享谓词表、20 个引用 Agent、组内 1 条谓词（[WAL 复核](evidence/r0/wal-check.json)） |
| 主机 | 同机另有其他代理的 Compose 栈运行，容器 CPU 合计 P50 353%、峰值 488%（5 CPU VM），本跑次 Lucy 容器内存峰值 893.8 MiB |

## 服务端臂（12:36:26–12:59:44）

| 分项 | 实测 | 判定 |
|---|---|---|
| 5 次冷启动 | 5/5 就绪，91／24／43／44／31 秒（[冷启动](evidence/gate/)）。控制面进程树峰值 603.6 MiB（第 1 次），其余 516–569 MiB | 通过 |
| supervisor 事件 | 15 条 spawn／exit／state_recovered（5 次重启 × 3 子进程），5 条 budget_verify，1 次准入暂停（第 1 次冷启动 603,996,160 B ≥ 576 MiB，2.5 秒后恢复）。零 `budget_rss_replace`、零 `child_replace`（[事件](evidence/gate/all-events.ndjson)） | 通过 |
| 宽 Role 写入 | noop、3 次宽预览、10 轮绑定宽 Role 与切回小 Role，共 24/24 HTTP 200 ok。宽请求体 2,061–2,064 KiB，2,800 来源／5,600 能力项；墙钟 2.2–23.6 秒，受主机争用影响。写入窗进程树 482.5 MiB（[写入](evidence/gate/ops.ndjson)） | 通过，无请求丢失 |
| 窄 Role 纯 MCP | 切回 20 表小 Role 后，独立凭据 initialize 200（1,048 ms）；目录 20 表，含 `t_00001`、不含 `t_00021`；查询 `t_00001` 成功（4,513 ms）；`t_00021` 返回 `table_forbidden`（[MCP](evidence/gate/mcp.json)） | 通过 |

MCP 探针首次因克隆夹具沿用 fix4 探针标签返回 `409 TOKEN_LABEL_TAKEN`。第二次时 Docker Desktop 被外部 `docker-desktop-cli POST /app/quit` 于 13:00:23 退出，连接中断，凭据已提交但明文未交付，符合设计。Docker 重启后栈 45 秒就绪，换新标签完成上表探针。

## 前台 Chrome 臂

Google Chrome（Playwright `channel=chrome`，`headless=false`，1920×1080，`visibility=visible`）编辑并保存 `uat_role_wide_3k` 两轮，第二轮在刷新后进行。前台里程碑与 API 分列（[计时与请求](evidence/browser/wrc01-browser.json)）。

| 轮次 | 打开到可编辑 | 点保存到审阅抽屉 | 行约束预览 API | dryRun PATCH | 确认到已保存 | 提交 PATCH |
|---|---|---|---|---|---|---|
| 1 | 2,098 ms | 4,287 ms | 200，4,545 ms | 200，3,596 ms | 10,466 ms | 200，9,580 ms |
| 2（刷新后） | 809 ms | 4,692 ms | 200，4,972 ms | 200，3,949 ms | 6,838 ms | 200，5,877 ms |

- 两轮 PATCH 请求体均为 2 个选择器／2,800 表，共享组 200 个名称 × 1 条谓词，`patch.allow` 无 `sourceName`。仅服务端签发的 `rowPolicyConfirmation.affectedTables[].sourceName` 回显出现在确认体内。两轮 `allow` 一致，保存幂等。
- 保存提示 `Role 已保存 · policyVersion=wal-…`。复读 Role：2,800 表，共享组 `[200,1]`，说明为第 2 轮文案（[复读](evidence/browser/persisted-role.json)）。截图：[第 1 轮可编辑](evidence/browser/round1-1-editable.png)、[审阅](evidence/browser/round1-2-review.png)、[已保存](evidence/browser/round1-3-saved.png)、[第 2 轮已保存](evidence/browser/round2-3-saved.png)。
- 浏览器窗口内 supervisor 无 budget／child 事件。

## 发现

| 编号 | 发现 | 影响 |
|---|---|---|
| F1 | 行约束确认预览仍在运行时，审阅抽屉的「确认保存」已可点击。提前点击会关闭审阅并提示「最终行约束预览尚未成功…请稍候重试」，零写入，用户需重新打开再确认（[首次尝试](evidence/browser-attempt1/wrc01-browser.json)） | 安全失败、有重试路径，属体验摩擦；未登记修复 |
| F2 | 跑前 trace 补齐到 550,000 行后，重启时 `TRACE_MAX_ROWS=500_000` 保留策略裁剪到 499,869 行。夹具水位与保留上限冲突 | 夹具口径问题，不影响 Gate A 判定 |
| F3 | 主机同时运行其他栈，写入墙钟 2.2–23.6 秒偏高 | 本 Gate 判硬指标（不替换、不丢请求），软指标墙钟不作结论 |

第 2 次脚本尝试被最终跑次取代，未纳入证据。
