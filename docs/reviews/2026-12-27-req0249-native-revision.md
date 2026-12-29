# REQ-0249 成品版本接收复验

2026-12-27 · S3 · [I2 Spec §2.2](../specs/lucy-20261211-moz-publish-staging-and-acl-prefill-spec.md#native-revision) · [实施计划](../plans/lucy-20261211-moz-publish-staging-and-acl-prefill-plan.md)

在 #256 基线 `ffcb4ee8d` 上复验本次增补。Node 22.20.0，Vitest 4.1.9，lean 离线夹具。独立合同复核确认使用完整版本标识，保留旧包兼容，并要求阻断外层键错配和旧包占用原生键。验收范围限 Lucy 接收端。

| 检查 | 观察 |
|---|---|
| SC-02 结构 | 初跑新增 15 项中 5 项失败。补充组合校验后还发现旧式产品 ID 与双版本并存时会误过 JSON Schema。将二选一与新 ID 约束分开后，缺项、双填、空值、非法类型、大小写、长度和换行均按合同处理 |
| SC-01、SC-02 绑定 | 权限先于校验。产品、版本、发布编号或环境错绑，顶层键冲突、旧包试占原生键均未写入批次或调用提交审计 |
| SC-03、SC-05、SC-11 同键与恢复 | 128 字符产品名标识完整落盘。重新构造文件存储实例读取同一目录，仅时间戳变化返回原批次。改 Wiki、语义正文或调用主体均拒绝。换版提交得到独立待审批次 |
| SC-08、SC-10 权限边界 | 缺行策略时拒绝，结算桩未执行。原提交者与版本在审计桩可核，重放未重复记账。未代替管理员执行真实审批 |
| 验证结果 | 仅以 Node 绝对路径启动，PATH 指向空目录，原生版本 19/19。暂存文件全量 54/54。数据建模、工具注册、控制面鉴权合计 9 文件 180/180。以上测试相互包含。WebUI 类型检查通过 |

在 `webui` 目录复验，选择不存在可执行文件的临时目录隔离 PATH。

```sh
empty_path="$(mktemp -d)"
node_bin="$(command -v node)"
PATH="$empty_path" "$node_bin" node_modules/vitest/vitest.mjs run --maxWorkers=1 server/modules/data-modeling/__tests__/gov-staging-submit.test.ts -t 'native revisions'
rmdir "$empty_path"
node_modules/.bin/vitest run --maxWorkers=1 server/modules/data-modeling server/__tests__/req0252-tool-registry-step-a.test.ts server/__tests__/req0252-canonical-cutover-step-b.test.ts server/ops/__tests__/ops-authority.test.ts server/ops/__tests__/ops-authorization.test.ts
npm run typecheck
```

本次未运行真实服务、Docker、前台或生产数据库。跨仓成品生成、实际 MCP 传输、进程级重启、真实 D8 审计、业务确认及正向发布须另行取证。未据此提升 UAT 判定。
