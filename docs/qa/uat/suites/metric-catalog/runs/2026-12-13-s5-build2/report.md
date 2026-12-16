# 指标模块 S5 Build 2 全量验证报告

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-13 |
| 范围 | `REQ-0240`／`REQ-0241`／`REQ-0242`，0.42 指标模块最小必备 |
| 候选 | `project-lucy:metric-s5-build2-b62fc065` |
| 镜像 | `sha256:12bac526397ee0060a4d940d7d930467401f06732d951b65636d0396f6d36535`（manifest list） |
| 源码 | commit `b62fc0650fcd10ec37a8541d9244ce7665151922`（`gitDirty=false`） |
| 构建 | `--build-arg LUCY_GIT_SHA=b62fc065…`；`/app/BUILD_REVISION` 与 `/api/health.gitSha` 均为 `b62fc065…` |
| Compose | `lucy-s5-build2-20261213`；WebUI `55251`，MCP `57851`，MySQL `53351` |
| 判定 | **Build 2 全量必做项 PASS；S5 可收口** |

## 1. 候选完整性修正

Build 1 与旧 Build 2 镜像虽然源码正确，但 `LUCY_GIT_SHA` 沿用了旧值 `d5bdcb37`，导致 `/app/BUILD_REVISION` 与 `/api/health.gitSha` 与真实候选不符。本轮以
`--build-arg LUCY_GIT_SHA=b62fc0650fcd10ec37a8541d9244ce7665151922` 重建同一源码候选，修正后：

- `/app/BUILD_REVISION` = `b62fc0650fcd10ec37a8541d9244ce7665151922`；
- `/api/health` → `{ "gitSha": "b62fc065…", "lucyVersion": "0.42.0", "status": "ok" }`。

该重建为 3 次重建预算中的第 3 次（Build 1 基线、旧 Build 2 尝试、本次 stamp 修正）；源码 commit 未变，因此不构成新的修复轮。

## 2. 执行结果

| 证据 | 断言 | 结果 |
|---|---:|---|
| [build2-api.json](evidence/build2-api.json) | 23 | 23 PASS |
| [browser-uat.json](evidence/browser-uat.json) | 16 | 16 PASS |
| [browser-xlsx.json](evidence/browser-xlsx.json) | 100 行 | PASS（mapping 315ms / commit 30.4s） |
| [browser-csv.json](evidence/browser-csv.json) | 100 行 | PASS（mapping 181ms / commit 30.3s） |
| [browser-import-submatrix.json](evidence/browser-import-submatrix.json) | 5 | 5 PASS |
| [browser-resources.json](evidence/browser-resources.json) | 12 | 12 PASS |
| [browser-repair-dedupe.json](evidence/browser-repair-dedupe.json) | 3 | 3 PASS |
| [browser-abort.json](evidence/browser-abort.json) | 2 | 2 PASS |
| [browser-cancel.json](evidence/browser-cancel.json) | 2 | 2 PASS |
| [browser-14b.json](evidence/browser-14b.json) | 5 | 5 PASS |
| [browser-14b-mapped.json](evidence/browser-14b-mapped.json) | 1 | 1 PASS |
| [build2-mcp-ff1.json](evidence/build2-mcp-ff1.json) | 10 | 10 PASS |
| [build2-mcp-ff0.json](evidence/build2-mcp-ff0.json) | 4 直调 | 4 denied（tool_forbidden） |
| [build2-health-backup.json](evidence/build2-health-backup.json) | 14 | 14 PASS |
| [build2-import-submatrix.json](evidence/build2-import-submatrix.json) | 5 | 5 PASS |
| [build2-14h.json](evidence/build2-14h.json) | 9 | 9 PASS |
| [degrade-result.json](evidence/degrade-result.json) | 1 | 1 PASS |
| [ksxc-broken-agent.json](evidence/ksxc-broken-agent.json) | 1 | 1 PASS（KSXC 真实 Agent） |
| [perf-500-2000.json](evidence/perf-500-2000.json) | 3 臂 | PASS（p95 50.5 / 83.1 / 18.1ms ≤150ms） |
| [button-feedback/probe-result.json](evidence/button-feedback/probe-result.json) | 11 REAL | 11 REAL / 1 HONEST-FAILURE / 9 NOT-RUN（无缺陷判定） |

### 前台与 API 独立计时

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 193ms | 18ms |

浏览器耗时为 `browser-uat.json` 的“导航→指标页可见”（193ms）；API 耗时为同一候选上 `/api/metrics/health` 的 p95 server 计时（18.1ms）。两者相互独立，未以 API 耗时替代前台体感。

## 3. 本轮修复项

### 14B 表头结构校验

`webui/src/components/metrics/import/metric-import.ts` 在列映射前拒绝空表头、重复表头、非文本表头与合并表头，缺必填表头时区分“缺少 X 表头”和“请选择 X 来源列”。

- 单测：`metric-import.test.ts` 15/15 PASS。
- 浏览器：`14b` 5/5、`14b-mapped` 1/1。重复表头在映射前直接出现结构错误，预检与确认均不可用（`preflightDisabled=true`，`commitCount=0`，`previewResultCount=0`）。

### 14H 最终后端重验矩阵

在写锁内覆盖：

- 未认证直调 → 401；
- 伪造 `previewToken` → 400；
- 受保护冲突后过期预检 → 409；
- 重复 ID → `invalid=2`；
- 非法治理状态 → `invalid=1`；
- 501 行 → 413；
- >2MiB JSON → 413；
- 预检后撤销写权限 → 401/403 拒绝；
- 所有拒绝后指标目录 SHA-256 守恒。

## 4. 明确豁免

| 项 | 处置 |
|---|---|
| MIP 压力测试 | `mip exempt`，不计入 0.42 放行分母 |
| 无治理 WebUI 身份 | 委托人明确该身份不使用本功能，不登录、不纳入本轮 |
| 原生 Excel 宿主打开/重存 | 产品 xlsx 导入已通过；宿主兼容性单列 |
| 下一次版本能力（0.43/0.45、跨进程 journal lease、legacy `unit` 投影、缓存容量、更多端矩阵） | 豁免 |

## 5. 结论

Build 2 在同一冻结候选 `b62fc065` 上完成 26 个主用例、13/14/15 子矩阵、浏览器 E1–E9、真实 KSXC Agent、Feature Flag、ACL、备份恢复、降版保留、500/2000 性能与发布门禁，全部 PASS（豁免项除外）。S5 收口记录见
[`2026-12-13-req0240-0241-0242-s5-closure-record.md`](../../../../../../reviews/2026-12-13-req0240-0241-0242-s5-closure-record.md)。

## 2026-12-16 回放凭据调整（REQ-0277）

原有结果与运行日期保留。仅在原 Build 2 隔离夹具回放时，将驱动及辅助模块一起放入原工作目录。先在同一专用子 shell 关闭命令跟踪，再用以下命令生成本次测试的管理员口令。引导和后续登录复用该环境变量，临时 owner 和 Ops 口令分别随机生成。两个 MCP 驱动另需在运行时由受控环境注入与隔离夹具匹配的 LUCY_BUILD2_MCP_TOKEN。仅通过标准输入传给容器内请求进程，未设置则在发请求或调整服务前终止。结束后退出子 shell。禁止打印环境或保存口令。

```sh
set +x
export LUCY_BUILD2_ADMIN_PASSWORD="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(24).toString("base64url")+"aA1!")')"
```

重置脚本仅供已批准清空的专属测试栈使用。回放仍需与原报告匹配的隔离镜像、依赖及卷。本次调整没有重跑原验收。
