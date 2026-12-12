# 指标模块 0.42 Docker UAT — 两轮验证与放行差距

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-13 |
| 范围 | `REQ-0240`、`REQ-0241`、`REQ-0242`；不包含 `REQ-0243`、0.43 或其他 0.42 功能 |
| 候选 | 工作区指标修复 + 本机派生镜像 `project-lucy:metric-catalog-uat-20261213`；镜像 ID `sha256:322d852a062e31dd36c061a8e9645dc9c2110419ea5fdb63ac7c9db549bce300` |
| 基础镜像 | `project-lucy:demo`（`0.42.0`） |
| Compose | `deploy/compose/docker-compose.demo.yml` + `inbox/metric-docker-uat-20261213/docker-compose.metric-catalog-uat.yml` |
| 项目 / 端口 | `lucy-metric-v042-uat-20261213`；WebUI `127.0.0.1:55246`，Public MCP `127.0.0.1:57846`，MySQL `127.0.0.1:53346` |
| Docker 轮次 | 2 轮；按委托人上限停止，不再开第三轮 |
| 最终判定 | **P0 合同失败已清除；完整 UAT 未收口，指标模块仍不可宣称可上线** |

## 1. CR review

独立 CR 最终结论：**PASS WITH FINDINGS，无阻断项**。

- 8 个指标测试文件、60 个用例通过；`npm run typecheck` 通过。
- `/tmp` 复核：运行期无 `status` journal 恢复、`committed` journal 只清理不回滚、第二次 rename 回滚、`rolled_back` 标记失败返回 `METRIC_WRITE_RECOVERY_REQUIRED`、30 轮 load/跨域移动并发压力 0 次双份/缺失。
- 非阻断项：top-level `unit` 与 `format.unit` 的 legacy 投影、损坏 journal 的严格 base64 校验、跨进程 journal lease、正式测试未冻结 generation 并发/删除失败用例。

## 2. Docker 第一轮 — API 与 P0 合同

证据：[round1-api.json](evidence/round1-api.json)

结果：**13 PASS / 0 FAIL**。

| 断言 | 结果 |
|---|---|
| 认证后清单可读 | PASS |
| 创建 `metric_type/datatype/format` 条目 | PASS |
| 字段创建后立即读回，`format.decimal_places` 保留 | PASS |
| nullable 治理字段（`deprecated_reason: null`、`replaced_by: null`）被接受 | PASS |
| 客户端旧 `governance.updated_at` 被服务端当前时间覆盖 | PASS |
| Spec 01 §3 完整 golden YAML（父域继承、字符串 `"1.0"`）可加载 | PASS |
| golden YAML 的 `metric_type/datatype/format` 保留 | PASS |
| 跨域移动成功 | PASS |
| 跨域移动后源域 404 | PASS |
| 跨域移动后目标域 200 | PASS |
| 14g 仅有已存在行的预检（0 create / 1 skip） | PASS |
| 14g 零写入确认返回 0 create / 1 skip | PASS |
| 健康接口返回完整摘要 | PASS |

MCP Feature Flag 关闭（FF=0）证据：[round1-mcp-ff0.json](evidence/round1-mcp-ff0.json)

- `metric_search`、`metric_get`、`lucy_metric_search`、`lucy_metric_read` 直调均返回 `isError: true`、`Access denied: tool_forbidden`；没有空 items 的假成功。

## 3. Docker 第二轮 — FF=1 门禁、规范名与断链投影

证据：

- [ff1-no-certified.json](evidence/ff1-no-certified.json)
- [ff1-certified.json](evidence/ff1-certified.json)
- [ff1-broken-link.json](evidence/ff1-broken-link.json)

### 3.1 FF=1、无 certified 指标

- `tools/list` **不列出** `metric_search` / `metric_get`，也不列出旧名。
- `metric_search` / `metric_get` / 旧别名直调均为 `tool_forbidden`，不是空 items 的 200 成功。

### 3.2 FF=1、存在 certified 指标

- `tools/list` 只列出规范名 `metric_search`、`metric_get`，不列出 `lucy_metric_*`。
- 旧别名 `lucy_metric_search` 仍可作为 `tools/call` 别名成功检索。
- 未绑表 `certified + unbound` 指标只返回业务字段，不返回物理来源。
- 已绑定且来源有权限的指标返回 `connection/source/measure_ref`。

### 3.3 断链指标

使用 `certified + bound`、来源有权限、`measure_ref` 不存在的指标：

- `metric_get` 返回业务口径 + `bindingHealth: "broken_link"` + `queryAllowed: false` + `repairHint`；
- **不返回** `binding`、`connection`、`source`、`measure_ref`、`expression`；
- `metric_search` 对同一指标也只返回业务字段 + 断链状态，不泄露失效物理绑定。

## 4. 代码与门禁

| 检查 | 结果 |
|---|---|
| 指标相关 Vitest（12 文件） | 102 passed |
| `npm run typecheck` | PASS |
| `lint:design-system` | PASS |
| `lint:copy-surfaces` | PASS |
| `lint:terminology` | PASS |
| `lint:ia-boundary` | PASS |
| 独立 CR review | PASS WITH FINDINGS，无阻断 |

## 5. 仍未闭合的 UAT 差距

两轮 Docker 只覆盖 P0 合同与 MCP 关键门禁，**不能据此宣称 26 个主用例套件 PASS**：

| 缺口 | 现状 |
|---|---|
| 26 个主用例完整矩阵 | 仅执行 API/MCP 子集；浏览器 E1–E9、Ops 只读、无治理权限身份、配对 ACL 未跑 |
| 13/14/15 子矩阵 | 原生 xlsx/CSV 资源、格式、取消、修复后成交未完整跑 |
| 真实 Claude Code Agent 断链行为 | 未跑；只验证了工具回执层不返回失效绑定、`queryAllowed: false` |
| 500 指标 / 2000 源表巡检 | Docker 冷/暖/失效三臂未跑；CR `/tmp` 5 样本为 115–138ms，不能替代 Docker 证据 |
| 原生 Excel 应用打开/重存 | 未验证 |
| `UAT-MCAT-25` MIP | BLOCKED，缺档位/题库/基线 |
| `button-feedback` B4 | 仓库既有 `roles.ts:4990` 失败未修，指标套件不能记 PASS |
| 备份/恢复/降版 | 未在本轮 Docker 执行 |
| 语义发布零副作用 | 未完整执行 |

## 6. 结论

- **已清除**上一轮最硬的 P0 合同失败：规范 YAML、nullable、字段保真、服务端时间戳、跨域移动半写、FF 直调假成功、规范名/别名、断链投影。
- **仍不可上线**：完整 26 用例与 13/14/15 子矩阵、真实 Agent、500/2000 Docker 性能、原生 Excel、MIP、`roles` B4 均未闭合。
- 按委托人“最多两轮 Docker 后终止”的约束，本进程在此停止；下一阶段应先补全上述矩阵或明确豁免，再重新冻结候选复验。
