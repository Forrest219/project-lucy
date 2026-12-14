# 2026-12-13 913 MiB 豁免诊断跑（DIAGNOSTIC）

| 元数据 | 内容 |
|---|---|
| 跑次类型 | **诊断跑／PASS WITH WAIVER（不是 PASS，不是发版证据）** |
| 授权 | 委托人 xingchen 2026-12-13 明确「豁免豁免」：接受 913 MiB 观测，并放宽监督器 RSS 阈值继续 |
| 候选 | `project-lucy:demo` @ `d5bdcb37a8fbcd2450e0ae859ca6074c08318313`（`gitDirty=false`） |
| 环境 | `lucy-w1a-scale`；`target-3m`；split＋WAL；2C／4Gi |
| 豁免范围 | HWS SC-01 的 RSS `<576 MiB`、零 `webui-replace`、503 计数；AWL-06／AWL-01 的合同外 503 判据 |
| 不豁免 | 保存必须真实落盘；真实 MCP 必须返回正确事实；`OOMKilled=false`；不得手工清锁冒充恢复；`AWL-10B` 仍 BLOCKED |
| 测试侧阈值 | `lucy-supervisor -rss-pause-mib 928 -rss-replace-mib 1024`（仅本诊断跑，通过测试专用 entrypoint 包装层注入） |
| 前序 FAIL | [2026-12-13 同栈串行 HWS／AWL](2026-12-13-codex-combined-hws-awl.md) 保持 FAIL，不被本跑次覆盖 |

## 结论

**HWS-01：PASS WITH WAIVER（诊断跑）**，但附带一个 post-save 稳定性 FINDING；不得写 `PASS`，不得作为功能收口或可上线证据。

### HWS-01 实测

| 判据 | 实测 | 判定 |
|---|---|---|
| 预览 `POST /api/admin/roles/preview-row-policy` | 200（约 3–4s） | PASS |
| `PATCH /api/admin/roles/uat_role_wide_3k` | 200，保存后回读含 `t_03200`（2,801 表） | PASS |
| 写窗并发展示读 | 18/18 `200`，零 503、零 `DISPLAY_SNAPSHOT_BUSY` | PASS |
| 同窗真实 MCP `lucy_query` | 26/26 返回 `1000` 行 | PASS |
| 还原 | `t_03200` 已移除，角色回到 2,800 表 | PASS |
| 容器 | `OOMKilled=false`，无容器重启 | PASS |
| 监督器 | 放宽 `pause=928 MiB`／`replace=1024 MiB` 后本窗无替换 | WAIVER |

### 追加 FINDING

- 保存完成后 60 秒门禁哨兵 **FAIL**：`event_loop_max=1270.874ms > 1000ms` 连续 5 个采样；`httpErrors=0`、`restartSignals=0`、`selfHealTriggers=0`。
- 该 FINDING 未在本次豁免范围内；即使 HWS-01 保存成功，也不能据此主张稳定性通过。
- 证据：[`inbox/uat-0143-0202-20261213/sentinel-post-hws01-summary.json`](../../../../../../inbox/uat-0143-0202-20261213/sentinel-post-hws01-summary.json)。

### 未跑

- `HWS-03`、Tier 2、Tier 3、AWL 写矩阵：**NOT RUN**。

### HWS-02 重叠写（FAIL／BLOCKED）

- 三路并发：A＝`uat_role_wide_3k` 加 `t_03200`；B＝`uat_role_001`；C＝`uat_role_002`；三者均走真实前台保存。
- A 保存 **200**，13.2s，16/16 并发展示读 200，MCP 31/31，已还原。
- B、C 在 180 秒内**未取得 preview 响应**，无有界排队后的 200，也无第三笔 `409 ACCESS_WRITE_BUSY` 的可证回执；同窗出现 503。
- 结论：`HWS-02` **FAIL／BLOCKED**（有界排队与第三笔诚实 409 未取证），停止后续 Tier 2／3 与 AWL 写矩阵。
- 原始证据：`hws02-a.log`、`hws02-b.log`、`hws02-c1.log`、`hws02/{a,b,c1}/report.json`。

## 7. 修复轮（2026-12-13）

### 已落地

- `webui/server/proxy/row-policy-preview.ts`：`computeCompleteImpact` 改为异步，并在受影响表／Agent 循环中每 256 条 `yieldToEventLoop()`，避免一次性长同步块。
- `webui/server/proxy/row-policy.ts`：`compileScopedRowGrant` 每 32 个 source、每 256 个 predicate 让出事件循环。
- 回归：`row-policy-preview-proof-routes`／`row-policy-patch-window`／`row-policy-product-entry` 共 **42/42** 通过；`tsc --noEmit` 通过。

### 修复验证

- 单次 `preview-row-policy`（2,801 表 wide role，`confirmationOnly`）：200，约 1.78s，响应 233KB；健康快照 event loop `p99=138.9ms`、`max=461.4ms`。
- 30 秒门禁哨兵 **PASS**（3/3 采样，`maxObservedEventLoopMs=461.373`）。
- 修复后 `HWS-01` 再跑：**PASS**（8.5s，12/12 展示读 200，MCP 25/25，保存含 `t_03200` 并已还原）。

### 仍未闭合

- 保存后 30 秒门禁哨兵仍 **FAIL**：`event_loop_max=1348.469ms > 1000ms`、`p99=400.556ms`；说明保存路径仍存在未定位的同步长块（`compileRole` 诊断仍见 1.1s 级总编译）。
- 镜像构建因 Docker Hub 元数据网络失败未完成；本轮验证通过测试专用文件注入运行容器，正式候选须在 CI／可用网络下重建。
- `HWS-02` 仍 **BLOCKED**：现有夹具只有 `uat_role_wide_3k` 一个行级策略角色，无法安全构造两笔行级策略写 + 第三笔超队；未用普通角色冒充。
- `HWS-03`、Tier 2／3、AWL 写矩阵仍 **NOT RUN**。
