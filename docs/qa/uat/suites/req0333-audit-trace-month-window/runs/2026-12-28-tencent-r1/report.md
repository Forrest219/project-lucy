# REQ-0333 腾讯云第 1 轮实测报告（审计 720h 月窗）

| 元数据 | 内容 |
| --- | --- |
| 文档名称 | REQ-0333 腾讯云第 1 轮实测报告（审计 720h 月窗） |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-28 |
| 撰写人 | Codex |
| 委托人 | 张兴晨 |
| 基于材料 | 腾讯云测试机 `124.222.172.229`、`project-lucy:req0319-amd64-1e9e29b6adad5a06c200e9dfe3fb0b7c3011777c`、`lucy-cloud-webui.txt` 凭据（不在本文记录） |
| 适用范围 | REQ-0333 `SC-01`/`SC-02` 的 Linux 实机复测（真实 4.5GB 审计库）；不构成可上线结论 |
| 输出位置 | `docs/qa/uat/suites/req0333-audit-trace-month-window/runs/2026-12-28-tencent-r1/report.md` |

## 结论摘要

- 升级前（`0.44.2` / `3da0b0fcc`）：`GET /api/admin/audit/turns?hours=720&accessClass=all&...` 约 34–36 秒后返回 `503 AUDIT_TRACE_READ_TIMEOUT`；`accessClass=interactive` 同窗同样超时。
- 升级后（`0.45.0` / `1e9e29b6`）：同一真实库、同一查询 **HTTP 200**，冷读 3258ms、暖读 1092ms；连续 10 次全部 200（min 1095ms / median 1186ms / max 1416ms）；并发两路均 200（1209ms / 3142ms）；`total=393836` 精确、`totalExact=true`、`partialScan=false`。
- 升级后 20 分钟窗口日志中 `AUDIT_TRACE_READ_TIMEOUT` 与 `AUDIT_QUERY_BUSY` 均为 **0**；4 条 503 全部来自启动期 `/api/readyz` 探测（17:43:31–17:43:35），非用户请求。
- 复用校验 `verify_reuse.py --query` **PASS**：`/api/health` 200/`ok`、3400 源、10 连接、角色 `sim_scale_reader`（`sim_scale_a`/`sim_scale_b`，3182 源，35 tools）不变、网关 MCP `initialize`/`tools/list` 200、小聚合查询 200；容器重启计数 0。

## 环境与镜像

| 项 | 值 |
| --- | --- |
| 主机 | `VM-0-8-ubuntu`，Ubuntu 24.04.4，x86_64，2 vCPU / 3.6GiB（可用约 2.0GiB），根盘可用 30G |
| 部署方式 | `/home/ubuntu/lucy`，`customer-config` bind mount 保留；只替换 `project-lucy:local` 镜像后 `up -d --force-recreate --no-deps --no-build lucy` |
| 升级前镜像 | `project-lucy:pre-upgrade-20261228-3da0b0fcc`（原 `project-lucy:local`，sha `875b84e04d7e`，revision `3da0b0fcc69c52afbb03e3a228ca68fefe77d051`，版本 0.44.2） |
| 升级后镜像 | `project-lucy:req0319-amd64-1e9e29b6adad5a06c200e9dfe3fb0b7c3011777c`（`project-lucy:local`，sha `b6f1bdaecc71`，revision `1e9e29b6adad5a06c200e9dfe3fb0b7c3011777c`，版本 0.45.0，`gitDirty=false`） |
| 同源关系 | 与本机 arm64 `project-lucy:uat-req0319` 同一提交 `1e9e29b6a`；amd64 经 buildx builder `lucy-amd64` 构建，ELF 门禁 `node`/`tini`/runtime-python 均为 x86-64 |
| 传输校验 | 压缩包 `lucy-amd64-1e9e29b6….tar.gz` SHA-256 `41a864fea9a2fbfb043495489815f8e093af1c5b910d6a5da8ce284a8370780d`（两端一致） |
| 数据 | `customer-config/.ktx-ui/audit.sqlite`（约 4.5GB）；`access_log` 471,458 行，720h 窗内 406,630 行；`call_access_class`：`interactive` 461,087 / `NULL` 10,416 |
| 索引 | 含 `idx_al_ts_duration`、`idx_al_ts`、`idx_al_access_class_ts` 等 26 个索引 |

## 升级与验收步骤（已执行）

1. `sha256sum` 校验上传包一致后 `docker load`，打回退标：`project-lucy:pre-upgrade-20261228-3da0b0fcc`。
2. `docker tag project-lucy:req0319-amd64-1e9e29b6… project-lucy:local`。
3. `cd /home/ubuntu/lucy && docker compose -f docker-compose.yml -f deploy/compose/docker-compose.customer-config.yml up -d --force-recreate --no-deps --no-build lucy`（未触碰 `lucy-sim-gateway`、`customer-config`、`.env`、secrets）。
4. 等待 `GET /api/readyz` 返回 200（冷启动 88s），`/api/health` 由启动期暂态 `degraded` 收敛为 `ok`，确认 `gitSha=1e9e29b6…`、`productVersion=0.45.0`。
5. `python3 /home/ubuntu/lucy-sim/upgrade-kit/verify_reuse.py --query` → `RESULT: PASS`（含网关 `nginx -s reload`）。
6. 管理员登录后对 `GET /api/admin/audit/turns?traceSchema=1` 执行多窗口与重复/并发查询（结果见下表）。

## 720h 月窗复测结果

查询模板：`hours=720&accessClass=all&limit=50&offset=0&traceSchema=1&source=all`

| 查询 | 结果 | 耗时 | 说明 |
| --- | --- | ---: | --- |
| 升级前 720h-all（旧镜像 `3da0b0fcc`） | 503 `AUDIT_TRACE_READ_TIMEOUT` | ~34–36s | 客户端侧超时后返回错误；SQL 探针显示规划器选非覆盖 `idx_al_ts` |
| 升级前 720h-interactive（旧镜像） | 503 `AUDIT_TRACE_READ_TIMEOUT` | 30s+ | 同上 |
| 升级后 720h-all 冷读（第 1 次） | **200** | 3258ms | `total=393836`，`rows=50`，`totalExact=true`，`partialScan=false` |
| 升级后 720h-all 暖读（第 2 次） | **200** | 1092ms | `total=393836` |
| 升级后 720h-all 连续 3 次 | 200 / 200 / 200 | 1180 / 1176 / 1315ms | `total=393827` |
| 升级后 720h-all 连续 10 次 | 10/10 200 | min 1095 / median 1186 / max 1416ms | `total` 393824→393821（窗口边界自然滑出） |
| 升级后 720h-all 并发 2 路 | A 200 / B 200 | 1209ms / 3142ms | 无互锁、无许可泄漏迹象 |
| 升级后 24h-all | **200** | 1445ms | `total=155` |
| 升级后 72h-all | **200** | 653ms | `total=61319` |
| 升级后 168h-all | **200** | 213ms | `total=61319` |
| 升级后 720h-interactive | **200** | 953ms | `total=0`；旧库无 `inquiry_base_access_class` 列，turn 口径归 `unclassified`（既有口径，非本次回归） |
| 升级后 720h-unclassified | **200** | 1754ms | `total=393828`，与 `all` 口径吻合 |

## 接口合同与日志证据

- `traceSchema=0` → 400 `AUDIT_TRACE_SCHEMA_UNSUPPORTED`（既有合同）。
- `offset=50` 但没有 `readToken` → 400 `AUDIT_TRACE_QUERY_INVALID`（既有分页合同）。
- 升级后 20 分钟容器日志：`statusCode` 统计 200×98 / 503×4 / 400×2；4 条 503 为启动期 `/api/readyz`（17:43:31–17:43:35，响应 1–8ms），由 Docker 健康探针在依赖未就绪阶段触发；用户请求 0 条 503。
- `AUDIT_TRACE_READ_TIMEOUT` / `AUDIT_QUERY_BUSY` 关键字计数：0。
- `docker inspect lucy-lucy-1`：`RestartCount=0`，`State.Running=true`。

## 边界与未覆盖项

- 本轮只覆盖 REQ-0333（审计 720h 月窗与既有查询合同）；REQ-0319 的重载排空/SSE 通知在腾讯云的现场复测由专人另行执行，不在本轮结论内。
- `accessClass=interactive` 在本库因缺少 `inquiry_base_access_class` 列而有 0 行，不能据此评价 interactive 分类性能；该口径由旧库 schema 决定。
- 本轮未执行 `UAT-0333-03` 的 `--inject-event-lag` 负控（已在本地 2C/4Gi 隔离栈验证），腾讯云现场未注入故障。
- 本报告仅为测试机实测记录，不构成上线放行或客户交付结论。

## 复现要点（不含凭据）

- 查询脚本使用 `config_for_agents/lucy-cloud-webui.txt` 中的地址与账号密码在内存登录，不把密码写入仓库或日志。
- 重新测量时可执行：`node` 脚本登录后对 `/api/admin/audit/turns?hours=720&accessClass=all&limit=50&offset=0&traceSchema=1&source=all` 计时，并对比 `docker logs lucy-lucy-1` 的 `statusCode` 与错误码计数。
- 回退路径：`docker tag project-lucy:pre-upgrade-20261228-3da0b0fcc project-lucy:local` 后执行同一 `docker compose … up -d --force-recreate --no-deps --no-build lucy`，再跑 `verify_reuse.py --query`。
