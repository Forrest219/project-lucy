# UAT-SUITE-ROW-POLICY-UX-BROWSER-SMOKE — 行权限 UX 浏览器冒烟（另案）

| 元数据 | 内容 |
|---|---|
| Suite ID / 版本 | `UAT-SUITE-ROW-POLICY-UX-BROWSER-SMOKE` / **v0.1** |
| 日期 | 2026-11-30 |
| 总账 | **REQ-0129**＋**REQ-0130**（浏览器维另案；**不**重开原 S5 功能合同） |
| 合同回链 | [Phase 0 Spec](../../../../specs/lucy-20261128-row-policy-config-ux-phase0-spec.md) · [向导 Spec](../../../../specs/lucy-20261128-row-policy-setup-wizard-spec.md) · [浏览器维缺口台账](../../../../reviews/2026-11-30-s5-browser-dimension-gap.md) |
| 目标 | 在本机 demo **lean** 真实前台浏览器验证：Phase 0 呈现文案可见；向导 CTA→步骤可见（dryRun／确认面可读）。补「用户场景」维，**不是**压力维 |
| 运行环境 | 本机 Docker demo **lean**＋真实前台 Chrome **1920×1080**；管理员登录；即时计时与 API 耗时**分列** |
| 压力档 | **lean 冒烟**；**≠** `scale`／专项压力／`target-3m`。大目录流畅度归 `UAT-PDS-08`／REQ-0131 |
| cases | [cases.md](cases.md) |
| fixtures | [fixtures.md](fixtures.md) |
| runs | [runs/](runs/) |
| 判定 | [INDEX](../../INDEX.md)。最近跑次 **PASS**（[2026-12-07-cursor-rp-bs-lean](runs/2026-12-07-cursor-rp-bs-lean.md)；前次 [2026-11-30-cursor-rp-bs](runs/2026-11-30-cursor-rp-bs.md)）。≠ 原 Spec 功能合同收口重开；≠ 可上线 |
| mip | **exempt**（治理配置 UX 冒烟；问询热路径时延归 `UAT-MIP-*`） |

## 必做／可选

| 必做 | 可选 |
|---|---|
| `UAT-RP-BS-R0`、`01`（0129 呈现）、`02`（0130 向导入口／步骤可见） | `UAT-RP-BS-03`（向导 dryRun 零写盘后确认页可读；需可写 demo 夹具） |

## 全真性

- 真实前台浏览器；禁止后台标签、HTTP-only、vitest／CR 冒充本套件 PASS。
- 跑次须记录：档位 `lean`、gitSha、导航→关键文案可见的即时计时、同窗相关 API 耗时（若有）。
- 本套件 PASS **不得**主张原 REQ-0129／0130 因本套件才 S5；原出口仍为组件／接口测史实。

## 边界

- 不验 P1-29 取值硬存在性；不验多表；不增侧栏导航。
- 不占用高压／隔离 scale 栈；缺 lean demo＝`BLOCKED`。
