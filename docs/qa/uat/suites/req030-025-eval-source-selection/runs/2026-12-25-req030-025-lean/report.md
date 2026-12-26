# UAT-SUITE-REQ030-025-EVAL-SOURCE-SELECTION 跑次报告（2026-12-25 lean）

- **套件**：`UAT-SUITE-REQ030-025-EVAL-SOURCE-SELECTION`（`REQ-030-025`：Eval 选表正确性 + 五域骨架 + 019/020 最小面）
- **环境档位**：隔离 Docker `lean`（`deploy/compose/docker-compose.demo.yml` + 可写 evals 卷覆盖，项目名 `lucy-req030-025-uat`，镜像 `project-lucy:req030-025-uat`）
- **结构化证据**：[`summary.json`](summary.json)
- **结论**：**PASS（11/11 全 PASS，0 FAIL，0 BLOCKED；未触发 full LLM Eval）**

## 1. WebUI 前台浏览器证据（`ELS-10` / `ELS-11`）

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 75–326 ms | 4–38 ms |

- `ELS-10`（`/eval/runs?domain=asset`）：筛选与触发弹窗预填 `asset`；`browserMs = 326 ms`，`apiMs = 4 ms`。
- `ELS-11`（`/eval/cases/asset/new`）：保存两条 regex 工具断言（无 `tool:` 字段），HTTP 201；`browserMs = 75 ms`，`apiMs = 38 ms`。

## 2. 全量用例结果（11/11 PASS）

| 用例 | 对应 SC | 判定 | API 耗时 | 说明 |
|---|---|---|---:|---|
| `ELS-13` | SC-13 | PASS | — | `eval-quiz-conventions.md` §6.5 基线断裂声明在位 |
| `ELS-14` | SC-14 | PASS | — | 8 项静态与单测门禁全部退出 0 |
| `ELS-05` | SC-05 | PASS | 61 ms | 五域 `pl,cash,asset,token,gpu` 全部可解析、`needs_review` 且含选表断言槽 |
| `ELS-06` | SC-06 | PASS | — | `asset` 域含跨表歧义禁用 GPU 成本表正则槽 |
| `ELS-11` (API) | SC-11 | PASS | 16 ms | 合法 regex 断言落盘成功，5 种非法载荷全部 422 拒绝 |
| `ELS-12` | SC-12 | PASS | 10 ms | 脱敏旅程草稿隔离至 `inbox/eval-drafts/asset/...`（含正则槽，不含原问句） |
| `ELS-07` | SC-07 | PASS | 66 ms | `/api/diff` 精确映射 `evalDomains: ["asset"]`（非物理表名、非 `all`） |
| `ELS-08` | SC-08 | PASS | 2669 ms | `/api/semantic-assets/reindex` 空可执行集记 `skipped_empty_active_set`，0 条伪绿 run |
| `ELS-09` | SC-09 | PASS | — | 发布响应保持 `ok=true`（咨询性 smoke，不阻断不回滚） |
| `ELS-10` (WebUI) | SC-10 | PASS | 4 ms | 前台 Chrome `RunList` `?domain=asset` 联动（浏览器 `326 ms`） |
| `ELS-11` (WebUI) | SC-11 | PASS | 38 ms | 前台 Chrome `CaseEditor` 工具断言保存（浏览器 `75 ms`） |

- 临时凭据文件 `.owner-password` 已删除未入 git。
- 环境回收：`docker compose -f deploy/compose/docker-compose.demo.yml -p lucy-req030-025-uat down` 已执行（保留 named volume）。
