# RC2 联合验证报告 · hive-detail-recovery

- 时间窗：2026-12-14（本机 Docker）
- 执行者：Cursor CLI（候选重建 / site / 双应用 / MCP matrix / fault-rc2 / 清理）
- **独立审阅 FAIL**。[原生页面发布失败](frontend.md)，补参数调用不计入成功。另见[上传文件重开](retention.md)、[离线消费端](consumers.md)与[审阅结论](../../../../../../reviews/2026-12-14-hive-detail-cr.md)。
- 工作树跑次：见 `inbox/mj270/tasks/rc2-run-dir.txt`（`candidate/runs/rc2-20261214T110026Z`）

## 候选与环境

| 项 | 值 |
|---|---|
| 镜像标签 | `project-lucy:hd-1214-rc2-7a0a223f` |
| 镜像 ID | `sha256:ad583f28dd778eeafe5729febe3957a83ed411e5ac0b2e93acb21f97410c5307` |
| 绑定摘要 | `2f303b98147b86e0…`（`evidence.rc2/worktree-bind.json`） |
| 提交 | `7a0a223f45845a15008970be8b89719db2336d2c-dirty` |
| RC1 镜像保留 | `sha256:a7b784f1780994fb24f8e2d1f8106aa57533237adfe3b4a1f1a7706099651be8`（未覆盖） |
| 主应用 | `127.0.0.1:55314` / MCP `58014` · compose `-p lucy-hd-1214` |
| 对照应用 | `127.0.0.1:55315` / MCP `58015` · `-p lucy-hd-1214-control` · **无故障挂载** |
| Site | `-p lucy-site-hd-1214` 复用卷；`SITE_SKIP_APPLY=1`；verify **2332** |
| Init | **跳过**（复用 F2 named volume） |
| `project-lucy` demo | 全程保留 healthy |

## 正常臂

| 检查 | 结果 | 退出码 / 证据 |
|---|---|---|
| 候选构建 `build-candidate.sh execute` | OK | 0 · `evidence.rc2/` |
| 镜像校验 | OK | 0 |
| site ensure_dw + verify | OK · rowTotal=2332 | `site-verify-summary.json` |
| 双应用 ready | OK | `rc2-ready.txt` |
| 健康 / 读来源 / 合法明细 | OK · adapter=`lucy_doris_raw_detail` | `runs/.../health/` |
| run-matrix 串行 12 | **12/12** | `matrix-stats.json` |
| run-matrix 并发 270 | **270/270** | 同上；INCLUDE_FAULT=0 |
| DS hide→拒绝命名隐藏列 / 可见列可查→restore | OK | matrix `visibility.log` / `discover.log` |

计时（EX-01 留证，非 MIP 判据）：serial P50≈4.34s P95≈5.09s；load P50≈6.48s P95≈8.92s max≈18.2s。

## 故障臂（fault-rc2）

### 注入语义（预检）

- `127.0.0.1:9`：**连接拒绝**（ECONNREFUSED）→ 期望 `connect`/`driver_error`；**不是**握手无限等待。
- 真握手停顿（accept without greeting）：仅 **loopback-verify.mjs** 证明（本机 exit 0）。
- `handshake-delay`：**post-connect sleep**（连接成功后、SWITCH/读前）。
- `query-delay`：**response stream pause→resume**（协议延迟，非 Connection.pause）。
- `disconnect` 栈注入：受控 **client stream.destroy**；对端真断仅 loopback。
- overlays **无写计数**（无 INSERT/UPDATE/DELETE/写文件）。

### 首跑（保留）

- 目录：`…/fault-rc2-first/`
- 缺陷：`docker exec node -` 把 `argv[1]=="-"` 当 traceId → 审计回读全空（工具 bug）。
- 修正 argv 后按原 traceId 回读：**width/stale 均为 `directRead=sent`**；handshake-stall=`connect/driver_error`；catalog-reject=`catalog_switch`；query-stall=`read/deadline/unconfirmed`。
- disconnect 首跑：destroy 后无 recovery → **FAIL（正确拒绝）**；见 `fault-first-rejudge.json`。

### 夹具修补（仅 `inbox/mj270/fault-rc2/`，未改产品）

1. 审计 `process.argv[2]`。
2. disconnect：首行后 destroy；`query-end` 若仍被驱动送满行，**禁止 `finish({rows})` 判成功**，强制 `read`/`interrupt`/`unconfirmed`。
3. expectations：width/stale 增加 `directReadAnyOf:["sent"]`（CR 补强，不降低判据）。

### 复跑与取证有效性

[首次修正审计后的复验](../../../../../../reviews/evidence/2026-12-14-hive-detail-cr/fault-rc2-retry.json)验证两类短延迟成功，连接拒绝、切库拒绝、读取超时、列宽与视图异常均无部分行，解除后同参成功。width 和 stale 的直读状态均为 sent。

该轮客户端断流未能先于正常终态，实收 5 行。retry2 在查询正常结束的回调里强制写入预期的中断结果。**拒收 retry2 的断连结论**，归档的 retry2 文件仅保留脚本原始记录，不计通过。另行执行的[真实服务端首行后断连](peer.md)通过，Docker 端到端断连仍缺有效证据。现场间歇故障根因待定位。

## 清理结果

- `lucy-hd-1214` / `lucy-hd-1214-control` / `lucy-site-hd-1214` 容器 = 0
- named volume 保留（含 F2 app state 与 site 数据卷）
- `project-lucy` demo = healthy
- RC1 / RC2 镜像均保留
- 回执：`inbox/mj270/tasks/rc2-cleanup.txt`
