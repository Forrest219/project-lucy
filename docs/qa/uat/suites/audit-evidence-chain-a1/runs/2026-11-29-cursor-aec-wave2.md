# UAT-SUITE-AUDIT-EVIDENCE-A1 跑次

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-29 |
| 执行 | Cursor UAT-Run（REQ-0127 Wave 2 Task 5） |
| 环境 | Docker demo **scale**；`project-lucy-lucy-1`；WebUI `http://127.0.0.1:55176`；MCP `http://127.0.0.1:57881` |
| 代码 | 宿主 `webui/dist`＋`webui/server` 热拷进容器（`npm run demo:upgrade` 因 volume 名冲突未跑通）；health `gitSha=9b88e354`（镜像元数据；≠ 宿主 HEAD） |
| 凭据 | 临时 `uat_aec_runner` 写入卷内 `admins.yaml`（跑后保留；口令仅 `inbox/.uat-aec-admin.json` 0600） |
| 证据 JSON | [inbox/uat-aec-20261129-evidence.json](../../../../inbox/uat-aec-20261129-evidence.json) |
| 汇总 | **PASS WITH GAP**：7 PASS／1 FAIL／1 BLOCKED |
| 边界 | ≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |

## 用例

| ID | 结果 | 说明 |
|---|---|---|
| UAT-AEC-R0 | **PASS** | `uat:scale-baseline`=0（`UAT_LUCY_CONTAINER=project-lucy-lucy-1`）；seed exit 0；`accessLog=1_038_542`／`agents=509`／`completeAnchor=1` |
| UAT-AEC-01 | **FAIL**→**PASS**（2026-11-29 retest） | 初跑：无窗 `mode=complete` **409** `integrity_or_relation_failed`（`attribution_journal_baseline_unknown`）。复测：Seed-A1 补 `attribution_journal_baseline_seq=0` 后，**窄窗** `userId=uat_agent_001`＋锚点 `ts`±2h → **200** zip，`combinedComplete=true`（见 [fixtures.md](../fixtures.md) §UAT-AEC-01） |
| UAT-AEC-02 | **BLOCKED** | `projection_lag_hook_pending`：运行时代码无对外 lag 钩子 |
| UAT-AEC-03 | **PASS** | list `entries=1` ↔ diagnostic pack `calls-v2` 1 行；`primary_status` 列存在；list 7ms／pack ~1.4s |
| UAT-AEC-04 | **PASS** | diagnostic 窗内 `turns.csv` 含 `uat-aec-a1-complete-turn`；`calls-v2` 经 `effective_turn_id` 与 `confirmed` 串到锚点 |
| UAT-AEC-05 | **PASS** | 主链 CSV 无 ops／eval 通道行；`out_of_scope` 长度 5 |
| UAT-AEC-06 | **PASS** | 真实前台浏览器 **1920×1080**；导航~113ms／整段~669ms；诊断导出 title 无「正式保全」「SOX」 |
| UAT-AEC-07 | **PASS** | `tool=lucy_query` 超集筛选；披露「下列筛选不进入证据包」；~3.5s |
| UAT-AEC-08 | **PASS** | 空窗 complete **409**；diagnostic 含 **`empty_scope`**（另有 as-of／revisions 不足项）；API ~1.0s |

## 备注

- `npm run demo:upgrade`／`:scale`：`upgrade-lucy.sh` preserve check（`compose_lucy-demo-data` vs `project-lucy_lucy-demo-data`）退出 1；本次用热拷替代镜像重建。
- **UAT-AEC-01** 初跑失败根因：`access_log_asof_meta` 空表；已由 Seed-A1 补基线。无筛选 complete 在 scale 档仍预期 409（百万行 `ledger_seq` NULL）。

## WebUI 计时索引

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 669 ms | 1.4 s |

同一 Wave 2 跑次：AEC-06 浏览器诊断导出整段与 AEC-03 诊断包 API 分别观测，均约数。
