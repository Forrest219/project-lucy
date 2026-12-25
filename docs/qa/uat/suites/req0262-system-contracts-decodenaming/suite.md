# UAT-SUITE-REQ0262-DECODENAMING — 非 MCP 系统功能契约与内置标识去项目名化（Wave P0）

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-REQ0262-DECODENAMING` |
| 交易 / 版本 | `REQ-0262`（P0，目标 `v0.45.0`） |
| 合同回链 | [Spec v0.4](../../../../specs/lucy-20261212-system-contracts-decodenaming-spec.md)（SC-01、SC-05、SC-06、SC-07、SC-08 枚举核对、SC-09、SC-10）· [Plan v0.4](../../../../plans/lucy-20261212-system-contracts-decodenaming-plan.md) · 配对合同 [REQ-0252](../../../../specs/lucy-20261212-mcp-tool-registry-and-compatibility-spec.md) |
| 当前轮次交付范围 | **Wave P0**：Eval Schema 双读单写（SC-01）；内置角色与遥测连接 ID v2→v3 原子幂等迁移 + WAL 权威同步 + `v3→v2` 降级（SC-05/06/07）；网关错误信封中性枚举核对（SC-08）；品牌配置正交不变性（SC-09）；静态门禁与无锁表改名（SC-10）。 |
| 明确不在本轮范围 | **Wave P1**：HTTP 头 `X-Gateway-*` / `X-Console-*` / `X-Eval-*` / `X-Audit-*` / `X-Request-Id` 双读双写、Cookie `console_admin_session` / `console_oidc_transaction` 升级续接与登出双清、`/api/version` `productVersion` 双写、`_detail_row_count` 编译列、`codename-freeze-baseline.json` 逐项削减（后续 Wave P1 独立 PR）。**Wave P2**：SQLite 物理列与内部状态文件。 |
| 必做面 | API · MCP · strict · Docker lean |
| 性能 | 本轮不涉及 WebUI 导航 IA 与页面结构；API/MCP 记录原文与耗时；纯 MCP 路径按时延观测，不作为性能专项。 |
| 驱动脚本 | [`scripts/uat/req0262-wave-p0-uat.mjs`](../../../../../scripts/uat/req0262-wave-p0-uat.mjs) |
| 状态 | **PASS WITH FINDINGS**（Wave P0：2026-12-25 隔离 Docker `demo` 9/10 用例组全 PASS；`DEC-04` 无 WAL 临时目录先行 fail-closed 且文件未改；[跑次报告](runs/2026-12-25-req0262-lean/report.md)） |

## 环境与前置（最低充分档 `lean`）

1. 隔离 compose 栈（例如 `docker compose -f deploy/compose/docker-compose.demo.yml -p lucy-req0262-p0 up -d`），**禁止复用 `lucy-demo*` 共享容器**；测试后 `down` 保留 named volume。
2. 容器初始态携带 v2 形态的内置 ID（demo 模板：`roles.lucy_admin` / `lucy_ops_reader` / `lucy_config`，连接 `lucy-ops`，根级无 `builtin_id_schema_version` 即视为 2）；WebUI 管理员可用 bootstrap token 登录；业务 Agent 与 `demo_ops` 原 Token 可用。
3. 驱动脚本仅通过运行中实例的 HTTP API/MCP 与容器内迁移 CLI 取证；如需重启使迁移后的配置进入运行时缓存，可由 `UAT_RESTART_CONTAINER=1`（默认开启，使用 `docker restart <UAT_CONTAINER>`）完成。

## 用例清单

| 用例 ID | 关联 SC | 验证要点 |
|---|---|---|
| DEC-R0 | 环境 | 隔离容器健康、基线 v2 `access.yaml` 与 `ktx.yaml` 快照冻结（不触碰共享 demo） |
| DEC-01 | SC-01 | `POST /api/eval/suites/import` 接受只有 `eval_schema_version`/`kind: eval_suite` 的新 YAML 与只有 `lucy_eval_schema_version`/`kind: lucy_eval_suite` 的存量 YAML；`proposedYaml` 仅含中性键；同文件新旧键异值返回 HTTP 400 `CONFLICTING_SCHEMA_ALIAS`；`POST /api/eval/results/import` 同样双读、冲突 400；`scripts/eval/lucy-eval-runner.mjs` 输出 `eval_result_version` 中性结果 |
| DEC-02 | SC-01 | 同一 Eval 套件新旧 YAML 的归一化 `X-Lucy-Suite-Hash` 与 `computeSuiteHash` 等价；导出/下载 YAML 不含旧协议键 |
| DEC-03 | SC-06 | 容器内执行 `migrate --root <projectRoot>`：`access.yaml` / `ktx.yaml` / `semantic-layer｜skills｜wiki` 目录同步迁移；根级 `builtin_id_schema_version: 3`；Role 级 `permission_model_version` 保持不变；`access.yaml.v2.<ts>.bak` 与 `access.yaml.v2.bak` 留存；`EffectivePermissions` 逐 Agent 等价；重复执行返回 `noop` |
| DEC-04 | SC-06 | 冲突夹具（同文件并存 `lucy_admin` 与 `system_catalog_explorer` 且定义不等价）执行迁移返回退出码 1 / `BUILTIN_ID_CONFLICT`，原文件字节零改动 |
| DEC-05 | SC-06/07 | v3 迁移后原 Agent Token 零重签：业务 Agent 纯 MCP `data_catalog_list` → `data_query_run`（demo-mysql）成交；`demo_ops` 原 Token 查询 `platform-telemetry` 用量源（`ops_calls.call_count`）命中；未授权业务 Agent 访问 `platform-telemetry` 被拒（负控） |
| DEC-06 | SC-05 | `system_catalog_explorer` 删除保护（403 `PROTECTED_ROLE`）与 `catalog_bound:["*"]` 隔离（业务全启用表不自动获得 `platform-telemetry`）；`template_config_operator` 固定 `allow.ops` 复制合同（保留两条 grant，缺/多 grant 拒绝）；高权限警示对旧/新 ID 等价 |
| DEC-07 | SC-06 | `rollback --root <projectRoot>` 显式审计化降级：`access.yaml` / `ktx.yaml` / 目录 / WAL 权威（若启用）回滚为 v2 ID，权限等价复核通过；原 Token 仍可成交 |
| DEC-08 | SC-08 | 网关超时错误信封枚举唯一：`originLayer: "mcp_gateway"`、`kind: "gateway_inactivity_timeout"` / `"gateway_hard_deadline"`；评测/管理 REST 无残余旧层枚举 |
| DEC-09 | SC-09 | 修改 `branding.yaml` 产品名与 `brandSlug` 后 Eval 协议键、内置 Role/连接 ID、错误枚举保持恒定 |
| DEC-10 | SC-10 | `lint:spec-docs` / `lint:spec` / `lint:terminology` / `lint:ia-boundary` / `lint:codename-freeze` 全绿；无存量 SQLite 锁表物理列重命名（静态核对） |

## 驱动方式（阶段 3 Docker UAT）

```bash
# 1) 启动隔离 lean 栈（示意；由编排者执行）
docker compose -f deploy/compose/docker-compose.demo.yml -p lucy-req0262-p0 up -d

# 2) 运行 Wave P0 UAT 驱动（产物写入 UAT_OUT）
UAT_WEB=http://127.0.0.1:55176 \
UAT_MCP_URL=http://127.0.0.1:57881/mcp \
UAT_CONTAINER=lucy-req0262-p0-lucy-1 \
UAT_PROJECT_ROOT=/data/lucy \
UAT_BOOTSTRAP_TOKEN_FILE=deploy/compose/secrets/webui-bootstrap-token \
UAT_BUSINESS_TOKEN="<business-agent-token>" \
UAT_OPS_TOKEN="<ops-agent-token>" \
UAT_OUT=docs/qa/uat/suites/req0262-system-contracts-decodenaming/runs/2026-12-25-lean \
node scripts/uat/req0262-wave-p0-uat.mjs

# 3) 清理（保留 named volume）
docker compose -f deploy/compose/docker-compose.demo.yml -p lucy-req0262-p0 down
```

可选环境变量：`UAT_ADMIN_COOKIE`（已有管理员会话时跳过登录）、`UAT_NO_RESTART=1`（迁移后不重启容器，仅适合只读/幂等检查）、`UAT_SKIP_MIGRATION=1`（仅执行 API/Eval 与只读核对）、`UAT_WAL=1`（容器已启用 REQ-0171 WAL 权威时同时断言 WAL 同步与检查点文件）、`UAT_SKIP_ROLLBACK=1`（保留 v3 终态）。

## 证据与判定

按 [UAT 约定](../../CONVENTIONS.md)：每条用例保留脱敏 API/MCP 原始报文、容器内迁移 CLI 单行 JSON 输出、`access.yaml`/`ktx.yaml` 迁移前后摘要与备份文件名、`EffectivePermissions` 等价证明、原 Token 纯 MCP 正负控结果与耗时、`v3→v2` 回滚核验及静态门禁输出。缺项、真实浏览器缺口（本轮不涉及 WebUI 变更）或假跑次不得判 PASS。本轮只交付套件与驱动脚本，**不声称 UAT PASS**。
