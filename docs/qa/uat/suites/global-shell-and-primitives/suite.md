# UAT-SUITE-GLOBAL-SHELL — REQ-0214 全局壳层与共享原语统一

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-GLOBAL-SHELL` |
| 总账／需求 | **REQ-0214**（伞形子项 2/4：Lucy 0.45 全局壳层与共享原语统一） |
| 修复合同 | [Spec](../../../../specs/lucy-20261207-global-shell-and-primitives-spec.md) v0.3／[Plan](../../../../plans/lucy-20261207-global-shell-and-primitives-plan.md) v0.3（SC-01–SC-08） |
| 目标 | 验证 7 分组／28 侧栏入口及 `/help` 在桌面三视口（`1920×1080`、`1440×900`、`1280×800`）的统一 `PageHeader`、唯一 H1、同名面包屑抑制、动作预算与零横向溢出，以及 5 个基准页共享原语收敛（`ModalDialog`、`SideDrawer`、`ConfirmDialog`、`StatusPill`、`MetricCard`、`AsyncRegion`）和真实前台 Chrome 浮层焦点闭环 |
| 范围 | 28 个侧栏入口＋`/help`（87 路由×视口组合）；5 个基准页：`/admin/tokens`、`/catalog`、`/skills`、`/connections/enabled-tables`、`/admin/agents`；10 组真实 Chrome 浮层焦点／Esc／`aria-modal` 检查；前端静态门禁＋组件单测 |
| 自动化 | `scripts/uat/global-shell-browser-uat.mjs`（真实前台 Chrome 审计＋截图＋JSON 证据）；`webui/tests/release-ux/structure.spec.ts`；`webui/src/__tests__/{navigation.test.ts,ui-primitives.test.tsx}`；`webui/scripts/lint-design-system.mjs` |
| 最低夹具档 | `lean`（引用 [scale-baseline §0](../../scale-baseline.md#0-环境档位选型leanscale)），隔离 Docker `docker-compose.sqlite-demo.yml`；不要求万表造数 |
| 状态 | **PASS**（2026-12-25 隔离 Docker `lean` 干净候选镜像 `project-lucy:batch2-s3-uat` `44eb84c3`／`gitDirty=false`，真实前台 Chrome `headless: false` 87/87 路由×视口 PASS、10/10 浮层焦点闭环 PASS、0 处横向溢出／`StatusBadge`／`<12px` 违规／pageerror；[跑次报告](runs/2026-12-25-batch2-s3-browser/report.md)） |
| 边界 | 本套件是 `REQ-0214` 子项 2/4 功能合同验收，≠ 伞形 `REQ-0214` 全量完成（其余 23 页视觉精修与旅程统一由 3/4、4/4 子项承接），≠ 可上线，≠ 发布取证 |

## 必做用例

| ID | 对应 Spec | 必做 | 要点／入口 |
|---|---|---|---|
| `UAT-GS-R0` | 环境 | 是 | 隔离 `lean` demo healthy（`gitDirty=false`）；管理员登录；真实前台 Chrome 可达；三视口 `1920×1080`、`1440×900`、`1280×800` |
| `UAT-GS-01` | SC-01 | 是 | 28 侧栏主入口＋`/help` 均使用唯一 `PageHeader` 与唯一 H1，与 `navigation.ts` 同名，且 ReactNode 标题（如 `/admin/ops-steps`、`/admin/tokens`）正确抑制同名末项面包屑 |
| `UAT-GS-02` | SC-02 | 是 | 28 入口页头可见动作 ≤ 3，同一 action group 至多一个 primary |
| `UAT-GS-03` | SC-03/04 | 是 | 5 个基准页列表／数据视图统一使用 `pl-data-grid`、`MetricCard`、`AsyncRegion`、`useUrlMirroredField` 与 `ui/EmptyState`，含可执行下一步 |
| `UAT-GS-04` | SC-05 | 是 | 5 个基准页浮层收敛至 `ModalDialog`／`SideDrawer`／`ConfirmDialog`（含 `tokens-revoke`、`tokens-renew`、`skills-preflight`、`whitelist-drawer`、`agents-new`），实测 `role="dialog"`、`aria-modal="true"`、焦点进入、`Esc` 关闭与关闭后焦点归还；`closeDisabled` 由单测守护 |
| `UAT-GS-05` | SC-06/07 | 是 | `ui/StatusPill` `size="xs"` 实测字号 ≥ 12px，`StatusBadge.tsx` 移除且全库残留 0；5 个基准页零 `StatusBadge` 残余，全站非 Radix 浮层纳入 `lint:design-system` 基线 |
| `UAT-GS-06` | SC-08 | 是 | 28 入口＋`/help` 在三视口（含 `1440×900`、`1280×800`）零文档级横向溢出（`overflowPx === 0`）；`navigation.test.ts` 锁定 7 分组／28 入口零漂移；页面 `primaryReadyMs` 与 API `apiDurationMs` 分列计时留证 |

## 分列计时证据（SC-08 强制）

跑次报告须分别列出 `浏览器耗时`（`primaryReadyMs`）与同窗口 `API 耗时`（`apiDurationMs`），涵盖 5 个基准页在 `1440×900` 与 `1280×800` 下的实测值及全站 87 路检查汇总区间，不得用单测或 CR 替代。
