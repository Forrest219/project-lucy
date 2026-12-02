# UAT-SUITE-MCP-DATA-PLANE-HA — MCPHA-03 规模栈构建扣留补跑（C103）

| 元数据 | 内容 |
|---|---|
| 文档名称 | P1-82／REQ-030-103 UAT-MCPHA-03 规模栈构建扣留补跑 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-11-29（Asia/Shanghai） |
| 撰写人 | Cursor Agent（C103 席） |
| 委托人授权 | [2026-11-29-c-d-scale-uat-authorization.md](../../../../reviews/2026-11-29-c-d-scale-uat-authorization.md)（C1-B＋C1-H1） |
| 基于材料 | Spec v0.3（v0.2-r1 A 类收窄）；formal＋gap-close；证据 `inbox/p182-mcpha03-c103-20261129/` |
| 适用范围 | 测试台判定；出口＝SC-01–05／07／08；**SC-06／MCPHA-05 SKIPPED**（移交 REQ-0119） |
| 输出位置 | `docs/qa/uat/suites/mcp-data-plane-ha/runs/2026-11-29-cursor-c103-mcpha03-scale.md` |

## 候选与规模档

| 项 | 值 |
|---|---|
| 隔离栈 | `lucy-uat-p18182`（compose project；不碰共享 `compose-lucy-1`） |
| WebUI／MCP | `http://127.0.0.1:55286`／`http://127.0.0.1:57991/mcp` |
| 资源 | **2 CPU／2 GiB**（`docker-compose.customer-stability.yml`） |
| 容量冻结 | token=4／agent=8／connection=16／global=24 |
| 候选 | `gitSha=00b2b04e14c1…`／`lucyVersion=0.35.0`／`gitDirty=true`（共享工作树其他任务） |
| 规模预检 | `uat:scale-baseline` → **PASS**（Hive 2 项 SKIPPED，同 formal 口径） |
| 规模数字 | Agent 550／足凭据 500／凭据 1574；正式角色 205；MySQL 表 1201＋宽表 1000 列；Wiki 303；Skill 107；审计全历史 ≥104 万／30 天 ≥23.5 万；superstore_orders=1000 |
| 身份 | A=`demo_agent`；B=`uat_agent_006`（均 `demo-mysql`） |
| 构建扣留夹具 | 临时在容器 `/app/webui/server/index.ts` 的 `getSourcesDisplaySnapshot` builder 内 `await sleep(12000)`；跑后已还原 `index.ts.orig` 并重启 |

## 判定

| ID | 结果 | 证据要点 |
|---|---|---|
| UAT-MCPHA-03 | **PASS** | 冷槽首读 `/api/sources` → **200＋`pending`**（`busyReason=build_wait_timeout`，API ≈10023 ms，`data=null`）；同窗双 Agent MCP `lucy_query`（`connectionId=demo-mysql`，`measures=["superstore_orders.order_count"]`）均 **count=1000**（≈2504／2511 ms）；首样本与 MCP **时间窗重叠**（启动差 1–2 ms）；浏览器 `/catalog` 可见「加载中…」（`primaryReady≈628 ms`，与 API 分列）；还原 hold＋重启后 `/api/sources` **fresh 200**（tables=34，≈6 ms）＋post MCP 双路=1000 |
| UAT-MCPHA-05 | **SKIPPED** | SC-06 移交 REQ-0119；本期不列入通过判定 |
| 其他必做（R0／01／02／04／06／07／08） | 沿用 formal＋gap-close **PASS** | 本跑次只补 03 同窗残余；未重开全套 |

## 计时分列（浏览器 vs API）

| 通道 | 观测 |
|---|---|
| API 展示读（忙窗） | 首响 200 pending／≈10023 ms；同批 6 样本均为 pending≈10.0–10.2 s |
| API 展示读（恢复） | 200／无 pending 标记／≈6 ms／有 tables |
| 纯 MCP A／B（忙窗） | 成交 1000／≈2504 ms／≈2511 ms |
| 纯 MCP post（恢复） | 成交 1000／≈1028 ms／≈1023 ms |
| 前台浏览器 | 导航→「加载中…」可见 ≈628 ms；截图 `inbox/…/browser-formal-*.png` |

## 套件结论

MCPHA-03 同窗残余关闭 → 套件升 **PASS**（05 仍 SKIPPED，不挡本期出口）。**GAP-UAT-P1-82 关闭**。

HEALTHCHECK 残余按授权 **C1-H1** 本条不处理。≠ 可上线。

## 原始证据

- `inbox/p182-mcpha03-c103-20261129/formal-hold-window.json`
- `inbox/p182-mcpha03-c103-20261129/formal-recovery.json`
- `inbox/p182-mcpha03-c103-20261129/formal-race.log`
- `inbox/p182-mcpha03-c103-20261129/premint.json`（仅 token 元数据／明文仅本机 inbox，不入库复述）
- `inbox/p182-mcpha03-c103-20261129/index.ts.orig`／`index.ts.hold`（夹具备份；容器已还原 orig）

## WebUI 计时索引

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 628 ms | 10023 ms |

MCPHA-03 忙窗：目录加载提示可见与同窗展示读 API 首响，均约数。
