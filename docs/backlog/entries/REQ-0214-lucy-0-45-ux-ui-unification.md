# REQ-0214：Lucy 0.45 UX/UI 全量统一与体验升档

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0214` |
| 类型 | `需求`（伞形） |
| 优先级 | `P1`（余量 `v0.46.5`；1/4、2/4 已在 `v0.45.0` 收口） |
| 阶段 | **S1**（伞形。设计基座 1/4、壳层与共享原语 2/4 已 S5，旅程 3/4、逐页精修 4/4 为 v0.4 S3，见[勾连表](../../governance/e2e-ledger.md)） |
| 目标版本 | `v0.46.5`（余量。`v0.45.0` 不再把 3/4、4/4 全量完成列为该列车阻断） |
| 授权边界 | **S2 终稿确权 ≠ S3 开发授权 ≠ UAT PASS ≠ 可上线**。伞形下各子项按各自合同授权。2026-12-27 委托人批准[九页交互异常的定点修复和复测](../../reviews/2026-12-27-v045-ui-interaction-audit.md)，仅限该清单。同日委托人批准更新本套件并把余量推迟至 `0.45.x`（[刷新记录](../../reviews/2026-12-27-req0214-spec-suite-refresh.md)）。两次批准都不扩大到整体改版施工、导航 IA 或其他子项 |
| 定点修复复测 | 2026-12-27 [九页复测](../../qa/uat/suites/req0214-ui-interactions/runs/2026-12-27-nine-pages/report.md)覆盖 12 条原反馈及复测发现的 Wiki 新建遮罩阻断；合入后另有 [UI02／UI04 主干联调补测](../../qa/uat/suites/req0214-ui-interactions/runs/2026-12-27-main-integration/report.md)。局部通过，不推进 3/4、4/4。 |
| 关联 Roadmap | [Lucy 0.45 UX/UI 统一与体验升档方向](../../roadmap/lucy-20261207-lucy-0-45-ux-ui-unification.md) |
| 配对 Spec／Plan | [设计基座 1/4 v0.2 S5](../../specs/lucy-20261207-ux-foundation-and-tokens-spec.md) · [壳层与原语 2/4 v0.3 S5](../../specs/lucy-20261207-global-shell-and-primitives-spec.md) · [旅程体验 3/4 v0.4 S3](../../specs/lucy-20261207-journey-ux-unification-spec.md) · [视觉精修 4/4 v0.4 S3](../../specs/lucy-20261207-webui-visual-refinement-spec.md) |

## 来源与背景

- 提出日期／来源：2026-12-07，委托人。
- 现象或痛点：Lucy WebUI 现行 `webui/src/app/navigation.ts` 已有 7 个一级分组、28 个导航入口（含 `/admin/ops-steps`）和一套设计系统，但页面级视觉、组件使用、空／加载／错误态、可访问性和端到端旅程仍存在不一致；Readdy 原型只覆盖少量页面，不能作为完整产品基线。
- 委托人已拍板：**全量**覆盖 28 个入口（原 2026-12-07 统计为 27 入口，2026-12-25 对照 `navigation.ts` 校准为 28 入口）；**保持现有视觉做精修**，不采用 Readdy 视觉语言；**冻结现有导航 IA**。1/4、2/4 已按各自授权在 `v0.45.0` 收口。2026-12-27 委托人批准刷新 3/4、4/4 合同，并把余量推迟至 `v0.45.x`；3/4、4/4 当时为 S1，待再确权，仍待 S3 开发授权。

## 2027-01-02 本轮决定

委托人批准 Agent 样板方向与文档修订，由 Claude Code 协作。3/4、4/4 由原 v0.45.x 改列 v0.46.5 候选，版本范围单未开线。按[前台实测及三态对比](../../reviews/2027-01-02-req0214-ux0465/README.md)修订[设计系统](../../../webui/docs/design-system/README.md)及两套 Spec、Plan、UAT。保留 1/4、2/4 的 S5 历史。此次仅限设计文档，无 S3、IA、后端或发版授权。

## 期望方向（非实现承诺）

- 以现有设计系统与 token 为唯一视觉基线，补齐颜色、对比度、字号、间距、点击区、焦点与状态色规则。
- 收敛全局壳层与共享原语，使 28 个入口使用同一套页头、导航、按钮、表格、指标卡、浮层、Toast、筛选输入和状态表达。
- 以 4 画像、6 条端到端旅程验收主路径体验，不以单页视觉截图代替旅程。
- 沿用 `REQ-030-045` 的 UXR-01～15 作为存量缺陷清单，沿用 `REQ-0123` 的设计系统强制落地作为基座，不另立第二套编号。
- 每个落地页或批次由独立 Spec/Plan 承载交互合同、浏览器验证与 UAT。

## 非目标与边界

- 不新增／删除／改名／重排一级分组、二级菜单项或页内分页 Tab。
- 不新增产品能力、API、KTX 变更、数据库 schema 变更或指标口径变更。
- 不做管理台移动窄屏重排；管理台继续遵守桌面最小可读宽度。`/help` 文档站按 `webui/docs/design-system/21-patterns-docs-site.md` 的 docs-site 断点治理，不属于本条 28 入口版本分母。
- 不把 Readdy 原型的 14 项侧栏、蓝灰 token 或占位页导入 Lucy。
- 本伞形需求不授予运行代码修改权。各子项按自身确权与授权范围施工。
- `v0.46.5` 范围单未开线前，3/4、4/4 不进入运行代码施工。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 0.45.0 发版范围：[docs/releases/v0.45.0-scope.md](../../releases/v0.45.0-scope.md)
- 套件刷新记录：[docs/reviews/2026-12-27-req0214-spec-suite-refresh.md](../../reviews/2026-12-27-req0214-spec-suite-refresh.md)
- AI 飞轮 Roadmap：[docs/roadmap/lucy-20261206-ai-accuracy-flywheel-roadmap.md](../../roadmap/lucy-20261206-ai-accuracy-flywheel-roadmap.md)
- 设计系统（全局设计基线）：[webui/docs/design-system/README.md](../../../webui/docs/design-system/README.md)（含 `/help` 文档站的 `21-patterns-docs-site.md`）；本条 28 入口是 v0.45 版本范围，不替代全局设计规范。
- 存量 UXR Spec：[docs/specs/lucy-20261114-webui-uiux-remediation-spec.md](../../specs/lucy-20261114-webui-uiux-remediation-spec.md)

## 2027-01-03 版本安排

[0.46.5 范围单](../../releases/v0.46.5-scope.md)已开，委托人确认前置通过后分批实施，独立核验两套合同。
