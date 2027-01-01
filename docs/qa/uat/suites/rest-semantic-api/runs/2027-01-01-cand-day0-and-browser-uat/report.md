# REQ-0198 v1.7 — 隔离 Docker Day-0、功能 UAT 与前台浏览器验证报告

| 字段 | 内容 |
|---|---|
| 日期 | 2027-01-01（Asia/Shanghai） |
| 关联 | [REQ-0198](../../../../../backlog/entries/REQ-0198-governed-semantic-data-api.md) · [Spec v1.7](../../../../../specs/lucy-20261206-governed-semantic-data-api-spec.md) · [Plan v1.7](../../../../../plans/lucy-20261206-governed-semantic-data-api-plan.md) · [套件](../../suite.md) |
| 候选提交 | `4a8eba61a981438bdfaa5c186cfe82829d4c45de`（分支 `feat/req0198-governed-semantic-data-api`，`gitDirty=false`） |
| 候选镜像 | `project-lucy:req0198-cand`（`linux/arm64`，`0.46.0 Preview`，`@kaelio/ktx 0.16.0`） |
| 资源与夹具 | 隔离 Compose 项目 `lucy-req0198-cand`，显式 `split + 完整 WAL`，资源限制 `2C/4Gi`，lean demo 夹具；会话结束已 `docker compose down` 保留卷 |
| 本轮结论 | **PARTIAL / S4.1（Day-0、核心接口 UAT、真实前台 Chrome `1920×1080` 与 D7 审计全部 PASS；尚缺 SC-06 `2C/2Gi` `target-3m`、关联 UAT-MIP、F1/F2 专用夹具、A08.4 120s 控制面高压及 Java 容器实跑，暂不推进 S5）** |

## 一、首败与修复留痕（保留原记录，不覆盖）

1. **首败 1（Day-0 启动）**：`98d531a80` 首次在 `split + WAL` 启动时，`control-plane` 与 `mcp-proxy` 报 `wal_control_authority_unverified`。根因：`wal-document.ts` 对默认 `["mcp"]` 行额外投影了 `protocols` 键，导致与 `stage-access-wal` 导入摘要不一致。修复提交 `41d588089` 后 `wal-migration-import.test.ts`（5/5）与真栈启动通过。
2. **首败 2（Day-0 B1 预约）**：`41d588089` 调用 `POST /api/admin/agents/demo_agent/token-issuances` 返回 `503 ACCESS_GUARD_SYNC_UNAVAILABLE`。根因：`webui/server/index.ts` 的 `splitReadOnlyTest` / `SPLIT_WAL_MUTATIONS` 白名单未放行 `/token-issuances`。修复提交 `cde7cd0fe` 后通过。
3. **首败 3（列表分页参数）**：`GET /api/admin/tokens?page=1&pageSize=1` 返回 `400`（仓库固定 `pageSize=50`）。修复 `NewToken.tsx`（提交 `4a8eba61a`）后接口与前台 UI 全通过。

## 二、隔离 Docker `2C/4Gi` 实测结果（候选 `4a8eba61a`）

| 核对项 | 实测结果 | 耗时 | 判定 |
|---|---|---|---|
| **A07.1 未启用对照** | 未叠加 `split-wal.yml` 时 `GET /api/v1/data/openapi.json` 返回 `404` | — | PASS |
| **A07.3 B1 操作预约与提交** | REST 无键 `400`；`POST /token-issuances` `201`；改协议重放 `409 ISSUE_REQUEST_CONFLICT`；规范重排提交 `200`（`policyRuntimeAck=true`、一次性明文、`dataApiExamples` 齐全）；同号重放 `200` 无明文；`GET /token-issuances/:opId` 返回 `active`；列表分页返回 `3` 条 | — | PASS |
| **D2 对称协议隔离** | `mcp`-only 调 REST → `403 PROTOCOL_FORBIDDEN`；`data_api`-only 调 `/mcp` → `403`；双协议调 `/mcp` `initialize` → `200` | `103ms` | PASS |
| **D3/D4 OpenAPI & Catalog & 非法契约** | `GET /api/v1/data/openapi.json` `200`（顶层 `3.1.0`，豁免 `{data,meta}`，无 CORS）；`GET /api/v1/data/catalog?scope=all&limit=1` `200`；`mode:"detail"` / 重复 JSON 键 / 显式 `null` 均 `400` | catalog `55ms` | PASS |
| **Python 薄客户端实测** | `examples/data-api-clients/python/lucy_client.py` 实连容器返回 `3.1.0 1 False`；离线单测（B4 精确金额 + F-TTL 3s/5s/30s）`3/3 PASS` | — | PASS |
| **D5 条件吊销与发送屏障** | `DELETE .../tokens/:label?issuanceOperationId=...` `200`；旧 Token 立即调 REST → `401`；核对操作状态转为 `revoked` | — | PASS |
| **D7 审计库通道归因** | 容器内 `/data/lucy/.ktx-ui/audit.sqlite`：`access_log` 中 `channel='data_api', endpoint_id='data-api-http'` 记录 `ok:8, denied:9`（与 `mcp-http` 隔离）；`auth_failure_log` 中 `channel='data_api'` 记录 `token_revoked:2, token_unrecognized:6` | — | PASS |

## 三、真实前台 Chrome `1920×1080` 验证（UI 即时计时与 API 耗时分列）

使用 Playwright 启动真实前台 Chrome（`channel: "chrome"`, `headless: false`, `1920×1080`）验证四个既有路由（`E1–E36`）：

| 路由 | UI 操作到可见耗时 | 独立 API 耗时 | 关键断言 | 判定 |
|---|---:|---:|---|---|
| `/admin/tokens` | `1115ms` | `77ms`（`GET /api/admin/tokens`） | 只读「接入协议」列可见，7 行协议标签渲染，旧「最近 MCP 访问」硬编码文案 `0` 处 | PASS |
| `/admin/tokens/new` | `1035ms` | — | 默认仅勾选 `MCP`，`语义数据 API` 可选，含签发后不可修改说明 | PASS |
| `/admin/agents/demo_agent/tokens/new` | `1055ms`（页面） / `327ms`（点击「生成 Token」至 Data API 样例可见） | — | 勾选仅 `语义数据 API` 走 B1 预约+提交成功，展示 Data API 调用样例与 OpenAPI 地址，不展示 MCP 片段 | PASS |
| `/admin/agents/demo_agent` | `1076ms` | — | Token 页签 7 个只读协议标签可见，旧「最近 MCP 访问」文案 `0` 处 | PASS |

## 四、自动化单测 / 集成测试与门禁

- `npm --prefix webui run typecheck`：PASS（0 errors）
- `npm --prefix webui run build`：PASS（1.41s）
- `lint:terminology`、`lint:ia-boundary`、`lint:button-feedback`、`lint:design-system`：ALL PASS
- `vitest`：`wal-schema` (13) + `wal-joint-rows` (20) + `wal-migration-import` (5) + `token-protocols-and-issuances` (5) + `data-api-core` (9，含 OpenAPI 3.1 零漂移) + `data-api/router` (2) + `admin-tokens` (53) + `admin-tokens-wal-port` (25) + `audit-a1-*` (7) = **139/139 PASS**

## 五、阻断 S5 收口的剩余未执行项（待补跑）

1. **Java 客户端真实运行验证**：本机未安装 JDK，已交付 `examples/data-api-clients/java/LucyDataApiClient.java`，需在含 JDK 环境或容器内完成编译与对容器实测。
2. **F1/F2 专用多源夹具与真实 MySQL `DECIMAL(18,2)` 净收款核对 + B3 同号发布注入 + A08.4 控制面 ≥0.9 核 120s 高压三窗**：需在隔离栈灌入 F1/F2 夹具并完成完整 22 子项实测。
3. **SC-06（`2C/2Gi` + 完整 `target-3m` 每窗 ≥10 分钟混压）与 `mip linked` 关联 [UAT-MIP](../../../mcp-inquiry-performance/suite.md) 专项**：当前本机无现成 `target-3m` 卷，尚未执行第二梯队压测与 MIP 专项。
4. **首批部署登记**：外部客户首批可启用部署、接入者与样例发放路径待产品/交付负责人补登记。
