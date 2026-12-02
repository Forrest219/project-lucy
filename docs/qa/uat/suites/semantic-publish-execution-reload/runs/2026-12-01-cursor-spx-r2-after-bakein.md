# UAT-SUITE-SEMANTIC-PUBLISH-EXECUTION 跑次 — SPX-R0～07（bake-in 后）

| 元数据 | 内容 |
|---|---|
| 文档名称 | SPX-R0～07 跑次记录（demo:upgrade bake-in + 固定采样器） |
| 文档类型 | Test Report |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Tester（subagent） |
| 套件 | `UAT-SUITE-SEMANTIC-PUBLISH-EXECUTION` / REQ-0148 |
| 前次跑次 | [2026-12-01-cursor-spx-r1-after-fix](2026-12-01-cursor-spx-r1-after-fix.md) |
| **总结论** | **FAIL**（R0／01／02／03 **PASS**；04／05／06／07 未全绿。≠ S5） |

## 环境

| 项 | 值 |
|---|---|
| 前置协调 | 等待 WPT-03 `perf:page-trend:writes`（`wpt03-writes-20261201-173453.log`，`ok:true`／failures=0）结束后才 `demo:upgrade` |
| 升级 | `BUILDPLATFORM=linux/arm64` + `LUCY_DEMO_BUILD_MIRRORS=0` 平滑 `npm run demo:upgrade`（保留 volume）。`mcp-compat` 因 quiz Token 缺失 exit 2（与本套件无关）；容器已 recreate |
| 资源 | 升级后重施 customer-stability overlay：**2C／2Gi**（Memory=2147483648，NanoCpus=2e9） |
| 规模预检 | `npm run uat:scale-baseline:check:target-3m` 初检 T3M 追踪行 548389 **FAIL** → `ensure --profile target-3m` 补 +1611 → **550000 PASS**，检查 **退出码 0** |
| Bake-in | 容器含 `semantic-execution-settle.ts` 窗一开始落盘 `reloadRequestId`／`windowStartedAt` |
| gitSha | `63ed5f98888fd90fcb50d24401c06b7ef83b5884`（`gitDirty=true`） |
| WebUI | `http://127.0.0.1:55176` |
| MCP Proxy | `http://127.0.0.1:57881/mcp` |
| 身份 | 宽 `uat_spx_wide_agent`→`uat_role_wide_3k`；窄 `uat_spx_small_agent`→`uat_role_small`；对照 `uat_spx_ctrl_agent`→`uat_role_catalog_bound` |
| Token | `inbox/spx-uat-20261201/tokens.json`（0600；报告不记明文） |
| 跑器 | `inbox/spx-uat-20261201/spx-evidence.mjs`（`mcpReloadProbe` 无 503 静默重试；undici headersTimeout 900s；SSE 读回解析） |
| 证据根目录 | `inbox/spx-uat-20261201/evidence/` |

## 用例结果

| 用例 | 结果 | 摘要 |
|---|---|---|
| **SPX-R0** | **PASS** | `target-3m` 检查 0；2C／2Gi；三 Agent／三 Token（`spx-r0-r2.json`） |
| **SPX-01** | **PASS** | 独立源度量发布 + 过滤变更均 `confirmed`；内部读回含 `uat_spx_headcount` 与 `c0 > 5`；宽可查；窄拒；对照 `t_00002` 有事实行（`spx-01-r1.json`） |
| **SPX-02** | **PASS** | 窗内采到 `EXECUTION_RUNTIME_RELOADING`；`requestId=ser-ea260eab-…` 与 release `reloadRequestId` 对齐；窗长约 2.2s；窗后对照查询成功；sentinel gate **PASS**（`spx-02-r2.json`） |
| **SPX-03** | **PASS** | 仅 validate 后 ktx PID／stat22 不变（`spx-03-r2.json`） |
| **SPX-04** | **FAIL** | 前台 Chrome：工作台／发布记录均见 `StatusPill`（`data-tone`／`data-variant`／`data-size`，`rounded-pill`）双状态「索引已生效」+「问数面已装载／未核验／未装载」；`已生效` 计数＝`索引已生效`（无单独「已生效」／无「KTX 索引已生效」）。**未**截到窗内「问数面待确认」（结算窗约 2s）。截图 `inbox/spx-uat-20261201/evidence/spx-04-r2-workbench.png`（`spx-04-r2-browser.json`） |
| **SPX-05** | **BLOCKED** | 未能把独立源度量发布推到 `semanticExecutionStatus=failed`。窗内 `kill -9` ktx PID 后结算仍 `confirmed`（窗约 2s，杀进程晚于重载／读回）。坏 expr 校验被阻断。临时 operator 全局重载 **403 OWNER_REQUIRED** 已验；confirmed 上 retry **409** 已验（`spx-05-r2.json`） |
| **SPX-06** | **FAIL** | 档位／三 Agent／2C／2Gi 已记录；必做未全绿 |
| **SPX-07** | **FAIL** | 仅改 `t_00022` schema 条目 validate ~0.3s（不再整表 Headers Timeout）。一次发布可达 `failed`（读回不一致，`rel_20261201_103450_505_7c69b608`）。但宽角色得到「not a pre-defined measure」／行策略包装拒绝，**未**得到 `SEMANTIC_EXECUTION_STALE`；`sl_read_source` 无描述 marker；后续同路径 release 出现 `semanticExecutionStatus` 缺失→「问数面未核验」。retry cooling **429** 曾命中（`spx-07-r2.json`） |

## 关键证据

| 主题 | 路径 |
|---|---|
| 汇总 | `inbox/spx-uat-20261201/evidence/spx-results-r2.json` |
| SPX-R0／03 | `spx-r0-r2.json`，`spx-03-r2.json` |
| SPX-01／02 | `spx-01-r1.json`，`spx-02-r2.json`，`sentinel-gate-summary-r1.json` |
| SPX-04 | `spx-04-r2-browser.json`，`spx-04-r2-workbench.png` |
| SPX-05／07 | `spx-05-r2.json`，`spx-07-r2.json` |
| 控制台 | `spx-r2b-console.log` |
| SPX-02 根因（前次） | `inbox/20261201-req0148-spx02-reloading-gate.md` |

## YAML 恢复

- 跑次结束从 `yaml-backup-r1.json` 恢复 `_schema/uat_scale_mysql.yaml`（semantic-layer／config／runtime），删除 `t_00021` overlay。
- 清除 `semantic-execution-stale.json`／publish lock。
- 工作台仍可能显示镜像漂移待同步项（demo／mysql-aliyun orphan + restore 差集）；不属本套件 PASS 条件。

## 边界

- ≠ UAT PASS ≠ 可上线 ≠ Spec S5（未改 Spec 头部）。
- ≠ 功能合同收口。
- SPX-02 产品门控 + 采样器修复在本 bake-in 跑次已实证对齐。
