# UAT-SUITE-CONTEXT-CONTENT — MCP Wiki／Skill 真读真用 + ACL

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-CONTEXT-CONTENT` |
| 总账 ID | **P1-30**／REQ-030-051（**不入核心分母**） |
| 目标 | 经 MCP 验证业务 Wiki／业务 Skill 真读真用与 ACL，并验证自然问句能否在需要时主动采用已授权的业务上下文 |
| 合同回链 | 设计 [design-2026-11-15-uat-context-content-wiki-skill.md](../../../../design/design-2026-11-15-uat-context-content-wiki-skill.md) v0.2；Plan [lucy-20261115-uat-context-content-landing-plan.md](../../../../plans/lucy-20261115-uat-context-content-landing-plan.md)；勾连 [e2e-ledger](../../../../governance/e2e-ledger.md) |
| 必做宿主 | 真读真用与 ACL 组＝Claude Code CLI＋Cursor Agent CLI；默认上下文组＝**可见来源治理口径（必做，05 模式）＋单验证原生 MCP 宿主**（`kscc` 或 Kimi Code；纯宿主能力不足记 BLOCKED）。两组分别判定，见 fixtures。 |
| cases | [cases.md](cases.md) |
| fixtures | [fixtures.md](fixtures.md) |
| runs | [runs/](runs/) |
| 真读真用与 ACL 判定脚本 | `node scripts/uat/judge-context-content.mjs` |
| 真读真用与 ACL 播种脚本 | `node scripts/uat/seed-context-content.mjs`（Admin Cookie 播种 + R0-SEED 探针；可复跑） |

## 真读真用与 ACL 复跑

1. 确认本机 demo WebUI／MCP 健康；按 [fixtures.md](fixtures.md) 取 Admin Cookie（路径 only，不写密码）。  
2. `node scripts/uat/seed-context-content.mjs` → 产出新 run-nonce、三身份 Token、Wiki／Skill；R0-SEED 探针须过。  
3. 双宿主各跑 [cases.md](cases.md) 必做场景（允许／通道 deny／对象 ACL deny；Wiki + Skill）；写 `runs/<date>-claude-*.md` 与 `runs/<date>-cursor-cli-*.md`（只记 sha256 前 12，不写明文 nonce／Token）。  
4. `node scripts/uat/judge-context-content.mjs` → 判定 JSON 落 `inbox/uat-ctx-content-<date>/`；INDEX／e2e-ledger 跟进态与 JSON 同句。  
5. 测后清理：ACL／内容 → Agent → Role（见 fixtures）；空 Wiki stub 残留可接受。

## 真读真用与 ACL 必做／可选

| 必做 | 条件／可选 |
|---|---|
| UAT-R0、UAT-CTX-R0-SEED、WIKI-01／02／03／04、SKILL-01／02／03／04；双宿主各一份跑次 | WIKI-01S（search）；默认 demo 问数 Token 探针（仅凭据可用时） |

## 默认使用业务上下文

[用例](cases.md#默认使用业务上下文) · [夹具](fixtures.md#默认使用业务上下文夹具) · [测试台判定](../../INDEX.md#默认使用业务上下文)

合同回链：[P1-77／REQ-030-098 Spec](../../../../specs/lucy-20261123-default-business-context-adoption-spec.md) · [实施 Plan](../../../../plans/lucy-20261123-default-business-context-adoption-plan.md)。测试台覆盖宿主质量和性能，实际注入及 lint 证据按 Spec 对应项归档。

改前基线（2026-11-23，`322438a2`）：[kscc 跑次](runs/2026-11-23-kscc-ctx-default.md) 复现「需提示才可用」（02/03/04 自然 FAIL、显式 PASS）；[kimi 跑次](runs/2026-11-23-kimi-ctx-default.md) 自然问句均主动采用。必做宿主 Claude/Cursor CLI 本机未装，经委托人当次指示以 kscc＋kimi 替换，基线不构成套件 PASS。

**v1.5 复盘重开设计（2026-12-13 委托人授权，退回 S1 草案）**：以同一冻结构建的开关对照为 A／B——A＝`LUCY_CONTEXT_ADOPTION_INSTRUCTIONS=0` 关闭本条指引，B＝同一构建叠加 P1-77（开关默认开启）。两次正式跑次（kscc 1.3.8／`glm-5.3-flash`；Kimi Code 2.8.1／`kimi-code/kimi-for-coding`）均 FAIL：规则可见性已修复（`[C1b]` 274B、`[C6]` 1268B，SC-08 33/33，`initialize` `ΔP95=-2.03ms`），但首尝试查询纪律、C6 去重与零非原生旁路仍不满足；05（可见来源治理口径）稳定通过，02–04（模型自主检索）反复失败。[R1 对抗性评审](../../../../reviews/2026-12-13-req030-098-spec-adversarial-review-r1.md) 已指出「服务端附带口径」与 §5.1 的矛盾，本版已将该机制移出 098。

据此把本组拆为：① **可见来源治理口径（必做，05 模式）**——度量描述／口径绑定已定义时直接查数并披露来源；`02/05` 在模型不主动检索时仍须答对；`03/04` 的规程读取为信息项（规程交付属 [REQ-030-114](../../../../backlog/README.md)）；② **宿主采纳（逐宿主信息项）**——模型是否主动检索按信息项登记，不单独判 FAIL；SC-01 为诊断（info），不单独判 PASS/FAIL。新增**纯宿主 R0 门禁**（instructions 含 `[C1b]`／`[C6]` 锚点且字节数 ≥ 规则块总长、零 Bash／HTTP 旁路、原生工具可调用）；首尝试纪律／C6 属必做结果，失败一律记 FAIL。环境仍为隔离 Docker **`lean`**＋`seed-context-default.mjs`；精简 [PERF](cases.md#uat-ctx-default-perf)（`initialize` A/B ≥10 次＋`01/05` ≥3 次＋`02/03/04` ≥3 次＋`06` 受控故障）保留；[MIX](cases.md#uat-ctx-default-mix) 豁免退场。

**S5 待采纳质量需求**：098 的 S5 需 REQ-030-113／REQ-030-114 收口；在此之前最多 `S4.2` 或保持 `S1`，不得以协议层证据（SC-07①／SC-08）单独收口。

此组未来跑次使用 `runs/YYYY-MM-DD-<agent>-ctx-default.md`，按用例表逐项记录。现有 `judge-context-content.mjs` 继续覆盖原真读真用与 ACL 组。默认上下文组的判定器与采集器已支持 kscc／ksxc／Kimi Code 三种 stream-json，**52 项本地单测**通过；两次正式跑次证据见 [2026-12-13 跑次](runs/2026-12-13-kscc-ctx-default-uat.md)。各组独立登记，旧 ACL 组 PASS WITH GAP 不覆盖本组。

2026-12-13 委托人授权结合 UAT 结论优化 Spec 套件并退回草稿；本组阶段为 `S1`，未获开发授权，不主张 UAT 通过。

## 边界

- 本套件主张 **客户／终端用户场景** UAT，**≠** 可上线，**≠** 功能合同收口。  
- 禁止用 vitest／Code Review／`cc-lucy-skill-probe` alone 冒充 PASS。  
- 临时资源前缀 `uat-ctx-content-`；Role／Agent id 带 run-nonce；测后按「ACL／内容 → Agent → Role」清理。  
- 真读真用与 ACL 的 INDEX PASS 须可由判定 JSON 复算；默认上下文组须「可见来源治理口径（必做）」全过且纯宿主门禁满足后方可登记 PASS；宿主能力不足记 BLOCKED；无宿主过门禁时按 P2 四选一登记 `S5.defer` 或拆分，不以协议层证据单独收口 S5。
- 跑次不得写入密码、Token 明文、原始 nonce（只写 `sha256` 前 12 位）。
