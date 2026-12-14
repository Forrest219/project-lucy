# REQ-0149 语义执行门禁逃生与 Manifest 度量边界 — UAT 跑次（2026-12-12）

| 元数据 | 内容 |
|---|---|
| Suite | `UAT-SUITE-SEMANTIC-EXECUTION-GATE-ESCAPE` |
| Run | `2026-12-12-ksxc-uat` |
| 总账 | REQ-0149 |
| 栈 | 本机 Docker `lean` 双容器：open `lucy-uat-0149-0208` @ `http://127.0.0.1:55190` ／ MCP `http://127.0.0.1:57890/mcp`；required `lucy-uat-auth` @ `http://127.0.0.1:55191` ／ MCP `http://127.0.0.1:57891/mcp` |
| 候选镜像 | `project-lucy:uat-0149-0208`；image id `9bcd51686262`；manifest digest `sha256:9bcd516862623c01849bff44dcae81e8ba94298e33f06d963ae592a736be777f` |
| gitSha | `2d233c0d6834960ec44eb813d72cff6a74553552` |
| gitDirty | **true**（工作区含未提交改动；镜像以 `LUCY_GIT_DIRTY=1` 如实打标） |
| bundled KTX | `0.16.0`（`ktxRuntime.status=ready`） |
| 判定 | **PASS**（SEG-R0／01／02／03／04／05／06；见 Findings 的既有架构限制） |

## 结论

SC-01–SC-06 全部通过；本轮修复一处真实 fail-open：

- **force_clear 空 `sources[]` 曾回退为「清空全部 stale 源」**，违反 Spec D4／SC-05「必须逐源点名」。已修复为返回 `400 INVALID_RECOVER_REQUEST` 且门禁不变，并补单测；新镜像 API 复验通过。

## 用例

| 用例 | Spec | 判定 | 证据要点 |
|---|---|---|---|
| SEG-R0 | 前置 | PASS | 镜像 id／digest／gitSha／dirty 已记录；双容器 `/api/health` 200、`ktxRuntime.ready=true` |
| SEG-01 | SC-01 | PASS | `POST /api/semantic-assets/validate` 顶层 `measures` 与 `tables.superstore_orders.measures` 均 `valid:false` + `OVERLAY_FIELD_IN_MANIFEST`（含表名与 overlay 迁移提示）；合法 Manifest `valid:true` |
| SEG-02 | SC-02 | PASS | `GET /api/admin/semantic-execution/status` 返回 `reasonCode=manifest_measure_unsupported`、`manifestViolation=true`、`expectedDigest` 非空、`ktxActualDigest=null`、`lastRetryError` 正确；损坏门禁文件返回 `stale_store_unreadable`+`degraded=true`；请求前后文件 sha256 不变（只读）；ghost release 归 `unknown` |
| SEG-03 | SC-03 | PASS | `POST /api/admin/mcp-runtime/reload`（required 容器）返回 `reloadStatus=succeeded`、`configVerification=verified`、`actualDigest=requestedDigest`，响应含 `data.semanticExecutionLinkage.triggered=true` 与 `releaseIds`（按 release 去重），不等待结算 |
| SEG-04 | SC-04 | PASS | `mode=reverify`：Manifest 违规源 `still_gated`（detail 含内部读回未取得度量定义）、限流源 `cooling_down`、ghost release `release_missing`、未武装源 `still_gated`；非法 mode → `400 INVALID_RECOVER_MODE` |
| SEG-05 | SC-05 | PASS | 非 Owner（operator）`recover`／`status` 均 `403 OWNER_REQUIRED`；空 `sources[]`→`400`、`reason` 过短→`400`；`force_clear`+`acknowledgeRisk` 逐源 `cleared`、未点名 `decoy_source` 仍 gated；`config_change_log` 写 `write_status=committed` |
| SEG-06 | SC-06 | PASS | REQ-0148 发布重载 + `lucy_query` 正常路径定向回归 6 套件 **103 passed**；新增 6 套件 **24 passed**（合计 127） |

## Findings

| ID | 说明 | 处置 |
|---|---|---|
| F-SEG-01 | `force_clear` 空 `sources[]` 曾 fail-open 清空全部 stale 源（与 Spec D4 冲突） | **已修复**：`recoverSemanticExecution` 在 `force_clear` 且 `sources=[]` 时抛 `400 INVALID_RECOVER_REQUEST`；新增单测「refuses an empty sources[]」；新镜像 API 复验通过 |
| F-SEG-02 | open（`LUCY_WEBUI_AUTH=off`）模式下 `recover`／`reload` 返回 `400 AUTH_NOT_CONFIGURED` | 与 Spec D4「open 模式按既有 Owner 路由返回 400」一致；正例在 required 容器执行 |

## 说明

- 镜像是含未提交改动的候选（`gitDirty=true`），只证明功能合同，不替代发布取证。
- 门禁夹具（`uat_guard.yaml` 含 `measures`、`semantic-execution-stale.json`、failed release）为隔离栈内注入；跑后清理。
- 本套件不覆盖 WebUI 可见面；`mip exempt`。

## 证据落点

`docs/qa/uat/suites/semantic-execution-gate-escape/runs/2026-12-12-ksxc-uat/report.md`（本文件）。
