# UAT-SUITE-AUDIT-EVIDENCE-A1 跑次（gapclose：AEC-02 钩子臂闭合）

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-AUDIT-EVIDENCE-A1 跑次（2026-11-29 kscc gapclose） |
| 文档类型 | Test Report（UAT 跑次记录） |
| 版本 | v1.0 |
| 撰写日期 | 2026-11-29 |
| 撰写人 | Claude（AEC-Gap，REQ-0127 Wave 2 补口） |
| 委托人 | xingchen |
| 基于材料 | [suite.md](../suite.md) · [fixtures.md](../fixtures.md) §投影滞后/§complete 可达 · [wave2 跑次](2026-11-29-cursor-aec-wave2.md) |
| 适用范围 | REQ-0127 测试台 `UAT-SUITE-AUDIT-EVIDENCE-A1` 结果登记；仅复测 02／钩子与 R0，其余沿用 wave2 |
| 输出位置 | docs/qa/uat/suites/audit-evidence-chain-a1/runs/2026-11-29-kscc-aec-gapclose.md |

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-11-29 |
| 执行 | Claude AEC-Gap（REQ-0127 gapclose） |
| 环境 | Docker demo **scale**；`compose-lucy-1`；WebUI `http://127.0.0.1:55176`；health `ktxRuntime.ready=true`、`insecureTestProfile:true`、`gitSha=ec66aa76`（≠ 宿主 HEAD 摘要口径，宿主 dirty 含本次 `audit.ts` 钩子修复） |
| 凭据 | 临时管理员 `uat_aec_runner`（owner）写入卷内 `admins.yaml`；口令仅存 `inbox/.uat-aec-admin.json`（0600，不入仓库） |
| 证据 JSON | [inbox/uat-aec-gapclose-20261129-evidence.json](../../../../inbox/uat-aec-gapclose-20261129-evidence.json)（含修复前/后两轮双臂） |
| 汇总 | **PASS**：R0 PASS；02 PASS（本次）；01 经无头对照臂再证；03–08 沿用 wave2 PASS |
| 边界 | 功能合同收口另见 [收口记录](../../../reviews/2026-11-29-req0127-s5-closure-record.md)；**≠ 可上线** |

## 用例

| ID | 结果 | 说明 |
|---|---|---|
| UAT-AEC-R0 | **PASS** | `uat:scale-baseline` 全表 **PASS（退出码 0）**：角色 200／Agent 500／足凭据 500／总凭据 1500；审计行全历史 1_085_200／30 天 280_271。seed 复核 `accessLog=1_087_766`／`completeAnchor=1`／`floorsMet=true` |
| UAT-AEC-01 | **PASS**（沿用 wave2＋本次对照再证） | wave2 复测已 PASS；本次无头对照臂同窗 `userId=uat_agent_001`＋锚点 `ts=2026-11-29T14:41:35.027Z`±2h → **200** zip（6631 B，`PK`），manifest `exportMode=complete`／`combinedComplete=true`／`asOf=ledgerUpperSeq=349303` |
| UAT-AEC-02 | **PASS**（本次闭合） | 钩子臂：同窄窗＋`x-lucy-uat-projection-lag: 1` → **409**，`error.code=PROJECTION_NOT_CAUGHT_UP`，无 zip（content-type JSON）。无头对照臂：同窗无头 → **200** zip。头在测试档外被忽略由单测钉住 |
| UAT-AEC-03–05 | **PASS**（沿用 wave2，未复测） | list↔pack 串链／turns↔calls 勾稽／主链无 ops/eval 行——wave2 证据仍指同一 scale 栈与同一 seed 锚点（`uat-aec-a1-complete-turn`／`-req` 本次仍在库） |
| UAT-AEC-06 | **PASS**（沿用 wave2，未复测） | 浏览器臂 1920×1080；本跑次为 API 钩子臂，无 UI 改动，不重跑 |
| UAT-AEC-07／08 | **PASS**（沿用 wave2，未复测） | 超集筛选披露／空窗 `empty_scope`——无相关代码改动 |
| 单测回归 | **PASS** | `npx vitest run audit-a1-projection-lag-hook.test.ts audit-export-n26.test.ts` → 2 文件 11 用例全绿 |

## AEC-02 钩子臂细节（gapclose 修复）

- 初跑（修复前）发现实现缺口：`performExportV2`／`buildExportPackV2` 对 `projectionLag>0` 且 complete 先抛 `projection_lag_exceeded`，路由 catch 后返回 **409 `EXPORT_FAILED`**，fixtures §投影滞后钉死的 `PROJECTION_NOT_CAUGHT_UP` 分支不可达（证据 JSON `arms.aec02_withHeader`）。
- 最小修复：`webui/server/admin/audit.ts` `export-pack-v2` 路由在进入导出构造**前**，`mode=complete && forcedLag>0` 直接返回 409 `PROJECTION_NOT_CAUGHT_UP`；自然 lag 路径与 N26 断言（仅 statusCode）不受影响。热拷进容器 `/app/webui/server/admin/audit.ts` 并 restart 后复测通过（证据 JSON `retestAfterFix.arms`）。
- 纪律：`export-v2` CSV 路由存在同形钩子注入点（本跑次未涉及其钉死错误码要求），按外科手术边界未改；如后续 UAT 覆盖 CSV 臂须另行处理。

## 环境与造数备注

- `uat:scale-baseline` 初跑 3 项 FAIL（角色 199／足凭据 480／凭据 1492）；`uat:scale-baseline:ensure` 的 `seed-scale-access.mjs` 基座计数正则高估（数出 6 角色/52 Agent，实际 3/32），重灌后仍 197/480 退出 1。按脚本支持的 env 覆盖机制之外的**手工补齐**：向卷内 `access.yaml` 以同款格式与同款 token hash 公式（`seed=20261123`）追加 `uat_role_201–203` 与 `uat_agent_469–488`（各 3 凭据）→ 200/500/1500 后基线全绿。seed 脚本基座计数缺陷**未修**（不在本条范围），登记为测试基建遗留。
- seed-access 重灌会剥离并确定性重建 `uat_agent_001–005`（token hash 公式不变，口令约定不变）；审计库锚点行（`uat-aec-a1-*`）未被触及，AEC-01 可达性保持。

## 备注

- `admins.yaml` 原有管理员未动；`uat_aec_runner` 为一次性跑次身份，跑后保留在卷内（与 wave2 惯例一致）。
- 容器经多次 stop/start（seed-access／钩子热拷），可写层内热拷的 `server/` 与 `dist/` 均保留。
