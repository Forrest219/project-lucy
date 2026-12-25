# UAT-SUITE-UX-FOUNDATION 跑次报告（2026-12-25 lean / 真实前台 Chrome）

- **套件**：`UAT-SUITE-UX-FOUNDATION`（`REQ-0214` 子项 1/4：设计基座与 Token 精修）
- **环境档位**：隔离 Docker `lean`（`deploy/compose/docker-compose.sqlite-demo.yml`，项目名 `lucy-req0214-uat`，镜像 `project-lucy:req0214-uat`）
- **浏览器**：真实前台 Google Chrome `159.0.8154.113`（`headless: false`，双视口 `1440×900` / `1280×800`）
- **结构化证据**：[`ux-foundation-uat.json`](ux-foundation-uat.json)
- **结论**：**PASS（10/10 页面×视口通过；6/6 可触发浮层焦点合同通过；2 处 `/skills` 可选预检浮层 skipped）**

## 1. 首轮发现与修复闭环

首轮实测（修复前镜像）检出 3 项真实产品缺陷，均已由产品代码根治、补齐回归单测并重建镜像复测通过：

1. `/admin/tokens` 表格 Agent 名称链接点击高度仅 `16px` → 为链接补齐共享类 `pl-inline-link`（`min-h-6`，≥24px）。
2. `/admin/agents` 「查看修复说明」按钮 `.pl-policy-degrade-metric-toggle` 为 `72×16px` → 在 `primitives.css` 中对 `.pl-policy-degrade-metric-toggle` 与 `.pl-policy-degrade-notice-actions a` 补充 `inline-flex min-h-6 items-center`。
3. `/connections/enabled-tables` YAML 预览 `SideDrawer` 在 `1440×900` 下异步加载期间触发按钮 `disabled` 导致焦点退回 `<body>`，关闭后未能归还 → 在 `useOverlayFocusReturn.ts` 新增可选 `returnFocusTo` 参数并在 `SideDrawer`/`ModalDialog`/`ConfirmDialog` 透传；`TableWhitelist.tsx` 显式保存并传入预览按钮 ref；三个共享浮层原语同步补齐 `aria-modal="true"`。

## 2. 复测结果与分列计时（浏览器耗时 vs 同窗口 API 耗时）

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 91–1220 ms | 3.5–380.4 ms |

| 页面 | 路由 | 视口 | 判定 | `primaryReadyMs` | `apiDurationMs` | 字号违规 | 对比度违规 | 点击区违规 | Focus 违规 | 浮层焦点合同 | `aria-modal` |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---|---|
| Token 凭据 | `/admin/tokens` | `1440×900` | PASS | 1220 ms | 380.4 ms | 0 | 0 | 0 | 0 | pass | `true` |
| 语义资产 | `/catalog` | `1440×900` | PASS | 115 ms | 13.4 ms | 0 | 0 | 0 | 0 | n/a | n/a |
| 业务 Skill | `/skills` | `1440×900` | PASS | 99 ms | 11.4 ms | 0 | 0 | 0 | 0 | skipped（可选预检浮层） | n/a |
| 启用表范围 | `/connections/enabled-tables` | `1440×900` | PASS | 143 ms | 8.8 ms | 0 | 0 | 0 | 0 | pass | `true` |
| Agent 列表 | `/admin/agents` | `1440×900` | PASS | 111 ms | 22 ms | 0 | 0 | 0 | 0 | pass | `true` |
| Token 凭据 | `/admin/tokens` | `1280×800` | PASS | 288 ms | 110 ms | 0 | 0 | 0 | 0 | pass | `true` |
| 语义资产 | `/catalog` | `1280×800` | PASS | 91 ms | 5.8 ms | 0 | 0 | 0 | 0 | n/a | n/a |
| 业务 Skill | `/skills` | `1280×800` | PASS | 97 ms | 3.5 ms | 0 | 0 | 0 | 0 | skipped（可选预检浮层） | n/a |
| 启用表范围 | `/connections/enabled-tables` | `1280×800` | PASS | 111 ms | 8.4 ms | 0 | 0 | 0 | 0 | pass | `true` |
| Agent 列表 | `/admin/agents` | `1280×800` | PASS | 103 ms | 15 ms | 0 | 0 | 0 | 0 | pass | `true` |

- 截图目录：[`screenshots/`](screenshots/)（含 5 个基准页×2 视口与已触发浮层截图）。
- 脱敏核验：未包含任何密码、Token、Cookie 或临时凭据文件路径内容。
- 环境回收：`docker compose -f deploy/compose/docker-compose.sqlite-demo.yml -p lucy-req0214-uat down` 已执行（保留 named volume），临时凭据文件已删除。
