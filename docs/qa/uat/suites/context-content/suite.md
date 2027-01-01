# UAT-SUITE-CONTEXT-CONTENT — MCP Wiki／Skill 真读真用 + ACL

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-CONTEXT-CONTENT` |
| 总账 ID | P1-30／REQ-030-051（真读真用与 ACL，不入核心分母） · P1-77／REQ-030-098（默认使用业务上下文） |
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

同构建开关关闭为 A、默认开启为 B。SC-01 只作归因。单验证原生宿主（kscc 或 Kimi Code），隔离 Docker lean。必做精简 PERF，MIX 豁免。

自然题和显式题逐题判业务结果、来源证据、首尝试、C6、零写及零旁路。只有是否主动检索为观察项，禁止跳过整题。 R0 无原生能力记 BLOCKED，正式题发生旁路记 FAIL。

098 的 S5 须 [113](../../../../specs/lucy-20261214-query-argument-normalization-spec.md) 与 [114](../../../../specs/lucy-20261214-query-context-delivery-spec.md) 分别收口，且本组 R0、SC-02–08 必做全过并有独立跑次。SC-01 仅诊断。

新增 UAT-CTX-DEFAULT-JOINT J0–J6 零追问、必要澄清与授权恢复对照，复跑前须按 [C6-1 至 C6-12](cases.md#判定器校准)校准。按[联合验收与证据归属](cases.md#联合验收与证据归属)逐项关联 113／114 的实际跑次，分开记录首查、交付、采用和指定来源遵循。

此组未来跑次使用 `runs/YYYY-MM-DD-<agent>-ctx-default.md`，按用例表逐项记录。现有 `judge-context-content.mjs` 继续覆盖原真读真用与 ACL 组。默认上下文组的判定器与采集器已支持 kscc／ksxc／Kimi Code 三种 stream-json，**52 项本地单测**通过；两次正式跑次证据见 [2026-12-13 跑次](runs/2026-12-13-kscc-ctx-default-uat.md)。各组独立登记，旧 ACL 组 PASS WITH GAP 不覆盖本组。

**S5｜PASS WITH FINDINGS**（`mip local`；≠ 可上线）：2027-01-01 隔离 Docker `lean`（`project-lucy:uat-v0460-de5ae9aa`，`gitDirty=false`）+ Claude Code `2.1.346` 完成 R0、SC-01–08 全套实测（核心 8/8＋五态 5/5 达标、`initialize` 12 轮 A/B 通过、5×3 轮全部 ≤120s、SC-08 37+52 单测全绿）；REQ-030-113 已 S5，REQ-030-114 已按委托人裁决解绑。见 [2027-01-01 S5 跑次](runs/2027-01-01-098-claude-code-s5/report.md) · [S5 收口记录](../../../../reviews/2027-01-01-req030-098-s5-closure-record.md) · 历史底账：[2026-12-13 Kimi 三轮](runs/2026-12-13-kimi-s3-uat.md)。

## 边界

- 本套件主张 **客户／终端用户场景** UAT，**≠** 可上线，**≠** 功能合同收口。  
- 禁止用 vitest／Code Review／`cc-lucy-skill-probe` alone 冒充 PASS。  
- 临时资源前缀 `uat-ctx-content-`；Role／Agent id 带 run-nonce；测后按「ACL／内容 → Agent → Role」清理。  
- 真读真用与 ACL 的 INDEX PASS 须可由判定 JSON 复算；默认上下文组须「可见来源治理口径（必做）」全过且纯宿主门禁满足后方可登记 PASS；宿主能力不足记 BLOCKED；无宿主过门禁时按 P2 四选一登记 `S5.defer` 或拆分，不以协议层证据单独收口 S5。
- 跑次不得写入密码、Token 明文、原始 nonce（只写 `sha256` 前 12 位）。
