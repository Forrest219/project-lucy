# R3-W1 CR1 — 切源 / 金样本 / 夹具

## 概要

R3-W1 主会话第一轮 code review（CR1）。本轮交付三件：

1. **TB-171-F（T10 切源）**：SC-04 WAL 路径集成测试 ×2 + 切源编排脚本
2. **TB-172-W3（读面金样本）**：Wave 3 三端点金样本导出脚本
3. **TB-161-D（LCR-07C / AC11 夹具）**：LCR-07C 身份夹具种子脚本

## 验证

| 项 | 结果 |
|---|---|
| 新增测试（`wal-sc04-cutover.test.ts`） | 2 passed（撤权 ACTIVE_TOKEN + unsettled_operations 负控） |
| 全量 access-store + runtime + ops 单测 | 41 files / 392 tests passed |
| `npx tsc --noEmit`（新增文件） | 0 error（既有 2 个无关错误） |
| 切源脚本 `bash -n` | syntax OK |
| 金样本脚本 dry-run（无服务器） | exit 7（connection refused），URL 正确 `/api/admin/...` |
| 夹具脚本 dry-run（无服务器） | exit 7（connection refused），路径正确 `/api/admin/roles` |
| t10 `rollback-proof` dry-run（不存在项目） | exit 1（WAL CLI 正确拒绝），bundleDir 解析生效 |
| t10 `activate` | 无 WAL_WRITE exit 2；有则 exit 0 并打印完整 env（含 `KTX_PROJECT_ROOT`） |

## CR 修正（2026-12-04 第二轮）

初版 CR1 遇 4 项阻塞，已全部修复：

1. **t10 `stage` 漏传项目根 / WAL 开关**：加 `KTX_PROJECT_ROOT="$ROOT"` + `LUCY_SPLIT_WAL_READONLY_TEST=1`（硬编码）
2. **t10 `rollback-proof` 传父目录**：解析 export 输出 JSON `.bundleDir` 后传给 verify / stage
3. **golden-samples 路由不匹配**：改为 `/api/admin/row-policy/views/tables`、`/api/admin/authorization-summary/agent/:userId` + `/role/:roleId`、`/api/admin/access-map`；加 HTTP 200 + JSON 有效性双检
4. **lcr07c 路由 / Payload / 工具名 / 静默吞错**：改 `/api/admin/roles` + `/api/admin/agents`；payload 改 `{ dryRun: false, roleId, role: {...} }` / `{ dryRun: false, agent: { id, name, roles } }`；工具名改 `lucy_ops_concept_scan` / `lucy_ops_concept_set_canonical` / `lucy_ops_concept_reject`；去 `\|\| true` 改失败即退出；readonly Agent 改绑 `lucy_ops_reader`

测试假验证修复：

- 撤权对象改为 ACTIVE_TOKEN（seedWal 写入的唯一活跃 Token），非合成无关 Token
- 回退验证改为读取 staged `.ktx-ui/audit.sqlite` 的 `revoked_tokens` 表，断言含 ACTIVE_TOKEN
- 第二用例改为 SC-04 负控：撤权提交后未 runtimeAck 时 `readWalRollbackProof` 返回 `{ blocked, unsettled_operations }`，`publishWalRollbackBundle` 返回 refused
- 清理未使用导入（`parseAccessConfigText`）

## 171-F / T10 交付物

| 文件 | 内容 |
|---|---|
| `webui/server/access-store/wal-sc04-cutover.test.ts` | SC-04 WAL 权威路径集成测试 ×2：ACTIVE_TOKEN 撤权传播 + staged `.ktx-ui/audit.sqlite` 撤权表保留（回退不复活）；未 runtimeAck 时 `unsettled_operations` 负控拒绝导出 |
| `scripts/runtime/t10-cutover.sh` | 编排入口：`stage`（迁移）/ `activate`（打印激活 env）/ `rollback-proof`（export→verify→stage 三步回退证明） |

**切源路径**：`stage-access-wal` 已在 `start-split-test-plane.ts` 内接线（`LUCY_SPLIT_WAL_READONLY_TEST=1` 下 `tsx server/runtime/start-split-test-plane.ts stage-access-wal`）。运行时权威切换由 `LUCY_SPLIT_WAL_READONLY_TEST=1` + `LUCY_SPLIT_WAL_WRITE_TEST=1` 控制，legacy 恢复链跳过已由 `skipLegacyAccessRecovery: usesWalWriteProfile()` 实现。

**回退不复活**：SC-04 测试断言 staged `.ktx-ui/audit.sqlite` 的 `revoked_tokens` 表包含被撤权的 ACTIVE_TOKEN hash。该断言覆盖 Spec §4 SC-07「回退后已吊销 Token 继续拒绝」的存量继承要求。

## 172-W3 交付物

| 文件 | 内容 |
|---|---|
| `scripts/uat/export-wrc-golden-samples.sh` | 从运行实例捕获 `row-policy-views` / `authorization-summary` / `access-map` 三端 JSON 快照 + manifest（gitSha + 时间戳） |

**读面文件映射**（对应 Spec CR-03／CR-05／CR-06）：
- CR-05：`webui/server/admin/row-policy-views.ts`（`listRowPolicyTables`）+ `authorization-summary.ts`（`deriveAuthorizationSummary`）
- CR-06：`webui/server/admin/access-map.ts`（`foldAccessMapGraph` / `countOrphanGrants`）

## 161-D 交付物

| 文件 | 内容 |
|---|---|
| `scripts/uat/seed-lcr07c-fixtures.sh` | 创建 `uat_07c_concepts_write` 角色（仅 `semantic`）+ `uat_07c_wave1_role`（`governance+semantic`）+ 两个 Agent + manifest |

**LCR-07C 验证路径**：概念写 Agent 已持有效 Token → 所有者复核扩权至 Wave-1 → 原 Token 可预览 Wave-1 工具且未新增整钥吊销。负控：同组运维扩权拒绝（PGA-01／03）。

## 残项

- SC-04 Docker 完整套件（CDP-04）仍需 R3-W2 最终候选 Day-0 后跑次取证；本轮只提供单元级 SC-04 WAL 路径覆盖
- 172-W3 金样本需在 Docker `target-3m` 夹具上实际导出；脚本落盘但未执行
- 161-D 夹具需在 Docker demo 实例上实际 seed 并由所有者签发 Token；脚本落盘但未执行

## CR 修正（2026-12-04 第三轮）

复审修复确认两个脚本在 curl 输出捕获与 node env 传递上有 2 处阻塞：

1. **curl `-w` 输出位置 + `head -n -1` BSD 不兼容**：两脚本统一改为 `curl -sS -w '%{http_code}' ... -o "$file"`，stdout 直接捕获状态码，去除 `.tmp` / `tail -1` / `head -n -1`
2. **seed-lcr07c env 变量写在 node 命令之后不进 process.env**：改为 `CONNECTION="$CONNECTION" node -e ...` 前置赋值（`READONLY_ROLE` 同理），消除了 `"connections":[null]` / `"roles":[null]` 400 错误

验证：
- `CONNECTION=demo-mysql node -e ...` 正确输出 `["demo-mysql"]`；`node -e ... CONNECTION=...` 输出 `[null]`（修前 bug 确认）
- 两脚本 `bash -n` syntax OK
- dry-run connection refused exit 7，URL 与 HTTP 200 逻辑就绪
- 41 files / 392 tests 全绿（无回归）

## 结论

CR1 修正后通过（代码正确性 + 测试绿 + 脚本 syntax OK + dry-run 就绪）。三件交付物均为本轮运行取证的前置准备，不替代套件 PASS。送 Codex CR2。
