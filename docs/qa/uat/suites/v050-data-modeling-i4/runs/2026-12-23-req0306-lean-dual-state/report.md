# REQ-0306 × SPEC-007（I4 异步建模编排与样本预演）隔离 Docker `lean` 双态联调报告

| 字段 | 内容 |
|---|---|
| 验收日期 | 2026-12-23 |
| 夹具档位 | `lean`（`deploy/compose/docker-compose.postgres-demo.yml` + `deploy/compose/docker-compose.modeling.yml`，显式项目名 `-p lucy-i4-uat`，会话结束 `down` 保留 named volume） |
| Lucy 分支 / 提交 | `feat/req0306-i4-async-modeling`（Draft PR #208，基线 `656452a82` + compose 修复） |
| Moz 分支 / 提交 | `feat/spec007-i4-async-worker`（Draft PR #17，`aadd25d`） |
| 浏览器验证 | 不适用（`REQ-0306` 登记 `交互合同豁免`，纯 MCP 工具与 SPI 适配层，零 WebUI 变更） |
| 总体结论 | **PASS（功能合同双态实测通过；`v0.50.0` 能力测试 ≠ 可上线）** |

---

## 1. 联调过程发现并原地修复的配置缺陷

- **`deploy/compose/docker-compose.modeling.yml` 环境变量名对齐**：原稿使用 `LUCY_DATA_MODELING_ENDPOINT` / `LUCY_DATA_MODELING_TOKEN`，与 `webui/server/modules/data-modeling/config.ts` 实际读取的 **`LUCY_MODULE_DATA_MODELING_ENDPOINT`** / **`LUCY_MODULE_DATA_MODELING_TOKEN`** 不一致；同时将 `moz-spi` 升级为只读源挂载 `/moz-src:ro` 并在容器内拷贝至可写 `/tmp/moz-work`（安装 `pyyaml` + `psycopg[binary]`），既支持 `POST /spi/handoffs` 落盘 `.moz/jobs/` 与 `dw worker` 建档，又保证宿主机 `project-moz` 工作区零污染。

---

## 2. 双态端到端实测结果

| 阶段 | 验证场景 | 映射合同 | 实测结果 |
|---|---|---|---|
| **Phase 1（`enabled=false`）** | 仅启动 `docker-compose.postgres-demo.yml`，校验 `/api/livez`、`/api/readyz`、`/api/admin/data-modeling/status`、`tools/list` 与直调 `data_modeling_status` / `data_modeling_preview` | `SC-01`、`SC-09` | **PASS**：`livez=200`、`readyz=200`；管理端点返回 `DATA_MODELING_MODULE_DISABLED`；显式授权角色 `tools/list` 零暴露（0 个建模工具）；直调 fail-closed |
| **Phase 2A（`enabled=true` 鉴权与移交）** | 叠加 `docker-compose.modeling.yml` 启动双栈；校验普通只读角色零暴露且非法参触发 `REQ-0200` 鉴权先于参数校验；授权角色调用 `data_handoff_prepare(submit_async=true)`（表 `dataforai.superstore_orders`）并立即查 `data_modeling_status(handoff_id)` | `SC-02`、`SC-03`、`SC-06`、`SC-11` | **PASS**：`enabled=true`、`engineUnavailable=false`；只读角色零暴露且先鉴权拒绝；`handoff_id=ho_20261223_b6904d10`、`job_id=job_c77ca450b58c`、`intake_status=accepted`；`pre_worker_job_status=queued`；工具描述零 `moz` / `Project Lucy` 代号 |
| **Phase 2B（Moz Worker 执行与只读预演）** | 在 `lucy-i4-uat-moz-spi-1` 内执行 `dw.worker.run_worker(once=True)` 消费队列，再经 Lucy MCP 调用 `data_modeling_status(handoff_id)`、`data_modeling_status(product_id, refresh=true)` 与 `data_modeling_preview(product_id, limit=200)` | `SC-03`、`SC-04`、`SC-08`、`SC-10`、`SC-11`、`SC-12`、`T-BRIDGE-03`–`06` | **PASS**：Worker 成功建档并绑定 `product_id=p012`，严格停在 `in_review`；`gate_summary={check_result:PASS, row_policy_preservation:PASS, zero_leak:PASS}`；`data_modeling_preview(limit=200)` 硬夹紧至 `limit=50`，返回 `preview_only=true`、`publish_approval_required=true`、`row_policy_protected=false`，零内部代号 |
| **Phase 2C（故障隔离演练）** | 停止 `lucy-i4-uat-moz-spi-1` 容器，校验 Lucy `/api/livez`、`/api/readyz`、核心 `data_catalog_list`、`data_modeling_status(refresh=true)` 与 `data_handoff_prepare(submit_async=true)` | `SC-07`、`SC-09` | **PASS**：`livez=200`、`readyz=200`、`data_catalog_list` 零降级；`data_modeling_status` 诚实降级返回错误；`data_handoff_prepare(submit_async=true)` 优雅降级返回 `intake_status=degraded_local_only` 且完整保留 `lucy-to-moz.handoff.v1` 交接包 |
| **会话收尾** | `docker compose -p lucy-i4-uat down`（保留 named volume，不加 `-v`） | Compose 生命周期红线 | **PASS**：全部容器已停止并移除，临时密钥目录已清理 |
