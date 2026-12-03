# UAT-SUITE-ROLE-SAVE-RESILIENCE 角色权限保存期间的主路径可用性与自愈归因

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-ROLE-SAVE-RESILIENCE` |
| 文档版本 | v0.1 草案 |
| 总账 | REQ-0141 |
| 关联 | [Spec](../../../../specs/lucy-20261130-role-save-resilience-spec.md) · [Plan](../../../../plans/lucy-20261130-role-save-resilience-plan.md) |
| 环境 | 本机隔离 Docker compose、真实 KTX 和合成数据，`target-3m`、Lucy `2C/4Gi`、前台 Chrome、管理员 API 与独立 Token 的纯 MCP |
| 测试台 | [INDEX](../../INDEX.md)，尚无跑次 |
| 剧本 | [cases.md](cases.md) · [fixtures.md](fixtures.md) · [runs/](runs/README.md) |

## 必做用例

| 用例 | 所需证据 |
|---|---|
| RSR-R0 | 版本、夹具、授权基线、观测和注入可证 |
| RSR-01 | 事故版本模拟原操作序列，辨别自然复现与确定性反例 |
| RSR-02 | 前台勾选和保存变慢后以 API 补写，区分待提交、已提交未收到回执和过期版本 |
| RSR-03 | 独立上游可用时复现本地调度迟到，另对照慢构建、watcher 失效以及目录核验 |
| RSR-04 | KTX 真故障仍可原位恢复，持续失败保留限次升级 |
| RSR-05 | 保存同窗及撤权生效后，未授权请求被拒，合法纯 MCP 得到事实行 |
| RSR-06 | 新进程可回查旧进程的角色失败和自愈因果记录，访问有权限边界 |

## MCP 性能勾连

同一最终候选关联 [UAT-MIP-04、UAT-MIP-07](../mcp-inquiry-performance/cases.md)，分别覆盖拒绝／授权正确性与冷暖、分角色并发性能。使用该测试台的既定预算，记录本场景交叠期间的实际在途和失败。正式 PASS 需挂运行证据。
