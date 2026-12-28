# REQ-0214（2/4）全局壳层与共享原语统一 S5 功能合同收口记录

| 元数据 | 内容 |
|---|---|
| 需求／子项 | `REQ-0214`（伞形子项 `2/4`：全局壳层与共享原语统一） |
| 目标版本／阶段 | `v0.45.0`／**S5（功能合同已收口）**（注：伞形 `REQ-0214` 保持 **S1**，待 `3/4` 旅程与 `4/4` 其余 23 页视觉精修推进）（已作废，不得当作现值：伞形现为 S1，3/4 与 4/4 为 v0.3 S1，余量目标 `v0.45.x`） |
| 配对文档 | [Spec v0.3](../specs/lucy-20261207-global-shell-and-primitives-spec.md) · [Plan v0.3](../plans/lucy-20261207-global-shell-and-primitives-plan.md) · [S2 独立终审](2026-12-25-req0214-global-shell-s2-independent-review.md) |
| UAT 套件／跑次 | [`UAT-SUITE-GLOBAL-SHELL`](../qa/uat/suites/global-shell-and-primitives/suite.md) · [2026-12-25 前台 Chrome 跑次报告](../qa/uat/suites/global-shell-and-primitives/runs/2026-12-25-batch2-s3-browser/report.md) |
| 候选镜像／提交 | `project-lucy:batch2-s3-uat`（`gitSha=44eb84c3c1118ba7bb9d6d33a1dd659db80c8ff6`，`gitDirty=false`，`lucyVersion=0.44.2`，`bundledKtxVersion=0.16.0`） |
| 边界声明 | 本记录仅覆盖 `REQ-0214 (2/4)` 功能合同范围（SC-01–SC-08）；**≠ 伞形 `REQ-0214` 全量完成；≠ 可上线；≠ 发布取证** |

## 1. 交付物与关键收敛

1. **共享原语与壳层修复（SC-01 / SC-05 / SC-07）**：
   - `webui/src/components/PageHeader.tsx`：新增 `extractReactNodeText`，修复 ReactNode（带翻译防御 JSX）标题末项面包屑未抑制 Bug。
   - `webui/src/components/ui/{ModalDialog,SideDrawer,ConfirmDialog,useOverlayFocusReturn,index}.ts(x)`：补齐 `closeDisabled`、`aria-modal="true"` 与可传入 `returnFocusTo` 的焦点归还 Hook，解决异步加载禁用原触发按钮导致的 `<body>` 焦点逃逸问题。
   - `webui/src/components/ui/StatusPill.tsx`：`size="xs"` 由 `text-[10px]` 升级为 `text-xs`（`12px`）；`MetricCard` 纳入 `ui/index.ts`。
   - `webui/src/pages/Catalog.tsx`：完成 `StatusPill` 迁移，全库删除旧 `StatusBadge.tsx`。
2. **5 个基准页浮层与状态统一（SC-03 / SC-04 / SC-05）**：
   - `AgentList.tsx`（`NewAgentModal`）、`Tokens.tsx`（吊销 `ConfirmDialog`）、`RenewTokenDialog.tsx`、`CatalogBatchPanel.tsx`、`TableWhitelist.tsx`（`yaml-preview-drawer` `SideDrawer`）全部迁入 Radix 原语；`SkillList.tsx` 收敛 `StatusPill`、`ModalDialog` 预检浮层与 `AsyncRegion` 面板态。
3. **28 入口结构与存量基线门禁（SC-02 / SC-06 / SC-08）**：
   - `webui/tests/release-ux/{invariants.ts,structure.spec.ts}` 扩展 `1440×900` 与 `1280×800` 横向溢出和动作组单 primary 门禁；`lint:design-system` 建立非 Radix 浮层只减不增基线。

## 2. 验证与真实前台 Chrome UAT 结论

- **真实前台 Chrome UAT（`global-shell-browser-uat.mjs`，`headless: false`）**：
  - 28 个侧栏入口＋`/help` × 3 视口（`1920×1080` / `1440×900` / `1280×800`）：**87 / 87 PASS**（0 处横向溢出、0 处重复面包屑、0 处 action group 违规、0 处 `pageerror`）。
  - 5 个基准页 × 2 视口（`1440×900` & `1280×800`）分列计时：`primaryReadyMs` `266.4–3197.3 ms` 对 `apiDurationMs` `54.8–1825.0 ms`（全站 87 路：`135.5–8440.4 ms` 对 `35.1–6635.5 ms`）。
  - 10 组浮层可访问性与焦点闭环检查（`tokens-revoke`、`tokens-renew`、`skills-preflight`、`whitelist-drawer`、`agents-new`）：**10 / 10 PASS**（`role="dialog"`、`aria-modal="true"`、`focusEntered`、`escClosed`、`focusReturned` 全 `true`）。
- **已回收容器**：`docker compose -f deploy/compose/docker-compose.sqlite-demo.yml -p lucy-batch2-s3-uat down` 已执行，保留 named volume。
