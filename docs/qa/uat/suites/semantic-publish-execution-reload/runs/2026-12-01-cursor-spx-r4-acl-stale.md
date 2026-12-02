# UAT-SUITE-SEMANTIC-PUBLISH-EXECUTION 跑次 — SPX-R4（ACL STALE 物理表解析 bake-in）

| 元数据 | 内容 |
|---|---|
| 文档名称 | SPX-R4 跑次记录（`acl.ts` `resolveSourceEntry` bake-in 后复证 SPX-07） |
| 文档类型 | Test Report |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Tester（subagent） |
| 套件 | `UAT-SUITE-SEMANTIC-PUBLISH-EXECUTION` / REQ-0148 |
| 前次跑次 | [2026-12-01-cursor-spx-r2-after-bakein](2026-12-01-cursor-spx-r2-after-bakein.md)（及 inbox 笔记 `20261201-req0148-spx07-stale-gate.md`／r3 失败：`measure-not-defined`／`row_policy`） |
| **总结论** | **FAIL**（本跑聚焦：SPX-07 **PASS**；SPX-05 **BLOCKED**；SPX-04 **SKIPPED**。整套仍未全绿。≠ Spec S5） |

## 环境

| 项 | 值 |
|---|---|
| 升级 | `LUCY_DEMO_BUILD_MIRRORS=0 NPM_REGISTRY= UV_INDEX_URL= APT_MIRROR= BUILDPLATFORM=linux/arm64 npm run demo:upgrade`（保留 volume）。`mcp-compat` quiz Token 缺失 exit 2（与本套件无关） |
| Bake-in | 容器 `acl.ts` 含 `sourceMapLookup → resolveSourceEntry`（物理表可命中 STALE） |
| 资源 | customer-stability overlay：**2C／2Gi**（Memory=2147483648，NanoCpus=2e9） |
| 规模预检 | `npm run uat:scale-baseline:check:target-3m` **退出码 0**（T3M 追踪行 550108） |
| gitSha | `63ed5f98888fd90fcb50d24401c06b7ef83b5884`（`gitDirty=true`） |
| WebUI | `http://127.0.0.1:55176` |
| MCP Proxy | `http://127.0.0.1:57881/mcp` |
| Token | `inbox/spx-uat-20261201/tokens.json`（报告不记明文） |
| 跑器 | `inbox/spx-uat-20261201/spx-evidence.mjs` 07／05；辅助 `spx-07-stale-probe.mjs` |
| 证据 | `inbox/spx-uat-20261201/evidence/spx-07-r4.json`、`spx-07-r4-stale-probe.json`、`spx-05-r4.json`、`spx-results-r4.json` |

## 前置卫生

- 清掉 r3 残留 `uat_spx_manifest_only`／`description` 于 `t_00022`；删除 `t_00021`／`t_00022` overlay；清 `semantic-execution-stale.json`。
- 升级后遇 `semantic_recovery_required`（`rj_e26a97d8…`，schema 内容不可判定）＋孤儿 `semantic-publish.lock`：三树对齐干净基线后人工将 journal 标 `completed`，删 lock，方可发布。
- 一次长 publish 期间容器曾 exit（随后 recreate 恢复 healthy；`OOM=false`）。

## 用例结果

| 用例 | 结果 | 摘要 |
|---|---|---|
| **SPX-07** | **PASS** | Manifest-only 外科改 `t_00022`（singular `description:`＋`uat_spx_manifest_only`）。`semanticExecutionStatus=failed`（度量未写在独立源文件）。盘面武装 `uat_t3m_scale/t_00022`。宽角色 `lucy_query`／`lucy_read_source` 均 `reason=semantic_execution_stale`（中文「新口径尚未装载到问数面」）——**不再**落入 KTX `measure-not-defined` 或 `row_policy_requires_wrapped_tool`。对照源 query **OK**。retry cooling **429** `SEMANTIC_RETRY_COOLING_DOWN`，`semAfter=failed`。release `rel_20261201_123630_400_818c19eb`。**备注**：证据跑器 `readbackHasMarker=false`（内部 `sl_read_source` 读回不含被拒的 manifest description；config 树发布瞬间有 marker）——不挡本条 ACL STALE 复证 |
| **SPX-05** | **BLOCKED** | 仍无法把独立源度量发布推到 `semanticExecutionStatus=failed`。窗内采到 `unconfirmed`＋`reloadRequestId` 后 yank overlay 的 dockerExec **sh 语法失败**；`kill -9` ktx 后结算仍 **confirmed**（`rel_20261201_124433_116_d2e25936`）。宽查询可出数（非 STALE）。confirmed 上 retry **409** `SEMANTIC_RETRY_NOT_FAILED`；operator 全局重载 **403** `OWNER_REQUIRED` 已验 |
| **SPX-04** | **SKIPPED** | 可选 live「待确认」本跑未做 |

## YAML 恢复

- 跑次结束：`t_00022` 三树恢复干净条目；删除 overlay；清除 stale／lock。
- 未主张 Spec S5／UAT 整套 PASS／可上线。

## 边界

- ≠ UAT 整套 PASS ≠ 可上线 ≠ Spec S5（未改 Spec 头部）。
- ≠ 功能合同收口。
- 本跑证明：REQ-0148 ACL 热路径按物理表解析后，manifest-only `failed` 态问数门可命中 `semantic_execution_stale`。
