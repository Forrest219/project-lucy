# 2026-12-13 同栈串行 HWS／AWL 跑次（HWS-01 FAIL）

| 元数据 | 内容 |
|---|---|
| 套件 | `UAT-SUITE-HIGH-WATERMARK-503-504-STRESS`（REQ-0202）＋ `UAT-SUITE-AUTHORIZATION-WRITE-LIVENESS`（REQ-0143） |
| 执行时间 | 2026-12-13 12:00–12:25 CST（Asia/Shanghai） |
| 执行人 | Codex（委托人 xingchen 2026-12-13 授权 12:00 起执行） |
| 候选 | `project-lucy:demo` @ `d5bdcb37a8fbcd2450e0ae859ca6074c08318313`；`gitDirty=false`；imageId `sha256:79ab78a80662b2fad07dc7e888347285e46e2c54c90d202ed1f5f8bef5d9706b` |
| 环境 | OrbStack；`lucy-w1a-scale`；`lucy-w1a-scale_lucy-demo-data`（`profile=target-3m`）；split＋WAL；`customer-stability` 2C／4Gi |
| 覆盖 | `HWS-R0`＋`AWL-R0` 共同基线；`HWS-01`；`HWS-02`／`HWS-03` 未跑；Tier 2／Tier 3 未跑；AWL 写矩阵未跑 |
| 判定 | **HWS-01 FAIL（Tier 1 一票否决）**；AWL 未执行（admission pause 阻塞）；历史 awl-r2 FAIL 保留；不主张功能收口或可上线 |
| 原始证据 | [`inbox/uat-0143-0202-20261213/`](../../../../../../inbox/uat-0143-0202-20261213/)（`evidence/`、`hws01/`、`hws03-pds08/`、`sentinel-summary.json`、`sentinel.jsonl`） |

## 1. 开跑基线（HWS-R0／AWL-R0）

- 镜像 `BUILD_REVISION` 与 `imageId` 一致；容器三进程树在线（supervisor／ktx-daemon／lucy-mcp-proxy／lucy-control-plane）。
- `npm run uat:scale-baseline:check:target-3m` 退出 `0`：启用表 8,015、Schema 41、连接 12、Role 224、Agent 563、凭据 1,689、RLS 200、宽 Role 2,800；Hive 2 项 SKIPPED；追踪行 500,000 为 WARN。
- `AWL-R0` 45 秒基线 **PASS**：10/10 采样 livez／readyz／health 全 200；`eventLoop.p99Ms` 最大 35.5ms、`maxMs` 最大 487ms；真实 MCP `lucy_query` 10/10 返回 `1000` 行。
- 伴随哨兵 `stability-sentinel --mode=gate` 84 采样，最终 **FAIL**：`http_availability` 1 次（04:07:03）、`unexpected_restart` 1 次（uptime 346s→15s）；最大 p99 179ms、最大 event loop 596ms。

## 2. HWS-01 宽角色保存窗（FAIL）

### 执行

- 真实前台 Chrome `1920×1080` 打开 `/admin/roles/uat_role_wide_3k`（2,800 表、200 行级策略、875 Agent 引用）。
- 在「可访问的表」Tab 搜索并勾选 `t_03200`，触发「保存权限配置」→ 预览抽屉 → 确认。
- 预览请求体捕获：2 个 selector、2,801 个表名（含 `t_03200`），为 +1 放宽草稿。
- 写窗内每 200ms 轮询 `/api/admin/roles` 与 `/api/admin/agents`，并持续执行真实 MCP `lucy_query`。

### 结果

| 判据 | 实测 | 判定 |
|---|---|---|
| 预览／PATCH 200 | 4 次 `PATCH /api/admin/roles/uat_role_wide_3k` 均返回 200（1.4–3.5s） | 部分满足 |
| 保存落盘 | 回读 WAL 与 legacy `access.yaml` 均仍为 2,800 表，无 `t_03200`；UI 未到达「已保存」 | **FAIL** |
| 控制面 RSS 树 `<576 MiB` | 峰值 **913 MiB**；`budget_rss_replace` 于 04:06:58 触发（generation 15） | **FAIL** |
| 零 `webui-replace` | `child_replace` 1 次（`reason=rss-replace`），generation 15→16 | **FAIL** |
| 并发展示读 503 = 0 | 日志 `503` 64 次；`429 WORKLOAD_CAPACITY_BUSY` 46 次；admission pause 11 次 | **FAIL** |
| 同窗纯 MCP | 398/398 返回 `1000` 行 | PASS |
| OOM／容器重启 | `OOMKilled=false`，容器 `RestartCount=0` | PASS |

### 失败时间线

- 04:06:56：`budget_admission_pause`，RSS 树 888 MiB。
- 04:06:58：`budget_rss_replace`，RSS 树 956,870,656 B（913 MiB）；`child_replace` generation 15（`reason=rss-replace`）。
- 04:07:02：旧控制面 `child_exit`（signal=aborted）；04:07:02 新 generation 16 启动；04:07:07 ready。
- 04:07 后持续出现 admission pause／resume；04:18:06 最后停在 pause。
- 04:18:06 的 pause marker：`{"paused":true,"reason":"rss-tree","rssTreeBytes":676716544,"pauseAtBytes":603979776}`。

### 结论

HWS-01 **FAIL**，违反对靶硬门：宽角色预览／保存窗内控制面 RSS 树突破 576 MiB，触发 `rss-replace` 与 admission pause；治理读持续 429，保存未稳定落盘，并出现 64 次 503。数据面 MCP 同窗保持 398/398 正常，说明故障集中在控制面。

## 3. HWS-02／HWS-03／Tier 2／Tier 3

Tier 1 一票否决，按 Spec 立即停跑：

- `HWS-02`：**NOT RUN**。
- `HWS-03`：**NOT RUN**。同日 PDS-08 浏览器校准仅作旁证（行级策略面板可稳定、勾选切换最大 1.3ms、保存体与草稿 2,797 表一致）；其网络窗口混入「可访问的表」Tab 请求，不能单独作为 HWS-03 判定。
- Tier 2（`HWS-04`／`HWS-05`）：**NOT RUN**。
- Tier 3（`HWS-06`／`HWS-07`）：**NOT RUN**；`target-10k` 未启动。

## 4. 残留状态与清理

- 未手工删除 `lucy-control-plane.admission-pause`，未手工清锁或重启冒充恢复；证据已封存。
- 栈已按下述计划 `docker compose down`，保留 `lucy-w1a-scale_lucy-demo-data` named volume；pause marker 仍在卷内，后续运行前须由产品恢复路径处理并记录。
- 未修改产品运行代码与导航 IA。

## 5. 下一步

1. 以本跑次为 P0 证据，定位宽角色预览／保存导致控制面 RSS 树膨胀与 `rss-replace` 的根因；修复前不再重跑 HWS。
2. 修复后重跑 `HWS-01`；通过后再进入 `HWS-02`／`HWS-03` 与 Tier 2。
3. AWL 写矩阵在 admission pause 清除、候选稳定后另跑；`AWL-10B` 仍为 BLOCKED。
