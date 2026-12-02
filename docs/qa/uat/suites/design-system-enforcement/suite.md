# UAT-SUITE-DESIGN-SYSTEM-ENFORCEMENT — REQ-0123 设计系统强制落地

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-DESIGN-SYSTEM-ENFORCEMENT` |
| 总账／需求 | **REQ-0123** |
| 授权 | 委托人 2026-11-29「按体量原则推荐推进」＝D1-A＋D2-A＋D5-A；[体量授权](../../../../reviews/2026-11-29-c-d-scale-uat-authorization.md) |
| 修复合同 | [Spec](../../../../specs/lucy-20261128-design-system-enforcement-and-primitives-spec.md)／[Plan](../../../../plans/lucy-20261128-design-system-enforcement-and-primitives-plan.md) SC-01–SC-12 |
| 目标 | 在本机 demo Docker 真实前台浏览器验证原语／网格／确认框／浮层／术语／主路径；静态门禁 R1–R5＝0；**禁止**抽检冒充 SC-11 |
| 范围 | WebUI 用户可见面（Catalog／Tokens／AgentList／RunList／PublishHistory／eval／连接抽屉／命令面板）＋静态 lint／单测＋MCP catalog 冒烟 |
| cases | [cases.md](cases.md) |
| fixtures | [fixtures.md](fixtures.md) |
| runs | [runs/](runs/) |

## 必做

| ID | 对应 Spec | 要点 |
|---|---|---|
| `UAT-DS-R0` | 环境 | demo healthy；管理员登录；档位 lean（有数据页，非规模高压栈） |
| `UAT-DS-01` | SC-01／SC-02 | `lint:design-system` 全绿；单测 baseline 只减不增 |
| `UAT-DS-03` | SC-03 | eval／业务页边框与底色可见；无失效 `border-border`／调色板类（静态＋浏览器） |
| `UAT-DS-04` | SC-04 | ConfirmDialog 危险确认（含影响面）；取消不删 |
| `UAT-DS-05` | SC-05 | 业务表走 `.pl-data-grid`／DataGrid |
| `UAT-DS-06` | SC-06／D2-A | Catalog／Tokens／AgentList／RunList／PublishHistory：sticky＋真实 pointer 升降序（`aria-sort`）；RunList **必须有行** |
| `UAT-DS-07` | SC-07 | AsyncRegion／EmptyState 引导（Catalog 无命中） |
| `UAT-DS-08` | SC-08／D1-A | 评测主术语「评测域」＋ Protected `Domain`；`lint:terminology` 绿 |
| `UAT-DS-09` | SC-09 | SideDrawer z＝50；ConfirmDialog z＝60；无硬编码 `z-[6*]`／`z-[7*]` |
| `UAT-DS-10` | SC-10 | 镜像构建／`lint:design-system`；样式分层 token 存在 |
| `UAT-DS-11` | SC-11 | 真实前台浏览器＋前端即时计时与 API 分列 |
| `UAT-DS-12` | SC-12 | 主导航可达；MCP `lucy_catalog` 主路径冒烟 |

## 边界

- 共享 demo lean；**不**占用 P1-75 隔离高压栈。
- ≠ 可上线；≠ 发布取证。
