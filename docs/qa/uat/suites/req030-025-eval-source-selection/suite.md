# UAT-SUITE-REQ030-025-EVAL-SOURCE-SELECTION — Eval 选表正确性与真实问句回灌骨架

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-REQ030-025-EVAL-SOURCE-SELECTION` |
| 总账 | `REQ-030-025`（原 P0-6；目标 `v0.45.0` AI 飞轮核心）；最小面挂 `REQ-030-019`／`REQ-030-020` |
| 合同回链 | [Spec v0.5](../../../../specs/lucy-20261107-eval-source-selection-correctness-spec.md)（SC-01–SC-15）· [Plan v0.5](../../../../plans/lucy-20261107-eval-source-selection-correctness-plan.md) · 046 [019 Spec](../../../../specs/lucy-20261107-eval-tool-assertion-authoring-spec.md) · 020 [Spec](../../../../specs/lucy-20261107-audit-journey-eval-case-draft-spec.md) |
| 档位 | **`lean`**（最低充分档；复用本机已有 Docker named volume，不触发万表重灌／规模档） |
| 硬禁区 | **禁止在 CI 或本套件触发 full LLM Eval**（仅用 `needs_review` 五域骨架、`skipped_empty_active_set` 空可执行集路径与本地单测夹具；不交付宿主机 cron）；smoke FAIL 绝不自动回滚 Publish（D10）；不修改共享台账（`INDEX.md` 由编排者收口） |
| 前台浏览器 | `RunList` `?domain=` 联动与 `CaseEditor` 019 最小面必须在**真实前台浏览器**核验；**浏览器耗时与 API 耗时分列记录**（见 [UAT 约定](../../CONVENTIONS.md)「WebUI：浏览器＋计时强制」） |
| 驱动脚本 | [`scripts/uat/req030-025-eval-uat.mjs`](../../../../../scripts/uat/req030-025-eval-uat.mjs) |
| 状态 | **PASS**（2026-12-25 隔离 Docker `lean` 11/11 全 PASS，0 FAIL，0 BLOCKED，未触发 full LLM Eval；真实前台 Chrome `ELS-10`/`ELS-11` 分列计时通过；[跑次报告](runs/2026-12-25-req030-025-lean/report.md)） |

## 环境与前置（最低充分档 `lean`）

1. 隔离 compose 栈，显式项目名（例如 `docker compose -f deploy/compose/docker-compose.demo.yml -p lucy-req030-025 up -d`），**禁止复用 `lucy-demo*` 共享容器**；测试后 `down` 保留 named volume。
2. 容器内容根含五域骨架 `evals/{pl,cash,asset,token,gpu}/eval/{domain}-eval-cases.yaml`（全部 `review_status: needs_review`）。
3. WebUI 管理员可经 `UAT_BOOTSTRAP_TOKEN_FILE` 登录（或传 `UAT_ADMIN_COOKIE`）。
4. 浏览器侧由驱动脚本以 Playwright 启动真实前台 Chrome（headed、1920×1080、`bringToFront` + `hasFocus` 断言）；无前台显示环境时浏览器用例记 `BLOCKED`，不得用 API 结果代替 WebUI PASS。

## 用例清单（SC-01–SC-15）

| 用例 ID | 关联 SC | 层次 | 验证要点 |
|---|---|---|---|
| ELS-01 | SC-01 | 单测（runner） | `composeQuestion` 输出不含 `expected_measures` 拼出的 `<table>.<measure>` 泄漏模式；`superstore_orders.weighted_discount` 等不出现 |
| ELS-02 | SC-02 | 单测（runner） | `chatbi_intl`、未知域、缺 domain 域均走中性模板且不含 `superstore_orders`；`candidate_sources` 字典序中性排序 |
| ELS-03 | SC-03 | 单测（runner） | `required_tool_input_regex` 真/假路径可测；空串/非法正则/`pattern:`/`tool:` 失败关闭 |
| ELS-04 | SC-04 | 单测（runner） | `forbidden_tool_input_regex` 命中判失败、未命中通过 |
| ELS-05 | SC-05 | API + 文件 | `evals/{pl,cash,asset,token,gpu}` 五域目录存在；`eval_schema_version: 1` / `kind: eval_suite` 可被解析；全部 `review_status: needs_review`；`GET /api/eval/domains` 可见 |
| ELS-06 | SC-06 | API + 夹具 | `asset` 骨架含跨表歧义题型槽位（`required_tool_input_regex` + 禁止 GPU 成本表的 `forbidden_tool_input_regex`） |
| ELS-07 | SC-07 | 单测 + API | `mapImpactToEvalDomains` 表名输入不原样成为 domain；已知 demo 路径映射到真实 domain；`/api/diff` 返回的 `evalDomains` 只含 `pl`／`cash`／`asset`／`token`／`gpu` |
| ELS-08 | SC-08 | API + 单测 | 映射非空且存在 active 用例时服务端入队 smoke，`eval_run.trigger = 'publish_smoke'`（单测）；空映射不入队（API/单测）；lean 骨架全 `needs_review` 时入队被跳过并记录 `skipped_empty_active_set`，不产生 0/0 PASS |
| ELS-09 | SC-09 | 单测 + API | smoke FAIL 或 enqueue 异常不触发 Publish 回滚；同步响应仍 `ok:true`，历史记录保留 |
| ELS-10 | SC-10 | **前台浏览器** + API | 打开 `/eval/runs?domain=asset`：筛选器与「服务器运行」表单 domain 均预填 `asset`；对应 `/api/eval/runs?domain=asset` 请求命中；记录浏览器与 API 分列耗时 |
| ELS-11 | SC-11 | **前台浏览器** + API + 单测 | CaseEditor「工具断言」页签可新增/保存 `required_tool_input_regex` 与 `forbidden_tool_input_regex`；非法类型 / `tool:` / `pattern:` / 空值 / 非法正则在客户端与服务端（422）失败关闭且不落盘 |
| ELS-12 | SC-12 | API + 单测 | `POST /api/eval/drafts/from-journey` 从旅程导出含选表 regex 断言槽与 `review_status: needs_review` 的脱敏草稿；题干不复制客户原话；`draft_path` 在 `inbox/eval-drafts/<domain>/`，`auto_registered/auto_batched=false`，绝不进 `evals/**` |
| ELS-13 | SC-13 | 文档门禁 | `docs/governance/eval-quiz-conventions.md` 含基线断裂声明：`source-select-v1-post-leak-fix` 替代 `pre-2026-11-composeQuestion-leak`；`chatbi_intl` 历史选表结论标注不可信/不可直比 |
| ELS-14 | SC-14 | 静态门禁 | `node scripts/lint-spec.mjs`、`scripts/lint-spec-docs.mjs`、`lint-codename-freeze`、`lint-terminology`、`lint-ia-boundary`、`lint-design-system`、`lint-url-driven-input` 退出 0 |
| ELS-15 | SC-15 | 单测 + API | `review_status: needs_review` 用例不进入 publish smoke 与自动入队（含 CLI runner 过滤）；带 `tool:` 字段的 regex 断言在 runner、保存、套件解析三处均被拒绝 |

## 驱动方式（阶段 3 Docker UAT）

```bash
# 1) 启动隔离 lean 栈（由编排者执行；本任务不启动 Docker）
docker compose -f deploy/compose/docker-compose.demo.yml -p lucy-req030-025 up -d

# 2) 运行 UAT 驱动（产物写入 UAT_OUT；浏览器与 API 耗时分别落盘）
UAT_WEB=http://127.0.0.1:55176 \
UAT_CONTAINER=lucy-req030-025-lucy-1 \
UAT_PROJECT_ROOT=/data/lucy \
UAT_BOOTSTRAP_TOKEN_FILE=deploy/compose/secrets/webui-bootstrap-token \
UAT_OUT=docs/qa/uat/suites/req030-025-eval-source-selection/runs/2026-12-25-lean \
node scripts/uat/req030-025-eval-uat.mjs

# 3) 清理（保留 named volume）
docker compose -f deploy/compose/docker-compose.demo.yml -p lucy-req030-025 down
```

可选环境变量：`UAT_ADMIN_COOKIE`（已有管理员会话）、`UAT_SKIP_BROWSER=1`（仅 API 诊断；此时 WebUI 用例记 `BLOCKED`，不得主张 PASS）、`UAT_BROWSER_HEADLESS=1`（仅排障，正式判定须 headed 前台）。

## 证据与判定

- API 用例保存脱敏请求/响应摘要与耗时；浏览器用例保存 `browserMs`（导航/操作 → 关键控件可见）与 `apiMs`（同窗请求耗时）**分列**记录，并断言 `document.visibilityState === "visible"` 且 `document.hasFocus() === true`。
- 五域骨架用例必须全部 `needs_review`；若驱动发现 active 用例被自动入队而出现 LLM 调用，立即判 `FAIL`。
- 不声称五域客户内容完备；不声称可上线；不放宽单元测试与静态门禁结果。
