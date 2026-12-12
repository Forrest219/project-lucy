# UAT-SUITE-TRACE-LEDGER — 调用流水 trace 级可追溯与存档

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-TRACE-LEDGER` |
| 当前配套目标 | `v0.43.0`（2026-12-12 残余复核，见 [范围单](../../../../releases/v0.43.0-scope.md)）；既有 scoped S5／PASS WITH GAP 不变 |
| 总账 ID | **P1-36**／REQ-030-057（主合同）；伴生 v0.25 审计增量（S01／S03／S05／S06）、P1-32／P1-33（导出规模与等价守卫） |
| 目标 | 证明：每条已落库的调用流水行（含协议请求、wiki、被拒调用；审计写入健康时即每条请求）都带调用链路 ID 并能还原阶段记录；调用流水行与阶段记录同事务；封存包带阶段记录文件且与库对账；协议与 wiki 的主状态不再大面积 `unknown`；审计库不存内网地址与存储路径；热路径开销在门槛内。**合法用户的主路径（`lucy_query`、`initialize`）不因记录能力而变慢或失败** |
| 合同回链 | Spec [`lucy-20261116-trace-span-ledger-spec.md`](../../../../specs/lucy-20261116-trace-span-ledger-spec.md)（P1-36）；基准 [v0.25 审计增量 Spec](../../../../specs/lucy-20261020-v2p5-audit-increment-spec.md)；等价守卫 [`UAT-SUITE-EQUIV-GUARD`](../audit-scale-equivalence-guard/suite.md)；勾连 [e2e-ledger](../../../../governance/e2e-ledger.md) |
| cases | [cases.md](cases.md) |
| fixtures | [fixtures.md](fixtures.md) |
| runs | [runs/](runs/) |

## 必做／可选

| 必做 | 可选 |
|---|---|
| UAT-R0、UAT-TRC-01～UAT-TRC-11 | —（UAT-TRC-11 容量对应 Spec SC-11，必做；未跑或 O6 预算未冻结，套件不得写整体 PASS） |

## 状态说明

- 现行判定为既有[沙箱 Tier-A 跑次](runs/2026-11-17-claude-wide-sandbox-tierA.md) **PASS WITH GAP**；开发台为 v1.1 **S5.func（scoped）**。TRC-07／08／09 NOT RUN，正式 `mode=complete`／F-02 仍为历史残余，不以 scoped 收口推定整套 PASS。
- 原 Plan 的改前基线步骤是实施历史要求，既有跑次缺改前基线的事实仍保留；v0.43.0 复核不得把当前版本伪作改前版本或补写历史结果。

## v0.43.0 残余复核（2026-12-12）

- 先核现行 [审计证据主链 A1](../../../../specs/lucy-20261129-audit-evidence-chain-a1-spec.md) 是否已解决历史 F-02／完整导出问题，逐项映射现行格式、端点与正式证据；未证明前不推定通过，仍存缺口另列。保留原 SC-05 诊断包 scoped 出口。
- TRC-07／08／09 仍属完整套件必做残余；先按现行 Spec 校对用例口径，再决定补证／剩余修复。旧 cases 对全部 `tools/call` 不得 unknown、伪造 XFF 不改变 ACL／限流地址的更强断言不能自动扩大本次开发范围。
- 改动 `writeLog`、span 写入、阶段埋点或导出时，TRC-01／02／03／05＋EQ-01／02 关联回归照常；完整套件 PASS 仍要求原 R0、TRC-01～11 证据齐全。
- 与 [REQ-0219](../../../../specs/lucy-20261209-lucy-io-full-record-spec.md) 保留／维护日志和 [REQ-0220](../../../../specs/lucy-20261209-audit-inquiry-trace-upgrade-spec.md) 完整性呈现核查维护 Worker、Proxy lazy purge、统一 retention 的提前淘汰披露，不另建第二套合同。
- 本次仅登记配套复核，未执行新 UAT，不重开整条合同，也不因迁车自动授权新增修复。REQ-0136／REQ-0128 仍不在本次范围。

### 本版必须条件（与完整套件分列）

文档gate以 [Spec本版配套执行门](../../../../specs/lucy-20261116-trace-span-ledger-spec.md#本版配套执行门不新增产品-sc) 为准，不新增产品SC：

| Gate | 本版必须证据 |
|---|---|
| `G-043-TRC-REG` | 改writeLog/span/阶段/导出即跑TRC-01／02／03／05＋EQ-01／02，和主套件同一最终候选。 |
| `G-043-TRC-PRIVACY` | TRC-07按Spec三文本族映射：新外部body遵0219 D11整段external_text并独立bytes/hash，Lucy自有结构化码／受控文案按白名单与局部脱敏，legacy不回写；TRC-08五场景必跑。hdfs纯函数与sl_query可达性原证据边界分列，不把它们虚记全真已验。 |
| `G-043-TRC-PERF` | TRC-09同候选query/initialize测程，query P95增量≤5ms、initialize≤3ms、成功率不降；不以0219相对5%替代。缺可比改前基线记BLOCKED；已含span基线只能证明本版增量，不填补历史首次写入前基线。 |
| `G-043-TRC-COMPLETE` | 实测A1现行 `export-pack-v2`、`audit-export-manifest/v2`及spans映射；complete正向／失败关闭、同权限 `mode=diagnostic&confirmDiagnostic=true` 逃生与无读权负控，详见cases TRC-05。 |

本版gate通过不改2026-11-22 scoped出口，也不自动把旧07/08/09或complete残余销项；新证据须分别回链。本版指定集合之外的R0、TRC-01～11必做证据未齐仍不得写整套PASS。现实现与现合同偏离、不可达或需超授权新修复时，相关gate为 `BLOCKED`；本次仅文档，不改阶段、历史runs或UAT判定。

2026-12-12文档澄清：新外部错误文本以REQ-0219 D11为唯一边界；TRC-07不再同时要求同一外部body保留原REDACTED局部上下文。公网／版本等误伤反例只适用Lucy自有受控文案，稳定原因码在另一个白名单字段核对；external_text非空固定占位是有效诊断值。按明确映射验收，不扩大行为或运行授权，不改旧输出／历史跑次。

## 持续节奏

| 时机 | 跑哪些 |
|---|---|
| 改动 `access_trace_span` 写入、`writeLog`、阶段埋点或导出 v2 | UAT-TRC-01／02／03／05；同跑 `UAT-SUITE-EQUIV-GUARD` UAT-EQ-01／02 |
| 完整 TRACE-LEDGER 套件候选（原0.30合同，当前0.43配套） | UAT-TRC-01～11；UAT-TRC-09基线对比。0.43只主张本版gate时另列指定集合，不混作整套PASS |
| 新增阶段或改白名单 | 先改 Spec（D6），再改用例 02 的期望 |

## 边界

- 本套件是**本机 demo Docker 全真**复现，**≠** 客户现场验证，**≠** 功能合同收口，**≠** 可上线。
- UAT-TRC-03 的故障注入允许在 demo 审计库里临时建触发器；**必须在用例结束时清理**，不得遗留。
- 真实流量触发不了的分支（如 span 超过 32 的 `truncated` 汇总）与 `hdfs://` 路径脱敏只由 vitest 契约覆盖，**不写进 UAT PASS**；其余做不到全真的子项按 BLOCKED 停表，另请委托人授权降级，不得用 mock 凑绿。
- **夹具就绪门禁**：混合流量脚本（含发送清单）、规模夹具扩容脚本等由 Plan 步骤 0 交付；任一夹具未 dry-run 通过时，依赖它的用例记 **NOT READY**，不得写基线结果或 PASS／FAIL 现值；O6 容量预算未冻结前 UAT-TRC-11 同样 NOT READY。
- 第 2、3 层（防篡改、外送）不在本套件；不得在跑次里暗示已覆盖。
- 禁止用 vitest／CR／读代码冒充本套件 PASS。跑次不得写入 Bearer／密码明文。
