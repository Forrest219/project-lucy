# Lucy 0.45 设计基座与 Token 精修 Plan

| 字段 | 内容 |
|---|---|
| 文档类型 | 实施 Plan |
| 版本 / 日期 | v0.2 / 2026-12-25 |
| 状态 | S5｜配对 Spec v0.2 功能合同已收口（2026-12-25 隔离 Docker `lean` 真实前台 Chrome 10/10 PASS，见[收口记录](../reviews/2026-12-25-req0214-ux-foundation-s5-closure-record.md)）；≠ 可上线 |
| 授权边界 | 2026-12-25 委托人已授予 v0.45.0 梯队 A S3 开发授权，已完成实现、CR 与真浏览器 UAT 收口 |
| 验收 | 已按 SC-01–SC-08 与 `UAT-SUITE-UX-FOUNDATION` 实跑通过（[跑次报告](../qa/uat/suites/ux-foundation-and-tokens/runs/2026-12-25-req0214-lean-browser/report.md)） |

## 目标

把现有设计系统收敛成一套可执行的设计基座规则：token、对比度、字号、间距、点击区、焦点与状态色。1/4 已按授权完成共享层与 5 个基准页落地；其余入口迁移交给 3/4、4/4，余量目标为 `v0.45.x`。

## 开工前置

1. `REQ-0214` 已入常青池，目标版本为 `v0.45.0`。
2. 配对 Spec 完成终稿确权（S2），OQ-01～OQ-03 已于 2026-12-25 闭合。
3. 最低充分夹具档 `lean`（引用 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)），复用已有 Docker named volume。
4. 委托人另发 `v0.45.0` 开发授权（S3），且授权范围覆盖设计系统章节与运行代码。

## 实施步骤

1. 基线复核：用现有浏览器审计脚本复核对比度、字号、点击区、焦点与裸 hex。
2. 规范补强：在 01／03／10 章节补条款、对照表与例外登记规则，更新版本与日期。
3. token 调整：只在 `:root` 层调整，不逐页硬编码；先改共享 token，再跑基准页。
4. 共享类调整：覆盖行内操作点击区、焦点可见、状态文字 strong token。
5. 迁移清单：按页面列出需要替换的裸值、状态色、点击区与字号问题，交给逐页 Plan。
6. 门禁接入：确认 `lint:design-system` 存量只减不增，新增违规阻塞。
7. 证据归档：每个基准页记录浏览器复核、视口、计时与对比度结果。

## 验收

- `node scripts/lint-spec-docs.mjs --file docs/specs/lucy-20261207-ux-foundation-and-tokens-spec.md`
- `npm run lint:design-system`
- `npm run lint:terminology`
- `npm run lint:ia-boundary`
- `npm run lint:url-driven-input`
- 五个基准页真实浏览器复核：Token、语义资产、业务 Skill、启用表范围、Agent 列表
- 对比度、字号、点击区、焦点结果逐项留证

## 完成定义

- 设计系统章节已补强，版本与日期已更新。
- token 与共享类调整完成，基准页无新增视觉回归。
- 存量裸 hex／rgb、对比度、字号、点击区问题清单已建立并挂到逐页 Plan。
- 所有验收项有可复核证据；未完成项明确标记，不以“门禁全绿”代替。

## 风险

| 风险 | 止损 |
|---|---|
| token 调整影响全站 | 先在基准页验证，再分批迁移；保留回滚点 |
| 对比度标准未裁定 | OQ-01～OQ-03 未确认前不写死到运行代码 |
| 逐页整改失控 | 以 28 项清单为分母，存量只减不增 |
| 视觉变化被误判为功能变更 | 保持业务逻辑、文案与指标口径不变 |

## 浏览器验证

不适用：本 Plan 对应 Spec 走交互合同豁免；1/4 收口所用真实前台浏览器证据见[跑次报告](../qa/uat/suites/ux-foundation-and-tokens/runs/2026-12-25-req0214-lean-browser/report.md)，不把本豁免段改写成验收主张。
