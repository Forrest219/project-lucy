# v0.43.0 Wave 3 统一候选 Day-0 与前台浏览器 Checkpoint 记录

> **非验收参考记录（2026-12-18 裁决 Q2，方案 A）**：本文件为 2026-12-17 Wave 3 部分通过并存在失败项的 Checkpoint 记录（`SUBSET_RUN`），**不是严格验收证据**，不构成 `ATU-v043` 验收依据，不用于功能合同收口；其失败项与根因排查保留作历史审计痕迹。INDEX 已改回 `NOT RUN／待严格重跑`。

| 字段 | 值 |
|---|---|
| 日期 | 2026-12-17 |
| 候选镜像 | `project-lucy:v0.43.0-cand-1804c98a` |
| Image ID | `sha256:b7453ebf6607f080d4c6b6932612f8091b594d505266b1d03ed60c05a6f7a8f8` |
| 源码提交 | `1804c98a7388c3c814d86262ccd2746fdd5f267d`（`dirty=false`） |
| 捆绑 KTX | `0.16.0`（`linux/arm64`） |
| 隔离 Compose 项目 | `lucy-v043-trace`（端口 `55243` / `57943` / `53343`；会话结束已执行 `docker compose down` 保卷） |
| 结论口径 | **`SUBSET_RUN`（部分通过、存在失败项：`day0-and-api-evidence.json` 中 `facets` 返回 `400`，`atu-v043-browser-evidence.json` 中 `overallPass: false`；不替代完整 `ATU-v043` / `IOR-v043` / `IQC-v043` 矩阵，不改写 Spec 为 S5）** |

## 1. Day-0、纯 MCP 与独立 API 计时（与浏览器计时分列）

- `/api/health`：`200`（`23.95 ms`）；`/api/readyz`：`200`（`4.25 ms`）；生产默认 `LUCY_AUDIT_TEST_FAULTS=0` 下 `/api/admin/audit/test-faults` 返回 `404`。
- 纯 MCP 主路径：`initialize` `200`（`45.65 ms`），串行 5/5 合法 `lucy_query` 通过（`324–431 ms`）；浏览器验收期间并行 5/5 合法 `lucy_query` 通过（`449–987 ms`）。
- 审计读模型与导出（独立 API 计时）：
  - `GET /api/admin/audit/turns?traceSchema=1`：`200`（`7.42–29.25 ms`），返回 `schema_version=1`、`readToken`、`hiddenCounts`。
  - `GET /api/admin/audit/facets`：**`400`（`14.19 ms`，`ok: false`）**。
    - **根因排查（2026-12-17）**：`handleTraceFacets`（`webui/server/admin/audit-inquiry-trace-read.ts`）通过 `verifyTokenContext` 校验 `filterHashOf(view, canonical.filters) === payload.fh`，要求调用方原样回传列表响应 `traceRead.filters` 中的规范化参数（含服务端补全的 `since` / `until` / `accessClass`）；API 探针漏传规范化筛选参数导致 `400 AUDIT_READ_TOKEN_INVALID`。
  - `GET /api/admin/audit?traceSchema=1`：`200`（`52.85 ms`）。
  - `GET /api/admin/audit/export`：`200`（`107.7 ms`），返回 `X-Export-Max-Id`（无 `X-Lucy-Export-Max-Id`），带 `maxId` 复下 `200`（`8.41 ms`）且 SHA-256 字节一致。
  - `GET /api/admin/audit/export-v2`（`G-043-TRC-COMPLETE`）：`mode=complete` `200`（`21.97 ms`）、`mode=diagnostic` 缺确认 `400`、带 `confirmDiagnostic=true` `200`、未鉴权 `401`。
- `IOR-v043` 严格入口联调：`ior-v043-runner.mjs prepare-baseline --profile v043` → `BASE_PREPARED`（exit 0）；`check --profile v043 --case all` → `READY`（exit 0，精确 23 case `IOR-R0` + `IOR-01..22`）。

## 2. 前台 1920×1080 Chrome 浏览器实测（与 API 计时分列）

- **浏览器**：真机前台有头 Chrome `159.0.8154.107`（`headed: true`, `1920×1080`, `visibility: "visible"`, `hasFocus: true`）。
- **原始结果**：`atu-v043-browser-evidence.json` 记录 **`overallPass: false`**。
- **前台计时**：
  - `/admin/audit` 首屏渲染：`336.37 ms`（`initialLoad.pass: true`）
  - `accessClass=all` 问询列表渲染：`243.22 ms`（5 条真实问询，`turnsAllList.pass: true`）
  - 点击问询行打开抽屉：`73.39 ms`（`turnDrawerAndNoTableFlicker.pass: false`，其中 `tableStillPresent: true`、`drawerHasTraceContent: true`）
  - 切换 `调用流水` 页签：`338.37 ms`（28 条调用，`callsTab.pass: true`）
- **交互、失败项与根因排查（2026-12-17）**：
  - 导航栏 29 项保持原状（零导航 IA 变更）；
  - 导出 CSV 返回 `200` 且带 `X-Export-Max-Id: 37`（`csvExport.pass: true`）；
  - `consoleErrors = []`、`pageErrors = []`、`failedRequests = []`；
  - **失败项 1（`turnDrawerAndNoTableFlicker.pass: false`）与失败项 2（`copyInquiryIdToast.pass: false`）**：核对截图 `atu-02-turn-drawer.png` 可见，脚本点击问询行后在抽屉仍处于「正在加载问询详情…」异步态时即截图并断言，导致抽屉详情态与复制问询 ID 成功提示均未通过（此前文档曾误写为通过，现按 JSON 原始证据修正）；
  - **额外发现的真实产品 UI 缺口**：核对 `atu-01-turns-list.png` 与 `webui/src/pages/admin/Audit.tsx` 源码发现，`Audit.tsx` 虽已引入 `TraceFacetPanel` / `TraceCompletenessNotices` 并调用 `useTraceFacets`，但主列表 JSX 尚未挂载接入类别筛选栏、未显示计数提示条、四个结果形态快捷筛选、`TraceFacetPanel` 与 `TraceCompletenessNotices`，须在进入完整 `ATU-v043` 前补齐。

## 3. 尚未执行的完整长周期差集（保持 `NOT RUN`）

- `IOR-v043` 全 23 case（含 `434b0ca` Base 镜像 A/B 性能、Base 冻结导出全续页、365 天峰值副本、Hive 路径、`IOR-21` 真实 10 分钟人工检索轮次）。
- `IQC-v043` 真实宿主双臂测程。
- `ATU-v043` 完整故障/淘汰/409 水位失效竞态矩阵（`ATU-01..13` + `ATU-D` + `ATU-E1..E20`）。
