# UAT-SUITE-GLOBAL-SHELL 跑次报告（2026-12-25 lean / 真实前台 Chrome）

- **套件**：`UAT-SUITE-GLOBAL-SHELL`（`REQ-0214` 子项 2/4：Lucy 0.45 全局壳层与共享原语统一）
- **环境档位**：隔离 Docker `lean`（`deploy/compose/docker-compose.sqlite-demo.yml`，项目名 `lucy-batch2-s3-uat`，镜像 `project-lucy:batch2-s3-uat`，`lucyVersion=0.44.2`，`gitSha=44eb84c3c1118ba7bb9d6d33a1dd659db80c8ff6`，`gitDirty=false`，`bundledKtxVersion=0.16.0`）
- **浏览器**：真实前台 Google Chrome（`headless: false`，三视口 `1920×1080` / `1440×900` / `1280×800`）
- **执行脚本**：[`scripts/uat/global-shell-browser-uat.mjs`](../../../../../../scripts/uat/global-shell-browser-uat.mjs)
- **结构化证据**：[`global-shell-uat.json`](global-shell-uat.json)
- **收口关联**：[2026-12-25-req0214-global-shell-s5-closure-record.md](../../../../../../reviews/2026-12-25-req0214-global-shell-s5-closure-record.md)
- **结论**：**PASS（87/87 路由×视口检查 PASS；10/10 浮层焦点闭环 PASS，0 跳过；0 处横向溢出／`StatusBadge`／`<12px` 违规／控制台 `pageerror`）**

## 1. 全站 28 入口＋`/help` 三视口总览

| 维度 | 实测结果 | 口径说明 |
|---|---|---|
| 路由×视口组合 | **87 / 87 PASS**（0 FAIL） | 28 个侧栏入口＋`/help` × `1920×1080`、`1440×900`、`1280×800` |
| `PageHeader` / 唯一 H1 / 同名面包屑抑制 | **87 / 87 PASS** | 含 ReactNode 标题页 `/admin/ops-steps`、`/admin/tokens`，`breadcrumbDup: false` |
| 文档级横向溢出 | **0 处**（全部 `overflowPx: 0`） | 全三视口 |
| 动作组 primary 违规 | **0 处** | 同 action group 至多一个 primary |
| `StatusBadge` 残余违规（`/catalog` 基准页） | **0 处** | 旧 `StatusBadge.tsx` 已从源码删除 |
| `StatusPill size="xs"` 最小字号 | **`12px`**（0 处 `<12px`） | `/admin/tokens` 与 `/skills` 实测 `xsPillMinFontPx: 12` |
| 运行时 `pageerror` | **0** | `pageErrors: []` |

## 2. 分列计时（浏览器耗时 vs 同窗口 API 耗时）

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 266.4–3197.3 ms | 54.8–1825.0 ms |

- 5 个基准页（`1440×900` & `1280×800`）：浏览器 `primaryReadyMs` `266.4–3197.3 ms` 对 API `54.8–1825.0 ms`
- 全站 87 路汇总区间（29 入口 × 3 视口）：浏览器 `primaryReadyMs` `135.5–8440.4 ms` 对 API `35.1–6635.5 ms`

### 基准页逐项实测（SC-08）

| 基准页 | 路由 | 视口 | 判定 | `primaryReadyMs`（浏览器耗时） | `apiDurationMs`（API 耗时） | `overflowPx` | `statusBadges` | `xsPillMinFontPx` | 截图 |
|---|---|---|---|---:|---:|---:|---:|---:|---|
| 启用表范围 | `/connections/enabled-tables` | `1440×900` | PASS | 551.9 ms | 118.8 ms | 0 | 14 | n/a | [`enabled-tables-1440x900.png`](screenshots/enabled-tables-1440x900.png) |
| 语义资产 | `/catalog` | `1440×900` | PASS | 266.4 ms | 54.8 ms | 0 | 0 | n/a | [`catalog-1440x900.png`](screenshots/catalog-1440x900.png) |
| 业务 Skill | `/skills` | `1440×900` | PASS | 1190.2 ms | 209.8 ms | 0 | 0 | 12 | [`skills-1440x900.png`](screenshots/skills-1440x900.png) |
| Agent 列表 | `/admin/agents` | `1440×900` | PASS | 1004.0 ms | 631.7 ms | 0 | 0 | n/a | [`agents-1440x900.png`](screenshots/agents-1440x900.png) |
| Token 凭据 | `/admin/tokens` | `1440×900` | PASS | 1055.9 ms | 502.0 ms | 0 | 0 | 12 | [`tokens-1440x900.png`](screenshots/tokens-1440x900.png) |
| 启用表范围 | `/connections/enabled-tables` | `1280×800` | PASS | 3197.3 ms | 1825.0 ms | 0 | 14 | n/a | [`enabled-tables-1280x800.png`](screenshots/enabled-tables-1280x800.png) |
| 语义资产 | `/catalog` | `1280×800` | PASS | 511.4 ms | 276.6 ms | 0 | 0 | n/a | [`catalog-1280x800.png`](screenshots/catalog-1280x800.png) |
| 业务 Skill | `/skills` | `1280×800` | PASS | 1650.2 ms | 666.5 ms | 0 | 0 | 12 | [`skills-1280x800.png`](screenshots/skills-1280x800.png) |
| Agent 列表 | `/admin/agents` | `1280×800` | PASS | 1154.2 ms | 1071.0 ms | 0 | 0 | n/a | [`agents-1280x800.png`](screenshots/agents-1280x800.png) |
| Token 凭据 | `/admin/tokens` | `1280×800` | PASS | 1017.9 ms | 499.3 ms | 0 | 0 | 12 | [`tokens-1280x800.png`](screenshots/tokens-1280x800.png) |

> 注：`/connections/enabled-tables` 表格状态列使用的是共享 `ui/StatusPill` 原语；脚本仅在 `/catalog` 上单独断言旧 `StatusBadge` 清理后为 0（`/catalog` `statusBadges: 0`）。

## 3. 浮层可访问性与焦点归还实测（SC-05，10 / 10 PASS）

| 页面 | 浮层场景 | 视口 | Selector | `role` | `aria-modal` | `focusEntered` | `escClosed` | `focusReturned` | 截图 |
|---|---|---|---|---|---|---|---|---|---|
| `/admin/tokens` | 吊销确认（`ConfirmDialog`） | `1440×900` / `1280×800` | `[data-testid="revoke-token-dialog"]` | `dialog` | `true` | `true` | `true` | `true` | [`1440`](screenshots/tokens-revoke-1440x900.png) · [`1280`](screenshots/tokens-revoke-1280x800.png) |
| `/admin/tokens` | 续期弹窗（`ModalDialog`） | `1440×900` / `1280×800` | `[data-testid="renew-token-dialog"]` | `dialog` | `true` | `true` | `true` | `true` | [`1440`](screenshots/tokens-renew-1440x900.png) · [`1280`](screenshots/tokens-renew-1280x800.png) |
| `/skills` | 预检弹窗（`ModalDialog`） | `1440×900` / `1280×800` | `[data-testid="skill-preflight"]` | `dialog` | `true` | `true` | `true` | `true` | [`1440`](screenshots/skills-preflight-1440x900.png) · [`1280`](screenshots/skills-preflight-1280x800.png) |
| `/connections/enabled-tables` | YAML 预览（`SideDrawer`） | `1440×900` / `1280×800` | `[data-testid="yaml-preview-drawer"]` | `dialog` | `true` | `true` | `true` | `true` | [`1440`](screenshots/whitelist-drawer-1440x900.png) · [`1280`](screenshots/whitelist-drawer-1280x800.png) |
| `/admin/agents` | 新建 Agent（`ModalDialog`） | `1440×900` / `1280×800` | `[data-testid="new-agent-modal"]` | `dialog` | `true` | `true` | `true` | `true` | [`1440`](screenshots/agents-new-1440x900.png) · [`1280`](screenshots/agents-new-1280x800.png) |

## 4. 环境回收与脱敏

- 脱敏检查：本报告与 `global-shell-uat.json` 均不包含密码、Token、Cookie 或临时凭据文件路径。
- 容器回收：`docker compose -f deploy/compose/docker-compose.sqlite-demo.yml -p lucy-batch2-s3-uat down` 已执行（保留 named volume，零残留容器）。
