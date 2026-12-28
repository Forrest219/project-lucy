# REQ-0333 腾讯云第 2 轮升级与压测报告（审计 720h 并发）

| 元数据 | 内容 |
| --- | --- |
| 文档名称 | REQ-0333 腾讯云第 2 轮升级与压测报告（审计 720h 并发） |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-28 |
| 撰写人 | Codex |
| 委托人 | 张兴晨 |
| 基于材料 | 腾讯云测试机 `124.222.172.229`、`project-lucy:req0333-amd64-e254d608435daaf0c84b2f34e0205c0c0f6364c0`、压测脚本（凭据仅内存读取，不入库） |
| 适用范围 | REQ-0333 `SC-01`/`SC-04` 的 Linux 实机升级与并发压测复测；不构成可上线/容量承诺 |
| 输出位置 | `docs/qa/uat/suites/req0333-audit-trace-month-window/runs/2026-12-28-tencent-r2/report.md` |

## 结论摘要

- 第 2 轮平滑升级成功：`project-lucy:local` 从 `1e9e29b6a`（0.45.0）升级到 **`e254d6084`**（0.45.0，`gitDirty=false`）；`verify_reuse.py --query` **PASS**（3400 源、角色、网关 MCP 均保持）；容器 `RestartCount=0`。
- 两轮相同压测（每轮 26 个请求：预热 3 + 并发 2/4/8 + 混合 6 + 恢复 3）结果一致：**19×200、7×`503 AUDIT_QUERY_BUSY`（预期 3 秒排队合同）、`AUDIT_TRACE_READ_TIMEOUT` 0、其它异常 0**。
- 全程健康采样（500ms 间隔）：`/api/readyz` 100% 200、`/api/health` 100% ok、`selfHeal.phase=normal`、uptime 连续无重启；压测期间 `eventLoop.p99 ≤ 43ms`、`maxMs ≤ 437ms`（第 1 轮摘要中的 9.99s 为冷启动 60s 窗口残值，窗口刷新后消失）。
- 升级后 20 分钟日志：`statusCode` 200×349、503×19（14 条为两轮压测的排队拒绝 + 启动期探针），`AUDIT_TRACE_READ_TIMEOUT` / `confirmed_stall` / `unclean_exit` 关键字 0。

## 环境与镜像

| 项 | 值 |
| --- | --- |
| 主机 | `VM-0-8-ubuntu`，Ubuntu 24.04.4，x86_64，2 vCPU / 3.6GiB |
| 数据 | `customer-config` bind mount 保留（`audit.sqlite` 约 4.5GB，720h 窗内约 38.8 万 turns） |
| 升级前镜像 | `project-lucy:pre-upgrade-20261228-r2-1e9e29b6`（sha `b6f1bdaecc71`，rev `1e9e29b6a`） |
| 升级后镜像 | `project-lucy:req0333-amd64-e254d608435daaf0c84b2f34e0205c0c0f6364c0` → `project-lucy:local`（sha `5a52a4a665da`，rev `e254d6084`，`gitDirty=false`，ELF 门禁 `node`/`tini`/runtime-python 均 x86-64） |
| 传输校验 | `lucy-amd64-e254d608….tar.gz` SHA-256 `725c4efa55b4f5a372502e4cde42d28d556054ef5f25619ad08e3c91c89b9761`（两端一致） |
| 回退标签 | `pre-upgrade-20261228-r2-1e9e29b6`（上一轮）与 `pre-upgrade-20261228-3da0b0fcc`（原始）均保留 |

## 升级步骤与校验

1. `docker load` + `sha256sum` 一致；打回退标签后 `docker tag … project-lucy:local`。
2. `docker compose -f docker-compose.yml -f deploy/compose/docker-compose.customer-config.yml up -d --force-recreate --no-deps --no-build lucy`（未触碰 `lucy-sim-gateway` 与 `customer-config`）。
3. `/api/readyz` 91s 后 200；`/api/health` 启动期 `degraded` 约 16s 后收敛为 `ok`，`gitSha=e254d608…`。
4. `verify_reuse.py --query`：health 200/40ms/ok、3400 源、10 连接、`sim_scale_reader` 3182 源/35 tools、网关 `nginx -s reload` rc=0、MCP initialize 1036ms / tools/list 241ms、smoke query 200（19.3s）→ **RESULT: PASS**。

## 压测设计与结果

- 脚本：登录后对 `GET /api/admin/audit/turns?traceSchema=1&source=all&hours=720&accessClass=all&limit=50&offset=0` 进行一次性预热 3 次，再依次执行 2/4/8 路并发（每路均同一 720h 查询）、混合窗口 6 路（720×2、720-unclassified、168、72、24）、恢复 3 次；全程 500ms 采样 `/api/readyz` 与 `/api/health`。
- 判定：`200` 通过；`503 AUDIT_QUERY_BUSY` 为既有 3 秒排队合同（单飞 Worker 满载时的预期拒绝，带 `Retry-After: 3`）；`AUDIT_TRACE_READ_TIMEOUT` 或其它状态为异常。

| 阶段 | 第 1 轮 | 第 2 轮 | 说明 |
| --- | --- | --- | --- |
| 预热 3×720h | 3×200（约 1.1–1.2s） | 3×200 | 暖读 |
| 并发 2 | 2×200，max 2350ms | 2×200，max 2357ms | 无排队拒绝 |
| 并发 4 | 3×200 + 1×`AUDIT_QUERY_BUSY`，max 3533ms | 3×200 + 1×busy，max 3470ms | 超出单飞吞吐即按合同拒绝 |
| 并发 8 | 3×200 + 5×`AUDIT_QUERY_BUSY`，max 3415ms | 3×200 + 5×busy，max 3668ms | 同上 |
| 混合 6 | 5×200 + 1×busy | 5×200 + 1×busy | 24h total 216、72h/168h total 55483、720h total 387988 精确 |
| 恢复 3×720h | 3×200（1.2–1.6s） | 3×200 | 压测后无残留阻塞 |
| 汇总 | 26 请求：19×200 / 7×busy / 0 timeout / 0 异常 | 同上 | `AUDIT_TRACE_READ_TIMEOUT` 0 |

## 健康、日志与连续性

- 健康采样：第 1 轮 51 样本、第 2 轮 46 样本；`readyz≠200` 0 次、`health.ok=false` 0 次、`selfHeal.phase` 恒为 `normal`；`uptimeS` 连续单调（97→126 / 144→170）。
- 事件循环：第 2 轮（窗口刷新后）`eventLoop.p99=42.8ms`、`maxMs=437.3ms`；第 1 轮摘要中的 `maxMs=9990.8ms` 出现在冷启动 60s 滑动窗口内（容器 uptime 约 37–97s），非压测期间主线程阻塞；压测期间 500ms 健康采样无超时。
- 容器状态：`docker inspect lucy-lucy-1` → `RestartCount=0`、`running=true`、`started=2026-12-28T03:36:26Z`。
- 日志：升级后 20 分钟 `statusCode` 200×349、503×19（14 条为压测排队拒绝，其余为启动探针）；`AUDIT_TRACE_READ_TIMEOUT`/`confirmed_stall`/`unclean_exit` 计数 0。

## 边界与未覆盖项

- 并发压测只覆盖管理端 720h 审计读与健康探针，未叠加 MCP 问询流量或配置重载（0319 现场复测由另行安排）。
- 7 条 `AUDIT_QUERY_BUSY` 是单飞 Worker + 3 秒排队预算的既有合同，不属缺陷，也不代表容量提升；本轮未调整任何并发/排队预算。
- 健康 `eventLoop.maxMs` 属 60s 滑动窗口统计，冷启动阶段数值需按窗口刷新后复核（本报告已分列说明）。
- 本报告为测试机实测记录，不构成上线放行或客户容量承诺。
