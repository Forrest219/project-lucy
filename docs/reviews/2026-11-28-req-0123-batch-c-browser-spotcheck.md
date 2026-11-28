# REQ-0123 Batch C 浏览器抽检笔记

| 项 | 内容 |
|---|---|
| 日期 | 2026-11-28 |
| 环境 | 本机 demo `http://127.0.0.1:55176`（`demo:upgrade`，dirty 含 Batch C） |
| 账户 | 本机 demo 管理员（不写密码） |
| 判定 | **PASS WITH GAP**（抽检；≠ 功能合同收口；OQ-3 未裁） |

## 计时（前端即时）

| 步骤 | 前端 | API | 结果 |
|---|---|---|---|
| 登录 → 进 Catalog | 数秒内可达 | 未分列 HAR | PASS |
| Catalog 排序点击 | CDP 即时 `aria-sort` 更新 | 无 | PASS |
| Tokens 页表头 | 即时出现 3 个 `aria-sort` | 未分列 | PASS |

## 检查项

| ID | 项 | 结果 |
|---|---|---|
| C1 | `/catalog`：`thead` `position:sticky`；可排序列「表名」「语义更新时间」带 `aria-sort` | PASS |
| C2 | Catalog 点击「表名」后 `aria-sort=ascending` | PASS |
| C3 | `/admin/tokens`：sticky + 3 列可排序 | PASS |
| C4 | 静态门禁 `DS-R5=0`（AsyncRegion 收口） | PASS（脚本） |
| GAP | AgentList／RunList／PublishHistory 未在本轮浏览器逐页点验 | GAP |
| GAP | 空态 EmptyState／慢网重试未做专门探针 | GAP |
| GAP | OQ-3：评测 Domain 文案未改 | 冻结 |

## 静态

```
Design system lint passed (DS-R1=0 DS-R2=0 DS-R3=0 DS-R4=3 DS-R5=0).
```
