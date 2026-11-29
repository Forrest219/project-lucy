# UAT-SUITE-DESIGN-SYSTEM-ENFORCEMENT — 用例

> 口径：REQ-0123 Spec SC-01–SC-12；D1-A／D2-A（2026-11-29）。

| ID | 标题 | 必做 | Spec | 入口 |
|---|---|---|---|---|
| UAT-DS-R0 | 环境与登录 | 是 | — | WebUI `/login` → 会话 |
| UAT-DS-01 | 静态门禁＋baseline | 是 | SC-01／02 | `npm run lint:design-system`；vitest lint-design-system |
| UAT-DS-03 | 配色与边框可见 | 是 | SC-03 | `/eval/cases/...` 等 |
| UAT-DS-04 | ConfirmDialog | 是 | SC-04 | 评测用例「删除」→ 取消 |
| UAT-DS-05 | 业务 DataGrid | 是 | SC-05 | Catalog／RunList 等 |
| UAT-DS-06 | sticky＋pointer 排序 | 是 | SC-06／D2-A | 五页表头 |
| UAT-DS-07 | 空态引导 | 是 | SC-07 | Catalog 无命中搜索 |
| UAT-DS-08 | 评测域术语 | 是 | SC-08／D1-A | RunList／CaseList；lint:terminology |
| UAT-DS-09 | 浮层 z-index | 是 | SC-09 | 新建连接抽屉；删除确认 |
| UAT-DS-10 | 构建／分层 | 是 | SC-10 | demo:upgrade 构建；`--z-modal`／`--z-drawer` |
| UAT-DS-11 | 分列计时 | 是 | SC-11 | 跑次计时表 |
| UAT-DS-12 | 主路径无损 | 是 | SC-12 | 侧栏 27 链；MCP catalog |

## UAT-DS-06 — 有数据排序（强制）

1. Catalog：表行 ≥1；真实 pointer 点「表名」→ `aria-sort` ascending／descending；`thead` sticky。
2. RunList：先 ensure ≥1 run 行（禁止空态跳过）；点「Run ID」升降序＋sticky；列头含「评测域」＋ Protected Domain。
3. Tokens／AgentList／PublishHistory：sticky＋pointer 排序（PublishHistory 用「全部时间」确保有行）。
