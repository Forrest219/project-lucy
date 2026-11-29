# REQ-0123 Batch D 浏览器抽检笔记

| 项 | 内容 |
|---|---|
| 日期 | 2026-11-28（续跑 2026-11-29） |
| 环境 | 本机 demo `http://127.0.0.1:55176`（`demo:upgrade`，镜像含 Batch D `00b2b04e`） |
| MCP | `http://127.0.0.1:57881` |
| 账户 | 本机 demo 管理员（不写密码） |
| 判定 | **PASS WITH GAP**（抽检；≠ 功能合同收口；≠ 全量 UAT PASS；OQ-3 未裁） |

## 计时（前端即时，与 API 分列）

| 步骤 | 前端 | API | 结果 |
|---|---|---|---|
| 登录 → Tokens／Catalog 可达 | 数秒内 | 未分列 HAR | PASS |
| 命令面板打开／搜「手册」「新建」 | 即时（选项毫秒级出现） | 无 | PASS |
| 点「新建 Token」→ `/admin/tokens/new` | ~4ms 级导航 | 无 | PASS |
| Catalog `/` 聚焦搜索框 | ~10ms | 无 | PASS |
| SideDrawer「新建连接」z-index | 即时；`z=50`＝`--z-drawer` | 无 | PASS |
| ConfirmDialog「确认删除 Case」 | 即时；`z=60`＝`--z-modal`；取消关闭 | 无 | PASS |
| `Meta+k` 打开命令面板 | 即时 | 无 | PASS |

## 检查项

| ID | 项 | 结果 |
|---|---|---|
| D1 | CSS 分层仍加载；`:root` 有 `--z-drawer=50`／`--z-modal=60` 等 z token | PASS |
| D2 | CommandPalette：按钮打开；搜「手册」→「系统手册」；搜「新建」→ Token／Agent／角色 | PASS |
| D3 | Palette 快捷创建：「新建 Token」落地 `/admin/tokens/new` | PASS |
| D4 | `Meta+k` 打开命令面板 | PASS |
| D5 | Catalog `/` → `catalog-search-input` 聚焦；`search-slash-hint` 存在；thead `sticky` | PASS |
| D6 | AgentList `/` → `agents-search-input`；slash hint 存在 | PASS |
| D7 | StatusPill：连接概览可见 `data-tone`／`data-variant`（如「已存在」success/soft） | PASS |
| D8 | SideDrawer：新建连接 `role=dialog` `z-index=50`；取消可关；页面无 `z-[6*]`／`z-[7*]` 硬编码命中 | PASS |
| D9 | ConfirmDialog／Modal：`z-index=60`；取消不删 | PASS |
| D10 | 静态 `webui` `lint:design-system`：**DS-R1=R2=R3=R4=R5=0** | PASS |
| GAP | RunList 本环境无 run 行，排序表头未出现（见空态） | GAP |
| GAP | Catalog 表头排序本轮未用真实 pointer 复验（Batch C 已 PASS；本轮 sticky／`aria-sort` 列存在） | GAP |
| GAP | OQ-3：评测 Domain 文案未改 | 冻结 |

## 工具纪律（本轮）

禁止 `Runtime.evaluate` + `awaitPromise`／返回 Promise／`requestAnimationFrame` 等待（曾导致 ~9.3h 挂死）。受控输入用 `browser_fill`；读结果用同步 CDP。

## 静态证据

```
Design system lint passed (DS-R1=0 DS-R2=0 DS-R3=0 DS-R4=0 DS-R5=0).
```
