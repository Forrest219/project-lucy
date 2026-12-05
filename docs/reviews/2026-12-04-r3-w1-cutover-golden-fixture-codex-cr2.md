# R3-W1（TB-171-F／TB-172-W3／TB-161-D）· 切源／金样本／夹具 Codex CR2（代理定稿）

| 字段 | 内容 |
|---|---|
| 日期／审阅人 | 2026-12-04／Gemini（经委托人明确授权代 Codex 执行独立第二轮 CR2 与定稿） |
| 基线 | `lucy-v0.40`，HEAD `379be24d3877d5268e14855eeeb42d6872f08825`＋送审工作区文件 |
| 送审依据 | [CR1（修正后）](2026-12-04-r3-w1-cutover-golden-fixture-cr1.md)、[CR2 送审请求](2026-12-04-r3-w1-cutover-golden-fixture-codex-cr2-pending.md) |
| 结论 | **有条件通过（R3-W1 前置切片定稿）**。送审 4 个交付文件均无未修复代码阻塞项，可由主会话更新进度板 §3／§4 并放行 **R3-W2**。 |
| 边界 | 本定稿仅核销 R3-W1 代码与脚本前置准备；**不放行** `G-DAY0` 及四套 `G-SUITE-*`，不登记 `TB-171-F`／`TB-172-W3`／`TB-161-D` 整项 `DONE`，不升 Spec 阶段，未改进度板、未执行 `git commit`。 |

## 审阅范围与基线限制

已逐行复核以下 4 个送审文件并与后端真实路由、CLI 协议、Ops 工具登记表及 WAL 回退实现交叉比对：

- `webui/server/access-store/wal-sc04-cutover.test.ts`
- `scripts/runtime/t10-cutover.sh`
- `scripts/uat/export-wrc-golden-samples.sh`
- `scripts/uat/seed-lcr07c-fixtures.sh`

本轮未修改业务代码、Spec／Plan／测试台／进度板，未执行 `git commit`。

## 四项重点核对结论

| 核对项 | 独立核对结果 | 判定 |
|---|---|---|
| 1. `t10-cutover.sh` 三模式（`stage`／`activate`／`rollback-proof`） | 顶部强制检查 `LUCY_SPLIT_READONLY_TEST=1`、`LUCY_SPLIT_WAL_READONLY_TEST=1` 及 `LUCY_SPLIT_RUNTIME=1 \|\| LUCY_WEBUI_TEST_PROFILE=1`；`stage` 显式传入 `KTX_PROJECT_ROOT="$ROOT"` 与 WAL 开关，对齐 `start-split-test-plane.ts:500–501` 与 `resolveProjectRoot()`；`activate` 额外要求 `LUCY_SPLIT_WAL_WRITE_TEST=1` 且仅打印环境变量、不拉起进程；`rollback-proof` 从 `wal-rollback-cli.ts export` stdout JSON 提取 `.bundleDir` 后再传给 `verify --bundle` 与 `stage --bundle`，符合 `publishWalRollbackBundle` 子目录布局与离线安全回退合同。 | **通过** |
| 2. `export-wrc-golden-samples.sh` 四端点与 JSON 校验 | 端点分别为 `GET /api/admin/row-policy/views/tables`、`GET /api/admin/authorization-summary/agent/:userId`、`GET /api/admin/authorization-summary/role/:roleId`、`GET /api/admin/access-map`，与 `webui/server/admin/routes/{row-policy,authorization-summary,access-map}.ts` 完全一致。使用 `curl -sS -w '%{http_code}' ... -o "$file"` 将状态码输出至 stdout、响应体写入目标文件，兼容 macOS BSD 与 Linux，且执行 HTTP 200 与 `JSON.parse` 双重校验，避免 SPA HTML 静默落盘。 | **通过** |
| 3. `seed-lcr07c-fixtures.sh` 路由／Payload／工具名／readonly 语义 | 路由为 `POST /api/admin/roles` 与 `POST /api/admin/agents`；Payload 显式携带 `dryRun: false` 与 `{ roleId, role: { description, allow } }` / `{ agent: { id, name, roles } }`，与 `roles.ts:4048`、`agents.ts:2239` 合同一致。概念写工具为 `lucy_ops_concept_scan`、`lucy_ops_concept_set_canonical`、`lucy_ops_concept_reject`，Wave-1 工具为 `lucy_ops_connection_tables`、`lucy_ops_source_import`，均与 `webui/server/ops/control-plane.ts` 注册名一致。环境变量 `CONNECTION` 与 `READONLY_ROLE` 已前置至 `node -e` 之前，无 `[null]` 序列化缺陷；已移除 `\|\| true` 静默吞错。 | **通过（见 N-02）** |
| 4. `wal-sc04-cutover.test.ts` 两用例覆盖 | 用例 1 真实撤权 `seedWal` 写入的 `ACTIVE_TOKEN`，验证 WAL 数据面冷读包含该撤权且 `policyRev` 对齐，并在 `publish → stage` 后直接打开 staged `.ktx-ui/audit.sqlite` 断言 `revoked_tokens` 表包含 `ACTIVE_TOKEN`（消除原合成无关 Token 与未验 SQLite 产物的假验证）。用例 2 覆盖未 `runtimeAck` 时的负向门禁：`readWalRollbackProof` 与 `readWalRollbackBundleState` 均返回 `blocked / unsettled_operations`，`publishWalRollbackBundle` 返回 `refused`。已清理未使用导入。 | **通过** |

## 非阻塞发现与后续边界

| ID | 事实说明 | 后续动作／边界 |
|---|---|---|
| N-01 | 三份脚本均只完成语法检查与无服务 dry-run，尚未在运行中的 Docker 实例上完成实跑取证。 | `t10-cutover.sh` 完整切源与 SC-04、`export-wrc-golden-samples.sh`（target-3m）导出、`seed-lcr07c-fixtures.sh`（demo 实例 seed + 所有者签发 Token）均在 **R3-W2／W3** 补齐实跑证据；本轮不替代套件 PASS。 |
| N-02 | `seed-lcr07c-fixtures.sh` 默认将 `uat_07c_readonly_agent` 绑定到 `lucy_ops_reader`（支持 `LUCY_UAT_READONLY_ROLE` 覆盖）。该角色依赖 demo / ops-evidence ensure 已将其落盘为正式 Role。 | 若目标实跑实例未预置正式 `lucy_ops_reader`，调用时需通过 `LUCY_UAT_READONLY_ROLE` 指定已有正式只读 Role，避免触发 `REFERENCE_TEMPLATE_NOT_ASSIGNABLE`。 |
| N-03 | [CR1](2026-12-04-r3-w1-cutover-golden-fixture-cr1.md) 下半部「171-F / T10 交付物」表格与「回退不复活」段落仍残留初版描述（`runtimeAck 记录 + 冷读精确代次`、`revoked_tokens.json`），与上方第二／三轮修正记录略有出入。 | 纯文档描述同步项，不阻塞放行；主会话后续可顺手对齐。 |
| N-04 | 当前工作区除 R3-W1 外，还混有 `HelpCenter`、`MarkdownPreview`、`db-increment-visibility` UAT 等未提交改动。 | 后续若执行 R3-W1 提交，须严格按 R3-W1 文件清单暂存，勿混入无关改动。 |

## 独立补充验证

本轮 CR2 在 `/Users/zhangxingchen/Projects/project-lucy` 独立执行以下核验：

```text
bash -n scripts/runtime/t10-cutover.sh scripts/uat/export-wrc-golden-samples.sh scripts/uat/seed-lcr07c-fixtures.sh
→ bash-n: OK（三个脚本均具 +x 权限）

LUCY_SPLIT_READONLY_TEST=1 LUCY_SPLIT_WAL_READONLY_TEST=1 LUCY_SPLIT_RUNTIME=1 LUCY_SPLIT_WAL_WRITE_TEST=1 \
  bash scripts/runtime/t10-cutover.sh activate /tmp/demo-proj
→ LUCY_SPLIT_READONLY_TEST=1 LUCY_SPLIT_RUNTIME=1 LUCY_SPLIT_WAL_READONLY_TEST=1 LUCY_SPLIT_WAL_WRITE_TEST=1 KTX_PROJECT_ROOT=/tmp/demo-proj

cd webui && npx vitest run --maxWorkers=1 \
  server/access-store/wal-sc04-cutover.test.ts \
  server/access-store/wal-rollback-bundle.test.ts
→ 2 files / 11 tests passed（wal-sc04-cutover 2 passed + wal-rollback-bundle 9 passed）

git diff --check docs/plans/lucy-20261203-s2-s3-s4-dependency-progress-plan.md
→ exit 0（无空白格式错误）
```

**CR2 定稿：R3-W1 前置切片有条件通过，无未修复代码阻塞项；可由主会话回写进度板 §3／§4 并放行 R3-W2。**
