# 2026-12-14 S5 缺口归档清单

| 元数据 | 内容 |
|---|---|
| 文档类型 | S5 缺口归档（Archive） |
| 日期 | 2026-12-14 |
| 委托人 | xingchen |
| 候选 | `project-lucy:s5-clean` @ `d185e3557fb28857ae36546e89cd6f0c2fa9d992`（`gitDirty=false`） |
| 环境 | OrbStack；`lucy-w1a-scale`；`target-3m`／`target-10k`；split＋WAL；2C／4Gi |
| 范围 | REQ-0202（HWS）＋ REQ-0143（AWL）＋ Tier 3 |
| 判定 | **不主张可上线**；HWS 与 AWL 各自独立判定，不合并 PASS |

## 1. HWS（REQ-0202）

| 用例 | 判定 | 关键证据 |
|---|---|---|
| HWS-R0 | PASS | 水位 check=0、三进程树在线 |
| HWS-01 宽角色保存 | **PASS WITH FINDING** | 预览／PATCH 200、保存含 `t_03200`、16/16 展示读、MCP 20/20、已还原；伴随哨兵 1 次单点 `event_loop_max=1055.916ms`，15s 沉降后 PASS（224.788ms／p99 30.048ms） |
| HWS-02 三路重叠写 | **FAIL（语义差异）** | 1×200、1×409 `baseline_changed`、1×409 `ACCESS_WRITE_BUSY`；失败笔重试均 200；只落盘一次 |
| HWS-03 行级策略 Tab | **PASS WITH FINDING** | Tab 69ms、5s 内模板／预览 POST=0、单表搜索 200／677ms；admission-pause 503（branding／page-view）FINDING；长 SSE NOT RUN |
| HWS-04／05 Tier 2 | **PASS WITH FINDING** | 20 路并发 20/20；4C／4Gi 热 p50 1,811ms；4C／8Gi 冷后哨兵 `event_loop_max=387ms`／`p99=93.5ms`；2C 档 `event_loop_max=1,324ms` FINDING |
| **HWS-06 Tier 3 冷启** | **PASS WITH GAP** | `check:target-10k` PASS（发现表 20,001、启用表 8,015、宽 Role 5,000）；冷启 11s、零 replace／startup_deadline、5 分钟哨兵 PASS（`event_loop_max=396ms`／`p99=115.8ms`）、前台 `wide_5k` 200（0.4s） |
| HWS-07 批量启用 | **BLOCKED** | `/api/admin/tables` 503 `ACCESS_GUARD_SYNC_UNAVAILABLE`（split 只读写 API） |

## 2. AWL（REQ-0143）

| 用例 | 判定 | 关键证据 |
|---|---|---|
| AWL-R0 | PASS | 45s 基线，10/10 采样 200，MCP 10/10 1,000 行 |
| AWL-01 只改工具／只改表 | PASS WITH GAP | 200／4,661ms、200／7,483ms；48 采样零 503 |
| AWL-02 重叠保存 | PASS WITH GAP | 1×200＋1×`baseline_changed`＋1×`ACCESS_WRITE_BUSY`（Retry-After 5s），重试均 200 |
| AWL-03 在途查询 | PASS WITH GAP | 两 Token 各 5 次 1,000 行、零 5xx |
| AWL-04 编译去重 | PASS WITH GAP | 5 并发 preview 5/5、`compileRole` 23 次、`compileMs` 1,173ms、`eventLoopP99` 190ms、`OOMKilled=false` |
| AWL-05 假死 | PASS WITH GAP | `SIGSTOP` control-plane → 10,000ms 检测 → `KILL` → 新 PID 1099 → `/health=200`；KTX PID 230 保持 |
| AWL-06 业务 503 | **PASS** | 业务查询零 503（HWS-01 398/398＋20/20、AWL-01 48/48、AWL-03 10/10、Tier 2 20/20） |
| AWL-07 撤权 | **BLOCKED** | `getAccessConfig({fresh:true})` 返回 3,200 张已提交快照（磁盘 5,000 张）→ `table_forbidden: t_00001` |
| AWL-08 前台 | **FAIL** | 预览 2,817ms／保存 4,979ms（>2s）；保存落盘 2,801 |
| AWL-09 幂等性 | PASS WITH GAP | 首次 200、第二笔 409 `RACS_IDEMPOTENCY_PAYLOAD_MISMATCH`、只落盘一次、还原 200 |
| AWL-10A 主循环假死 | PASS WITH GAP | 复用 AWL-05 |
| AWL-10B 健康 200 停滞 | **BLOCKED** | 缺受控注入能力；不得用 `SIGSTOP` 冒充 |
| AWL-10C／10D | **NOT RUN** | 长写进展／等槽空闲反向对照 |
| AWL-11 条件用例 | **NOT RUN** | 仅授权后触发 |

## 3. 剩余缺口与责任方

| 缺口 | 归并到 | 责任方 | 解除条件 |
|---|---|---|---|
| AWL-07 撤权 | REQ-0260 缺陷 A | 产品（`access-config.ts`） | `getAccessConfig({fresh:true})` 真正重读磁盘 |
| AWL-08 前台 | REQ-0260 缺陷 B | 产品（`row-policy-preview.ts`） | preview／save 各 ≤2s、切片 ≤100ms |
| AWL-10B／C／D | REQ-0260 缺陷 C | 测试台 | 健康 200 停滞受控注入 |
| HWS-07 批量启用 | 环境 | 运维 | 提供可写栈（非 split 只读） |
| AWL-11 | 条件 | 委托人 | 仅在 WAL 切源等前置全部通过后触发 |

## 4. 已归并的产品缺陷 Spec

[REQ-0260 授权配置缓存失效与宽角色写时延](../specs/lucy-20261214-access-config-cache-and-wide-role-latency-spec.md)：定义 AC-A1–A3、AC-B1–B4、AC-C1–C4，S1 草案，实现需独立授权（含第 4 次镜像重建）。

## 5. 证据索引

**HWS**
- [s5-clean HWS-01](qa/uat/suites/high-watermark-503-504-stress/runs/2026-12-13-codex-s5-clean.md)
- [HWS-02 三路重叠写](qa/uat/suites/high-watermark-503-504-stress/runs/2026-12-13-codex-hws02-overlap.md)
- [HWS-03 行级策略 Tab](qa/uat/suites/high-watermark-503-504-stress/runs/2026-12-13-codex-hws03-row-policy.md)
- [Tier 2 冷穿透](qa/uat/suites/high-watermark-503-504-stress/runs/2026-12-13-codex-tier2-cold.md)
- [Tier 3 万表冷启](qa/uat/suites/high-watermark-503-504-stress/runs/2026-12-13-codex-hws06-hws07-tier3.md)

**AWL**
- [AWL-01](qa/uat/suites/authorization-write-liveness/runs/2026-12-13-codex-awl01-tool-table.md)
- [AWL-02](qa/uat/suites/authorization-write-liveness/runs/2026-12-13-codex-awl02-overlap-retry.md)
- [AWL-03](qa/uat/suites/authorization-write-liveness/runs/2026-12-13-codex-awl03-inflight.md)
- [AWL-04](qa/uat/suites/authorization-write-liveness/runs/2026-12-13-codex-awl04-compile-dedup.md)
- [AWL-05](qa/uat/suites/authorization-write-liveness/runs/2026-12-13-codex-awl05-fake-death.md)
- [AWL-06](qa/uat/suites/authorization-write-liveness/runs/2026-12-13-codex-awl06-business-503.md)
- [AWL-07 BLOCKED](qa/uat/suites/authorization-write-liveness/runs/2026-12-13-codex-awl07-revoke-blocked.md)
- [AWL-08 FAIL](qa/uat/suites/authorization-write-liveness/runs/2026-12-13-codex-awl08-frontend.md)
- [AWL-09](qa/uat/suites/authorization-write-liveness/runs/2026-12-13-codex-awl09-idempotency.md)
- [AWL-10 分段](qa/uat/suites/authorization-write-liveness/runs/2026-12-13-codex-awl10-split.md)

## 6. 结论

- HWS 与 AWL 写矩阵已各自收口到「功能 PASS＋明确 gap」。
- 所有剩余 gap 已归并为 **REQ-0260** 三个可执行缺陷。
- **不主张可上线**；下一版本需先实现 REQ-0260 并重跑 AWL-07／08／10B。
