# v0.50.0 可开关数据加工增值模块（REQ-0248 / REQ-0249 / REQ-0250）隔离 Docker `lean` 双态实机 UAT 报告

| 元数据 | 内容 |
|---|---|
| 验收日期 | 2026-12-22（Asia/Shanghai） |
| 验收范围 | `REQ-0248`（I1 Handoff）、`REQ-0249`（I2 Staging & 行权预填）、`REQ-0250`（I3 新鲜度/血缘透传与统一体验）+ 对侧 `project-moz` `SPEC-006` 只读 SPI sidecar |
| 候选分支 / SHA | `feat/req0249-0250-wave2`（PR #193 Draft）· `7aefbd34fe068fa0339d1e51abffc24b93487781` |
| 候选镜像摘要 | `project-lucy@sha256:0a1997ace9a65eb1e29a6f19ef3d5ec83a2802b6f535465dfeb950e30e0656f1`（`linux/arm64`，`BUILDX_BUILDER=default`） |
| 夹具档与编排 | 最低充分档 **`lean`**（`deploy/compose/docker-compose.postgres-demo.yml` + 伴生叠加 `deploy/compose/docker-compose.modeling.yml`，显式项目名 `-p lucy-modeling-uat`；结束后已 `down` 并保留 named volume `lucy-modeling-uat_lucy-postgres-demo-data`） |
| 执行方式 | 隔离 Docker 双态实机 API/MCP（`ksxc exec` 执行）+ 真实前台浏览器 `1920×1080` 验证与分列计时 |
| 综合判定 | **PASS WITH FINDINGS**（Arm 1 关闭态零足迹、Arm 2 开启态全链路含真实 `reloaded=true` 落盘与 `moz-spi` 故障隔离、前台浏览器 `1920×1080` 验证全部通过；保留 1 项产品侧管理写缺口 Finding `F-01`，见 §4；**≠ 可上线**） |

---

## 1. 交付编排产物

- **伴生 Compose 叠加文件**：[`deploy/compose/docker-compose.modeling.yml`](../../deploy/compose/docker-compose.modeling.yml)（基础 `docker-compose.postgres-demo.yml` 零改动；叠加后拉起只读 `moz-spi` 容器并注入 `LUCY_MODULE_DATA_MODELING_ENABLED=true`、`LUCY_DATA_MODELING_ENDPOINT=http://moz-spi:8788`、`LUCY_DATA_MODELING_TOKEN`）。
- **双态联调 Runbook**：[`docs/runbooks/data-modeling-sidecar-uat.md`](../runbooks/data-modeling-sidecar-uat.md)。

---

## 2. 隔离 Docker `lean` 双态 API / MCP 实机结果（与浏览器计时分列）

### 2.1 Arm 1 — 关闭态（`modules.data_modeling.enabled=false`，仅基础 Compose）

| 检查项 | 实测结果 | HTTP | API 耗时 |
|---|---|---:|---:|
| `GET /api/livez` | `{"ok":true}` | 200 | 29.60 ms |
| `GET /api/readyz` | KTX runtime ready，policy healthy | 200 | 3.83 ms |
| `GET /api/admin/data-modeling/staging` | `DATA_MODELING_MODULE_DISABLED` | 404 | 2.88 ms |
| `GET /api/admin/data-modeling/status` | `DATA_MODELING_MODULE_DISABLED` | 404 | 2.45 ms |
| MCP `initialize`（`demo_agent`） | instructions 长度 13544，**零** data-modeling 路由片段，零 `moz` 代号 | 200 | 53.75 ms |
| MCP `tools/list`（`demo_agent`） | 8 个既有工具，**无** `data_handoff_prepare` / `gov_staging_submit` | 200 | 23.87 ms |
| MCP `data_catalog_list` / `data_query_run` | 核心目录与问数（4 行返回）零回归 | 200 | 22.70 ms / 2184.91 ms |

### 2.2 Arm 2 — 开启态（`enabled=true`，叠加 `docker-compose.modeling.yml`）

| 检查项 | 实测结果 | HTTP | API 耗时 |
|---|---|---:|---:|
| `moz-spi` `GET /spi/capabilities`（Bearer / 无 Token / 错 Token） | `moz.capabilities.v1`（`postgres.supported=true`）/ `401` / `403` | 200 / 401 / 403 | 5.25 ms / 1.28 ms / 1.24 ms |
| Lucy `GET /api/livez` / `/api/readyz` | healthy | 200 | 14.92 ms / 1.91 ms |
| `GET /api/admin/data-modeling/status` / `staging`（初始） | `enabled=true`，`engineUnavailable=false`，`pendingCount=0` | 200 | 3.36 ms / 3.93 ms |
| MCP `initialize`（授权主体） | instructions 长度 15080，含中性路由片段，**零 `moz` 代号** | 200 | 25.78 ms |
| `data_handoff_prepare`（未授权非法参 / 授权合法参） | 未授权先于参数校验拒（`tool_forbidden`）；授权导出合法 `lucy-to-moz.handoff.v1`（`ho_20261222_f949ae10`，31 列，零机密命中，零明细行） | 200 | — / 29.62 ms |
| `gov_staging_submit`（未授权 / `ods_` / 合法入驻 / 幂等重放） | 未授权先拒（`ops_not_granted`）；`ods_` 拒绝（`ods_table_forbidden`）；合法入驻 `stg_20261222_e22b6360`（fail-closed 未碰生效 `ktx.yaml`）；幂等重放同 `batch_id`（`deduplicated=true`） | 200 | 21.05 ms / 11.02 ms |
| `POST /api/admin/data-modeling/staging/:id/approve`（缺行策略） | 硬门闩阻断 `row_policy_hard_gate_blocked`（`missingPreservedKeys=["region"]`） | 422 | 1.35 ms |
| `POST /api/admin/data-modeling/staging/:id/approve`（配 `region` 谓词） | `status=approved_published`，**`reloaded=true`**；overlay、wiki、`ktx.yaml` `enabled_tables`、`access.yaml` 与 D8 双主体 `config_change_log`（`dm_uat_publisher_agent` → `wave2admin`）全部实盘落盘 | 200 | 1397.15 ms |
| 故障隔离：停 `moz-spi` → 探针与 `/status` | `/api/livez` 200（7.60 ms）、`/api/readyz` 200（4.28 ms）、`/status` 200 且 `engineUnavailable=true`（5.63 ms） | 200 | 5.63 ms |
| 恢复：重启 `moz-spi` → `/status` | 恢复 `engineUnavailable=false` | 200 | 11.51 ms |

---

## 3. 真实前台浏览器验证与计时（`1920×1080`，与 API 耗时分列）

- **实测路由**：`http://127.0.0.1:55177/login` → `http://127.0.0.1:55177/publish/workbench`
- **浏览器计时（壁钟实测）**：
  - `domContentLoaded`：**72 ms**
  - `load`：**212 ms**
  - 数据加工状态与暂存双插槽可见：**286 ms**
  - 网络静默（`networkidle`）：**405 ms**
- **元素与交互核验**：
  - `data-modeling-status-slot`（`外部加工异步状态`）：展示 `当前 1 条`、`p001`、`ho_20261222_f949ae10`、`阶段：降级（degraded）`、`物理新鲜度：未知（unknown）`、`同步状态：已发布上线（published）`。
  - `data-modeling-staging-slot`（`外部加工成品暂存`）：展示 `待审 0 条`、批次 `pub_wave2_uat_001`（`状态：已批准发布`、`校验门禁：PASS`、`行策略保留：PASS`、`需行策略保护：1 张表`）；点击 `核对血缘权限预填` 展开后完整渲染 `dm_sales.dm_sales_daily_summary`、`上游血缘：dataforai.superstore_orders`、`继承行权限键：region` 及 `demo_readonly` / `dm_uat_publisher` 预填建议。
  - **去代号**：展开前后全页 `body.innerText` 大小写不敏感扫描 `/moz/gi` 命中 **0 处**。
  - **翻译防御**：全部机器标识（`p001`、`ho_20261222_f949ae10`、`pub_wave2_uat_001`、`dm_sales.dm_sales_daily_summary`、`region` 等）均带 `translate="no"` 与 `notranslate`。
  - **导航 IA 与旁路红线**：`role="tab"` 数量为 **0**，侧栏 `语义发布` 仅保留既有 `发布工作台` / `发布记录`，零新增导航项、零写外部库或触发 Airflow 旁路按钮。
  - **控制台与网络错误**：Console / React 错误 **0**，50 个网络请求中 `status >= 400` 数量 **0**。

---

## 4. 保留 Finding（诚实登记）

- **`F-01`（已于同分支修复闭合）**：首轮 UAT 发现 `POST /api/admin/roles` 保存 `allow.ops.tools: ["gov_staging_submit"]` 时，因 `ops/control-plane.ts` 的 `isControlPlaneTool()` 仅查询旧控制面表而拒绝（`unknown control-plane tool gov_staging_submit`）。现已在 `webui/server/ops/control-plane.ts` 中基于 `TOOL_REGISTRY` 的 `CANONICAL_OPS_CONTROL_PLANE_TOOLS` 派生规范控制面工具元数据（保持旧 `CONTROL_PLANE_TOOL_NAMES` 零漂移），使 `isControlPlaneTool("gov_staging_submit") === true` 且 `getOpsToolSpec("gov_staging_submit").write === true`（`instance_scope: "read_only"` 仍强拦截写工具），并补齐单测验证。
