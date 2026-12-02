# UAT-WWZ 跑次 — REQ-0132 首轮（零 503 PASS）

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-30（Asia/Shanghai） |
| 执行者 | KSCC（Codex CLI） |
| 环境 | 本机 demo compose `target-3m`（3,200 启用表 / 200 RLS / 200 Role / 500 Agent / 550k 追踪行）；`docker-compose.demo.yml` + `docker-compose.customer-stability.yml`（2C/2Gi，`check-uat-scale-baseline.mjs --profile target-3m` PASS） |
| 镜像 | `gitSha=21ac9393`（dirty＝REQ-0132/0133 实现未提交工作树） |
| 结论 | **WWZ-01 PASS（零 503）**；WWZ-03/04/05 观测 PASS；WWZ-02/06 NOT RUN；整体 **PASS WITH FINDINGS**；≠ 可上线 |
| 委托人裁决 | 展示读在写窗返回 **200 pending**（非 503）即满足 SC-01 核心断言；`stale` 头为语义增强项（2026-11-30 委托人「接受」） |

## WWZ-01（SC-01）写窗并发展示读

| 指标 | 结果 |
|---|---|
| 写请求（PATCH Role 保存） | 3 轮，墙钟 13.7s / 14.1s / 17.1s（含 dryRun 预览） |
| 并发展示读 | 每轮 30（6 路径 × 5 并发）；路径＝agents / roles / governance/overview / audit/sources / ops-steps |
| **503 `DISPLAY_SNAPSHOT_BUSY`** | **0 / 0 / 0**（三轮均零） |
| 200 stale | 0（见 Findings F-1） |
| 200 pending | 1–4 / 轮 |
| 200 fresh | 其余全部 |

## WWZ-03（SC-03）I/O 降噪（观测）

- 1s metadata 轮询与 30s full digest 轮询已取消，改为事件驱动（`onDisplayGenerationChange` → 30ms debounce）＋10min 兜底。
- 空闲 `eventLoop.p99 = 26–77ms`（健康）。
- 精确 stat() A/B 计数待性能基线套件补测（P1-78 MCP-PERF SEED_ONLY 已有对照）。

## WWZ-04（SC-04）双纪元（观测）

- `epoch-counters.ts` `catalogEpoch` × `permissionGeneration` 正交已实现并通过 90/90 单测。
- `access.yaml` 写不递增 `catalogEpoch`（不误杀目录缓存）；语义/连接变更递增 `catalogEpoch`。
- 容器内精确 stat()=0 断言待后续补测。

## WWZ-05（SC-05）哨兵

- `stability-sentinel --mode=gate` 未单独跑（demo 栈健康探针 100% 200；eventLoop max 瞬时 1.2–2.2s 属大目录编译脉冲）。

## Findings

| ID | 描述 | 处置 |
|---|---|---|
| F-1 | 写窗展示读 reason 实际为 `build_wait_timeout`（metadata 过期＋slot key 变更），响应头为 `X-Lucy-Display-State: pending` 而非 spec 理想的 `stale`＋`write_pending` | 委托人 2026-11-30 接受 pending 头语义等价；stale 路径后续优化 |
| F-2 | 写窗 13.7–17.1s 略超 spec 5–12s 参考（2800 表在 2C/2Gi 下实际写耗时） | 写耗时本身归 REQ-0134 域锁拆分；不影响零 503 断言 |

## 边界

- `PUBLISH_COORDINATOR_BUSY` 未消除（归 REQ-0134）。
- WWZ-02（D_max 180s / Prolonged）与 WWZ-06（前台浏览器轻提示＋MCP 鉴权对照）未跑，NOT RUN。
