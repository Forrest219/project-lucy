# Wave 1 第五批 · 写完成即断连、跨窗在途与保留窗对账

| 元数据 | 内容 |
|---|---|
| 文档名称 | Wave 1 第五批 · 写完成即断连、跨窗在途与保留窗对账 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-28 |
| 撰写人 | KSXC 主会话（deepseek-v4.1-flash-1214） |
| 委托人 | Zhang Xingchen |
| 基于材料 | `485778460`、`6675fc12e`、`8e0a3e9e6`、`e61abd13e`、`801166b31`、`d0e926c8f`；[第四批报告](../2026-12-28-trace-wave1-b4-dto4/report.md)；本目录 `ior-*.json`、`elements-observed.json`、`mip-summary.json` |
| 适用范围 | REQ-0219 IOR 故障验收复验与 REQ-0220 ATU-E 元素观察；不构成重冻、不改正式台账判定 |
| 输出位置 | `docs/qa/uat/suites/audit-inquiry-trace-upgrade/runs/2026-12-28-trace-wave1-b5-flush/report.md` |

2026-12-28 · REQ-0219 / REQ-0220 · 本机隔离栈复核

**写完成即断连的早断连已不漏行：IOR-08 新增的整段写出与缺 1 字节两种早断连均只有一条访问行，终态 `response_failed`、原因 `client_closed_before_send`，投影 `failed`，既非直接写出也非账本重建。准入后再断开的对照仍为 `client_closed` 并按请求 ID 匹配。IOR-06 三个客户端先返回的步骤在等账本落盘后全部通过，仅剩缓冲上限夹具未配置。IOR-07 保留窗对账（F）与真实跨整点在途（E）均通过，进程停点（C）仍需 kill 授权。ATU-E 已采到 14 组元素观察，其中 8 组含待判定观察项。MIP 绝对判定 PASS、相对 SEED_ONLY，伴随哨兵 FAIL。** 未重冻候选，未改正式台账判定。

## 候选与环境

[输入清单](ior-input.json) 绑定隔离项目 `lucy-ior-trace-b5r-1228`、镜像 `sha256:c9e99aa2…65fc`（`e61abd13e`，含 `8e0a3e9e6` 读体中断记录与 `e61abd13e` 关闭回调沿用原 trace）、专用命名卷与回环端口。宿主脚本为 `d0e926c8f` 之上加本批 oracle 修订（见下文），运行时尚未提交。故障点、上游响应上限 131072 字节与上游超时 30 秒随 `recheck.yml` 只重建 lucy 容器；X 夹具按 [fixtures-ior.md](../../../lucy-io-full-record/fixtures-ior.md) 启用：SSE 保持 55 秒、对容器内捆绑 KTX 进程 `SIGSTOP`／`SIGCONT`，T 夹具只对隔离测试键做回填与清除（`IOR_T_PURGE=1`）。`IOR_F_BUFFER_OVERFLOW` 未配置。

| 轮次 | 文件 | 范围 | 说明 |
|---|---|---|---|
| 首轮 18:37 | [ior-first-on.json](ior-first-on.json) | 04/06/07/08 | 上一会话；IOR-06 三项假失败（窗口先关）、E/F 未接线 |
| 第二轮 | [ior-before.json](ior-before.json) · [ior-on.json](ior-on.json) · [ior-restored.json](ior-restored.json) | 04/06/07/08，X 夹具 | IOR-04 PASS；IOR-07 F 通过；06/08 存在下文列出的时序假失败 |
| 中间轮 | [ior-on-intermediate.json](ior-on-intermediate.json) | 06/08 | 仅部分步骤等待；8 ms 断连入口落到下一步窗口 |
| 复核轮 | [ior-on-recheck.json](ior-on-recheck.json) · [ior-restored-recheck.json](ior-restored-recheck.json) | 06/08，带观察值 | 本批判定依据 |
| 整点轮 | [ior-on-crosshour.json](ior-on-crosshour.json) | 07，`IOR_SSE_CROSS_HOUR_MS=3600000` | E 的真实跨整点观察 |

每轮 `before`／`restored` 阶段故障路由为 404，`on` 阶段为 200；每例结束后故障清单为空，合法查询均返回 4 行、1 条访问记录、账本与投影 `delivered`。

## REQ-0219 · IOR-08 早断连矩阵

[复核轮回执](ior-on-recheck.json) 中 b2 以传输层写完成触发断开，不再依赖延时，并显式断言写出已完成且响应未到达客户端；b3 先观察到 `request_admitted` 再断开作对照，并断言访问行入口类别为 `tools_call`，避免准入后断连被误标为 `admission_reject`。

| 场景 | 账本阶段 | 访问行 | 直接写出 / 账本重建 | 终态原因 | 投影 |
|---|---|---:|---|---|---|
| b2 整段写出即断连 | received → response_failed | 1 | 否 / 否 | `client_closed_before_send` | failed，明细同原因 |
| b2 缺 1 字节写出即断连 | received → response_failed | 1 | 否 / 否 | `client_closed_before_send` | failed，明细同原因 |
| b3 准入后断连（对照） | received → request_admitted → response_failed | 1，匹配请求 ID | — | `client_closed` | failed |

第四批遗留的"只有 received 与 interrupted、无访问行"在两轮复跑中均未再出现；[上一会话的探针](early-disconnect-probe.json)（b5 栈，镜像 `sha256:8b65bdc5…`，与本批 b5r 主回执的 `c9e99aa2…` 不同）在整段与缺 1 字节两组各 10 例均得到 1 条访问行；但其 full-delay 组有 2/10 在 `response_prepared` 后断连（`client_closed_before_finish`）仍为 0 条访问行，属于发送中断开路径，本批 c 场景只判定终态与原因、未断言访问行数，列为下一批待核。b（6 ms 定时）仍按 `client_closed`／`client_closed_before_send` 两可判定。c 自然发送中断开仍被传输层缓冲吸收，改用响应写入故障点后 PASS。e SSE 中途关闭在第二轮 FAIL（`sse_close_reason_wrong`），首轮、中间轮与复核轮均 PASS 且原因 `subscription_closed_before_finish`，按间歇保留记录。`i_legacy_row_unknown_legacy` 因栈内无改造前行 BLOCKED；`f_restart_before_response_interrupted` 因未授权 kill BLOCKED。

## REQ-0219 · IOR-06 入口类别

复核轮 IOR-06 52 项中除 `buffer_overflow`（夹具未配置）外全部判定项 PASS；用例级结论仍为 BLOCKED（夹具未配置），IOR-08 用例级同为 BLOCKED（改造前行夹具与 kill 授权），以下"通过"均指检查项。`sse_at_least_3_frames_observed` 在 55 秒保持下观察到 3 帧；`upstream_timeout` 在 KTX 暂停、30 秒超时下恰有 1 条账本入口、类别 `tools_call`，恢复后控制查询正常；`body_read_interrupted` 与 `client_disconnect_before_response` 各恰有 1 条入口与 1 条投影行。`no_unmapped_ledger_ingress_in_window` 无幻影入口。

本批对 IOR-06 oracle 做了两处修订，均为测试基建，不改产品：

1. `body_read_interrupted`、`client_disconnect_before_response`、`upstream_timeout` 三个步骤在客户端返回后等待账本入口落盘（上限 5 秒）再截止窗口。原因：`rawTruncatedPost` 与 abort 客户端在断开瞬间即返回，服务端在关闭回调或上游超时后才落盘；首轮与中间轮的 `ledger_ingress_missing`／`ledger_ingress_duplicated` 均为同一条入口落到相邻窗口所致。
2. `client_disconnect_before_response` 的入口类别同时接受 `tools_call` 与 `admission_reject`，与同文件账本准入失败步骤的 Spec D1 口径一致；复核轮实际观察为 `tools_call`。

## REQ-0219 · IOR-07 跨窗与保留窗

[第二轮回执](ior-on.json) 中 A、B、D、G 共 15 项通过。F 在 T 夹具下通过：回填 366 天后清除，窗口结算无缺口，再次回填插入 0 条，控制查询仍为 `response_delivered`。C 因未授权 kill BLOCKED。E 在第二轮按配置如实 BLOCKED（`cross_hour_wait_not_configured`）。

[整点轮回执](ior-on-crosshour.json) 以 `IOR_SSE_CROSS_HOUR_MS=3600000` 单独跑 IOR-07：SSE 于 19:59:00 开启并跨过 20:00:00 仍打开，边界前窗口为 `pending`（原因含 `in_flight`，最早在途即该操作的接收时刻），结算后同一窗口 `settled`，该操作不在缺口、重复或缺终态清单，恰有 1 条访问行，终态 `response_failed`、原因 `subscription_closed_before_finish`，E 判定 PASS；F 再次 PASS；C 仍 BLOCKED。整点轮结束后同样恢复无故障点状态并通过控制查询。

## REQ-0220 · ATU-E 元素观察与 traceSchema 分隔符

[观察回执](elements-observed.json) 使用前台 Chrome 159.0.8154.113、1920×1080，绑定 `trace-b5-1228-r2` 种子，14 组覆盖 E1–E20，页面错误 0，每组并行纯 MCP 查询均成功。以下为观察值，不是判定；判定映射待对照 Spec 元素清单逐条确认。

| 观察组 | 覆盖元素 | 浏览器 ms | false 观察项 |
|---|---|---:|---|
| access | E1, E6, E10, E11, E17 | 16241 | `callsAfterSwitch` |
| empty | E2, E17 | 3178 | `adjustTime`, `noNotice` |
| zero-turns / zero-calls | E5, E10 | 2212 / 1674 | — |
| shapes | E12 | 22756 | — |
| drawer | E8, E9, E14, E15, E19, E20 | 4585 | `delivery` |
| event | E16, E19 | 8961 | 驱动 TimeoutError |
| missing | E19 | 1385 | — |
| chain | E13 | 3051 | `previous`, `expired` |
| delay | E3 | 12643 | `list` |
| listFailure | E4 | 9725 | `grid` |
| facetAndStepFailure | E4, E7 | 10152 | — |
| legacy | E7, E15 | 958 | — |
| export | E8, E18 | 7497 | `more`, `large` |

[分隔符回执](trace-schema-separator.json) 记录 `801166b31` 的修正依据：查询串以 `??` 拼接时 `traceSchema` 未被识别（`trace:false`、字段为空），改为 `?` 后返回 `trace` 字段。

## MIP 与哨兵

[摘要](mip-summary.json)：`lucy-mip-trace-b5r-1228` 独立栈、lite 档，SIMPLE_WARM 绝对判定 PASS（20/20 正确、p95 形式通过），相对判定 SEED_ONLY（无已接受基线），有效判定 SEED_ONLY。伴随稳定性哨兵 FAIL：事件循环最大 4299 ms 与 1035 ms 超过 1000 ms 阈值，同值按 15 秒节拍重复上报。该时段主机并行运行 5 个 lucy 栈并持续构建镜像，疑为环境负载；需在空闲时段复跑后再作为门禁结论。

## 环境与复核

应用限额 2 CPU / 4 GiB，KTX 0.16.0 捆绑。四轮结束后 lucy 容器均以原 Compose 重建（无故障点、无上限与超时覆盖），故障路由 404、合法查询与 MCP 控制通过；命名卷保留。栈未 down，供后续批次复用。测试基建 `node --test scripts/uat/__tests__/{iqc-*,atu-*,ior-*,qcf-harness,trace-wave1*}.test.mjs` 通过，其中 [trace-wave1-b5.test.mjs](../../../../../../../scripts/uat/__tests__/trace-wave1-b5.test.mjs) 回放本目录回执的正反例。
