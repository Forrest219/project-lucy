# UAT-SUITE-REQ0389-ROLE-SAVE

| 字段 | 内容 |
|---|---|
| 套件 ID | `UAT-SUITE-REQ0389-ROLE-SAVE` |
| 关联需求 | [REQ-0389](../../../../backlog/entries/REQ-0389-role-save-lossless-authorization-intent.md) |
| 配对文档 | [Spec v0.3](../../../../specs/lucy-20270101-role-save-lossless-authorization-intent-spec.md) · [Plan v0.3](../../../../plans/lucy-20270101-role-save-lossless-authorization-intent-plan.md) · [用例](cases.md) · [夹具](fixtures.md) · [测试台](../../INDEX.md) |
| 验收面 | 隔离 Docker Compose `lean`，Lucy `2C/4Gi`，真实前台 Chrome 1440×900，Admin API，纯 MCP |
| 性能基线 | `mip local`，同一角色及原凭据在保存前后分别发起工具发现、合法业务调用和拒绝请求 |
| 目标版本 | v0.46.0（非核心缺陷修复） |
| 当前判定 | [PASS（复验）](runs/2027-01-01-candidate.md) · [首轮 FAIL](runs/2027-01-01-first.md) |

## 前置与退出条件

来源为 REQ-0389 合同和需求正文中的 389-A、B2b、B3、C 缺陷回归。UAT-389-05 为合同要求的并发及权限边界对照。

Owner 在 WebUI 仅改角色说明，原有用户仍可查询和搜索，历史异常工具不能执行。管理员可显式调整合法权限，旧客户端提交的残缺授权或过期版本不能覆盖当前配置。

普通和全量 WAL 各自验证完整授权编辑流程。专用 WAL 只验允许的备注更新和受限边界，不要求该入口接受授权变更。任何适用场景的准拒、实际落盘、调用成功条件或提交载荷不符即 FAIL，缺前置记 BLOCKED。首次失败与复验分别记录。
