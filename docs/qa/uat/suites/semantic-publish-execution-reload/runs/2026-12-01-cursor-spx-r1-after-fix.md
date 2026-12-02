# UAT-SUITE-SEMANTIC-PUBLISH-EXECUTION 跑次 — SPX-R0～07（after fix）

| 元数据 | 内容 |
|---|---|
| 文档名称 | SPX-R0～07 跑次记录（读回修复后） |
| 文档类型 | Test Report |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Tester（subagent） |
| 套件 | `UAT-SUITE-SEMANTIC-PUBLISH-EXECUTION` / REQ-0148 |
| 前次跑次 | [2026-12-01-cursor-spx-r0-07](2026-12-01-cursor-spx-r0-07.md) |
| **总结论** | **FAIL**（SPX-01 读回修复后在 target-3m 可确认；02/04/05/07 未全绿） |

## 环境

| 项 | 值 |
|---|---|
| 栈 | 本机 `compose-lucy-1`，**2C / 2Gi**（NanoCpus=2e9，Memory=2Gi） |
| 规模预检 | `npm run uat:scale-baseline:check:target-3m` **退出码 0**（本跑次复验） |
| gitSha | `63ed5f98888fd90fcb50d24401c06b7ef83b5884`（`gitDirty=true`） |
| WebUI | `http://127.0.0.1:55176` |
| MCP Proxy | `http://127.0.0.1:57881/mcp` |
| 身份 | 宽 `uat_spx_wide_agent`→`uat_role_wide_3k`；窄 `uat_spx_small_agent`→`uat_role_small`；对照 `uat_spx_ctrl_agent`→`uat_role_catalog_bound`（三 Agent ID 互异） |
| Token | `inbox/spx-uat-20261201/tokens.json`（0600，报告不记明文） |
| 读回修复 | 镜像 / 运行时含 `sl_read_source` 别名与 yaml 解析（fixer 冒烟 `rel_20261201_084357_014_9871d786` confirmed）；跑器内部读回改 **KTX upstream `:7878`** |
| 证据根目录 | `inbox/spx-uat-20261201/evidence/` |

## 用例结果

| 用例 | 结果 | 摘要 |
|---|---|---|
| **SPX-R0** | **PASS** | 预检 0；2C/2Gi；`spx-r0-identity.json` |
| **SPX-01** | **PASS** | `rel_20261201_085557_967_7f088121` + 过滤变更 `rel_20261201_085700_770_4e3cbab3` 均 `semanticExecutionStatus=confirmed`；`sl_read_source` 读回含 `uat_spx_headcount` 与 `c0 > 5`；宽可查；窄拒；对照用 **catalog_bound 可编译源 `t_00002`**（`t_00001` 触发 `source_ambiguity_gate`）；治理 GET `200` |
| **SPX-02** | **FAIL** | 重载窗约 **2.5–3.4s**；`spx-02-r1.json` 未采样到 `EXECUTION_RUNTIME_RELOADING`；`stability-sentinel --mode=gate` **FAIL**（degraded / event_loop） |
| **SPX-03** | **PASS** | 仅 validate 不重启 PID/stat22 不变（`spx-03.json`，本跑次初跑复用） |
| **SPX-04** | **FAIL** | 浏览器 1920×1080：工作台「最近发布」见「索引已生效」「问数面已装载」，无单独「已生效」；**未**截到窗内「问数面待确认」；`/publish/history` 主表未稳定加载；截图工具失败；未比 `/admin/agents` StatusPill |
| **SPX-05** | **BLOCKED** | 无法稳定造出独立源 `semanticExecutionStatus=failed`（坏 filter 发布为 `blocked`）；`retry` on confirmed → **409** `SEMANTIC_RETRY_NOT_FAILED`；本账号 `POST /admin/mcp-runtime/reload` **200**（非所有者 403 未验） |
| **SPX-06** | **FAIL** | 档位与三 Agent 已记录；必做未全绿 |
| **SPX-07** | **FAIL** | 整表 `uat_scale_mysql.yaml` validate **Headers Timeout**（~330s）；跑次前曾遗留 publish lock / 工作台脏校验，已恢复 YAML |

## 关键证据

| 主题 | 路径 |
|---|---|
| SPX-01 | `inbox/spx-uat-20261201/evidence/spx-01-r1.json` |
| SPX-02 | `inbox/spx-uat-20261201/evidence/spx-02-r1.json`，`sentinel-gate-summary-r1.json` |
| SPX-03 | `inbox/spx-uat-20261201/evidence/spx-03.json` |
| SPX-04 | `inbox/spx-uat-20261201/evidence/spx-04-r1-browser.txt` |
| SPX-05 | `inbox/spx-uat-20261201/evidence/spx-05-partial-r1.json` |
| SPX-R0 | `inbox/spx-uat-20261201/evidence/spx-r0-identity.json` |
| 跑器修复 | `inbox/spx-uat-20261201/spx-run.mjs`（filename、`7878` 读回、MCP 503 重试）；`spx-evidence.mjs` |

## YAML 恢复

跑次结束已从 `yaml-backup.json` **恢复** `semantic-layer/uat_t3m_scale/t_00021.yaml`（删除 overlay）与 `_schema/uat_scale_mysql.yaml`；清除孤儿 `semantic-publish.lock` 一次。

## 边界

- ≠ UAT PASS ≠ 可上线 ≠ Spec S5（未改 Spec 头部）。
- 不等于功能合同收口。