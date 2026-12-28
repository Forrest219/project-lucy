# UAT-SUITE-JOURNEY-UX — REQ-0214 端到端旅程体验统一

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-JOURNEY-UX` |
| 总账／需求 | **REQ-0214**（伞形子项 3/4） |
| 修复合同 | [Spec](../../../../specs/lucy-20261207-journey-ux-unification-spec.md) v0.3／[Plan](../../../../plans/lucy-20261207-journey-ux-unification-plan.md) v0.3（SC-01–SC-08） |
| 目标 | 用 6 条旅程验收主任务能完成、失败有下一步、跨页状态一致 |
| 范围 | J1–J6；4 画像；7 分组／28 入口及表编辑器、登录页、帮助中心 |
| 最低夹具档 | `lean`（引用 [scale-baseline §0](../../scale-baseline.md#0-环境档位选型leanscale)） |
| 状态 | **NOT RUN**（S1 v0.3 合同已刷新；待再确权与 S3；目标 `v0.45.x`） |
| 边界 | 本套件只判断 3/4。1/4、2/4 与九页定点修复的 PASS 不代替本套件。≠ 可上线 |

## 必做用例

| ID | 对应 Spec | 必做 | 要点／入口 |
|---|---|---|---|
| `UAT-JX-R0` | 环境 | 是 | 隔离 `lean` demo healthy；管理员登录；真实前台 Chrome；`1440×900` 与 `1280×800` |
| `UAT-JX-01` | SC-01／SC-02 | 是 | J1–J6 各有脚本；每条至少覆盖空态、错误态、成功态 |
| `UAT-JX-02` | SC-03／SC-04 | 是 | 拒绝／失败文案为中文产品文案并给出下一步；跨页术语一致 |
| `UAT-JX-03` | SC-05 | 是 | 纯 MCP 路径与 WebUI 路径均不被旅程统一破坏 |
| `UAT-JX-04` | SC-06 | 是 | 4 画像逐行判定；判 `↓` 有补偿路径 |
| `UAT-JX-05` | SC-07／SC-08 | 是 | 每条旅程真实浏览器执行；`primaryReady` 与 API 分列；两视口无阻断性溢出或不可达入口 |

## 分列计时证据

跑次报告须分别列出浏览器耗时与同窗口 API 耗时。未实跑前 INDEX 保持 `NOT RUN`。
