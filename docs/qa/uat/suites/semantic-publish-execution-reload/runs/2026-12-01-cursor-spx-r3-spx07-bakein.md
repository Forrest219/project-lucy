# UAT-SUITE-SEMANTIC-PUBLISH-EXECUTION 跑次 — SPX-R0～07（SPX-07 settle/defs bake-in）

| 元数据 | 内容 |
|---|---|
| 文档名称 | SPX-R0～07 跑次记录（demo:upgrade bake-in SPX-07 settle/defs + STALE 复证） |
| 文档类型 | Test Report |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Tester（subagent） |
| 套件 | `UAT-SUITE-SEMANTIC-PUBLISH-EXECUTION` / REQ-0148 |
| 前次跑次 | [2026-12-01-cursor-spx-r2-after-bakein](2026-12-01-cursor-spx-r2-after-bakein.md) |
| **总结论** | **FAIL**（R0／01／02／03／07 **PASS**；04／06 **FAIL**；05 **BLOCKED**。≠ S5） |

## 环境

| 项 | 值 |
|---|---|
| 前置 | WPT-03 writes 已结束；本跑次再平滑 `demo:upgrade` 烘入 SPX-07 修复 |
| 升级 | `LUCY_DEMO_BUILD_MIRRORS=0 NPM_REGISTRY= UV_INDEX_URL= APT_MIRROR= BUILDPLATFORM=linux/arm64 npm run demo:upgrade`（保留 volume）。`mcp-compat` quiz Token 缺失 exit 2（与本套件无关） |
| 资源 | 升级／ensure 后重施 **2C／2Gi**（Memory=2147483648，NanoCpus=2e9） |
| 规模预检 | `uat:scale-baseline:check:target-3m` 初检 T3M 追踪行 533752 **FAIL** → `ensure --profile target-3m` 补至 550000 → 检查 **退出码 0** |
| Bake-in | 容器含 `independentOverlayCoversAccepted`／单数 `description` 摘要；settle 失败时 STALE 覆盖 `changed ∪ 缺独立源` |
| 基线清洁 | 跑前确认 `t_00022` **无** `uat_spx_manifest_only`（三处 schema 均 clean） |
| gitSha | `63ed5f98888fd90fcb50d24401c06b7ef83b5884`（`gitDirty=true`） |
| WebUI | `http://127.0.0.1:55176` |
| MCP Proxy | `http://127.0.0.1:57881/mcp` |
| 身份 | 宽 `uat_spx_wide_agent`→`uat_role_wide_3k`；窄 `uat_spx_small_agent`→`uat_role_small`；对照 `uat_spx_ctrl_agent`→`uat_role_catalog_bound` |
| Token | `inbox/spx-uat-20261201/tokens.json`（0600；报告不记明文） |
| 跑器 | `inbox/spx-uat-20261201/spx-evidence.mjs`（r3 文件名；无 503 静默重试） |
| 证据根目录 | `inbox/spx-uat-20261201/evidence/` |

## 用例结果

| 用例 | 结果 | 摘要 |
|---|---|---|
| **SPX-R0** | **PASS** | `target-3m` 检查 0；2C／2Gi；三 Agent／三 Token（`spx-r0-r3.json`） |
| **SPX-01** | **PASS** | 独立源度量＋过滤变更均 `confirmed`；内部读回含 `uat_spx_headcount`；宽可查；窄拒；对照 `t_00002` 有事实行（`spx-01-r3.json`） |
| **SPX-02** | **PASS** | 窗内采到 `EXECUTION_RUNTIME_RELOADING`；`requestId=ser-ebd0bcd0-…` 与 release `reloadRequestId` 对齐；窗长约 2.07s；窗后对照查询成功（`spx-02-r3.json`） |
| **SPX-03** | **PASS** | 仅 validate 后 ktx PID／stat22 不变（`spx-03-r3.json`） |
| **SPX-04** | **FAIL** | 工作台见 `StatusPill` 双状态「索引已生效」＋「问数面已装载／未装载」；`已生效` 计数＝`索引已生效`；无「KTX 索引已生效」。**未**截到窗内「问数面待确认」（~2s 窗；另一次 API 发布锁卡住 status 长期空体后清 lock）。证据 `spx-04-r3-browser.json` |
| **SPX-05** | **BLOCKED** | 独立源度量无法稳定推到 `semanticExecutionStatus=failed`。窗内 `kill -9` ktx 后仍 `confirmed`；yank overlay 注入因 shell 语法失败未生效。坏 expr 仍被校验阻断。临时 operator 全局重载 **403 OWNER_REQUIRED**；confirmed 上 retry **409**（`spx-05-r3.json`）。**产品缺口**：健康独立源发布在执行层自愈／读回成功后没有稳定的用户面失败注入点，UAT 无法按 SC-05 造 `failed`＋STALE |
| **SPX-06** | **FAIL** | 档位／三 Agent／2C／2Gi 已记录；必做未全绿 |
| **SPX-07** | **PASS** | 干净基线外科改 `t_00022`（单数 `description:`＋Manifest-only 度量）：`rel_20261201_115857_676_6f62dacf` → `semanticExecutionStatus=failed`，detail「度量定义未写在独立源文件中，不得确认问数面已装载」。内部读回 `measures: []`。磁盘武装 `semantic-execution-stale.json`→`uat_t3m_scale/t_00022`。同跑次即时 MCP 曾先报「not a pre-defined measure」／行策略包装；**复证**（`spx-07-r3c-stale-live.json`）宽角色 `lucy_query`／`lucy_read_source` 均 `reason=semantic_execution_stale`＋中文「新口径尚未装载到问数面…」（非字面量 `SEMANTIC_EXECUTION_STALE` 大写串）。对照源在 settle 当时可查。retry cooling **429**。overlay 读回无 description marker（描述只在 Manifest） |

## 关键证据

| 主题 | 路径 |
|---|---|
| 汇总 | `inbox/spx-uat-20261201/evidence/spx-results-r3.json` |
| SPX-R0／03 | `spx-r0-r3.json`，`spx-03-r3.json` |
| SPX-01／02 | `spx-01-r3.json`，`spx-02-r3.json` |
| SPX-04 | `spx-04-r3-browser.json` |
| SPX-05／07 | `spx-05-r3.json`，`spx-07-r3.json`，`spx-07-r3c-stale-live.json` |
| 控制台 | `spx-r3-console.log` |
| SPX-07 根因／修复笔记 | `inbox/20261201-req0148-spx07-manifest-failed.md` |

## YAML／锁清理

- 套件结束 `restoreYaml`；跑后确认 `t_00022` 无 Manifest-only 度量。
- 清除 `semantic-execution-stale.json`。
- SPX-04 尝试遗留 `semantic-publish.lock`（>2min orphan）已移除；`t_00021` overlay 当前 absent（工作台仍可能显示镜像漂移待同步，不属本套件 PASS 条件）。

## 阻塞与产品缺口

1. **SPX-05**：独立源路径缺少可重复的 `failed` 造法（kill-ktx 自愈为 confirmed；校验层挡住坏 expr）。需产品侧可观测失败面或测试钩（非本 tester 改业务码）。
2. **SPX-04**：结算窗约 2s，「问数面待确认」前台捕获仍不稳定；StatusPill 双态合同已见。
3. **SPX-07 文案合同**：用户可见拒绝用 `reason=semantic_execution_stale`＋中文文案，不含大写 `SEMANTIC_EXECUTION_STALE` 字面量；用例措辞／采样器需对齐（采样器已改为认 reason／中文）。

## 边界

- ≠ UAT PASS ≠ 可上线 ≠ Spec S5（未改 Spec 头部）。
- ≠ 功能合同收口。
- SPX-07 bake-in（独立源覆盖闸＋单数 description＋空确认集 failed＋STALE 并集）本跑次已实证。
