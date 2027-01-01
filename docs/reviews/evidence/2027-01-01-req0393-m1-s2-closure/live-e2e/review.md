# REQ-0393 (A1 M1) 开发后实时前台 Chrome 端到端验证记录

2027-01-01 · 分支 `feat/req0393-html-snapshot-hosting-mvp` · 桌面 Chrome 159.0.8154.113 · 1440×900 · 真实编译产物 `webui/dist` + Fastify（`registerWebSecurity` + `registerAppHostingRoutes` + SQLite WAL）· 原始记录见 [live-e2e.json](live-e2e.json)。

## 实测项与结果

| 阶段 | 实测结果 | 耗时 / 观测 |
|---|---|---|
| 作者首次激活与独立登录（`/apps`） | **PASS**（一次性 15 分钟激活凭据消费 + 独立 `lucy_viewer_session` Cookie） | `385 ms` |
| 关联号查验与「允许本次取数」弹层 | **PASS**（主区查验 → 弹层核对范围 → 批准后提示回原对话说“继续”） | 零页面错误 |
| 服务端三回执捕获、双预演与待确认提交 | **PASS**（内部授权演示发布集 60 天完整日历 + 四槽安全渲染） | 15 项定点值一致 |
| 本人书签首次打开（`/apps/:slug`）与「确认托管」 | **PASS**（待确认 → 本人确认生效；`sandbox=""`、`pointer-events: none`、`tabIndex: -1`、`aria-hidden="true"`） | 冷首访 `65 ms` |
| 外层「复制核准汇总」与 `sr-only` 结构化摘要 | **PASS**（走共享 `src/lib/clipboard.ts`，提示「已复制核准汇总」；`sr-only` 含精确值 `10,478.20`、`1,503.51`） | 零页面错误 |
| 同版复访（重新加载） | **PASS** | 复访 `36 ms` |
| 点击正文切页 + 来源撤权 + 切回重验 | **PASS**（切回立刻卸载 iframe 并统一显示「当前不可查看」，iframe 数量为 0） | 零旧数字闪现 |
| 另一作者乙跨账号隔离 | **PASS**（独立浏览器上下文登录乙，访问甲链接统一显示「当前不可查看」，iframe 数量为 0） | 零存在性泄露 |

## 验收边界声明

本记录为 S3 开发后的真实编译产物前台 Chrome 工程验证与回归测试（含 6/6 Vitest 套件 49/49 通过、WebUI 6 项 pretest 门禁全绿、`tsc --noEmit` 零错误、`server-sync-io-gate` 通过）。完整 Docker `2C/4Gi` + 真实 Kimi CLI 连续三次干净会话产品 UAT 仍按套件流程保留待执行状态（不以工程自测代替正式 UAT PASS）。
