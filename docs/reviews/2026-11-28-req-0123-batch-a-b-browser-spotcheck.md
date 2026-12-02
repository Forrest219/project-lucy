# REQ-0123 Batch A／B 浏览器抽检笔记

| 项 | 内容 |
|---|---|
| 日期 | 2026-11-28 |
| 环境 | 本机 demo `http://127.0.0.1:55176`（`demo:upgrade` 后，git dirty 含 Batch B） |
| 视口 | 浏览器自动化默认桌面 |
| 账户 | 本机 demo 管理员（凭据文件路径见 UAT 登录规则；本文不写密码） |
| 判定 | **PASS WITH GAP**（抽检；≠ 功能合同收口；≠ 全量 UAT PASS） |
| 落盘 | 正式副本在 `docs/reviews/`（`inbox/` 仅 tmp） |

## 计时（前端即时，与 API 分列）

| 步骤 | 前端即时（`performance.now` 采样差／页内） | API | 结果 |
|---|---|---|---|
| 登录 → `/overview` | 约 3s 内达主导航（含提交中态） | 未单独抓 HAR | PASS |
| `/eval/cases` 首屏 | 导航后约 2–3s 出现列表与操作按钮 | 未分列 | PASS |
| 删除 → `ConfirmDialog` 打开 | 点击后即时出现标题「确认删除 Case」与动词按钮 | 无 API | PASS |
| 取消关闭弹窗 | 即时回到列表，无原生 `confirm` | 无 API | PASS |
| `/overview` MCP 按钮宽 | `pl-mcp-actions .pl-btn--xs` min-width=120px（仍对齐） | 无 | PASS |

## 检查项

| ID | 项 | 结果 |
|---|---|---|
| E1 | 登录后主路径可用 | PASS |
| E2 | `/eval/cases` 存在 `table.pl-data-grid`（CDP：grids=1, frames=1） | PASS |
| E3 | 删除走 Radix `ConfirmDialog`（影响面 +「确认删除 …」），取消不删 | PASS |
| E4 | 删除按钮使用 `.pl-btn--danger-ghost`（CDP：7） | PASS |
| E5 | MCP 区 xs 仍保留 120px min-width（剥全局后局部保留） | PASS |
| E6 | 静态门禁 `lint:design-system`：R1=R2=R3=0；负向 R1 增量可拦截 | PASS |
| GAP | `/eval/field-questions` 当时无表行（空态），未复验该页 grid DOM | GAP |
| GAP | danger hover 色差未用真实 `:hover` 探针量化（仅类名存在） | GAP |

## 静态证据（同日）

```
Design system lint passed (DS-R1=0 DS-R2=0 DS-R3=0 DS-R4=3 DS-R5=25).
```

R4／R5 属 Batch C／D，本轮不宣称清零。
