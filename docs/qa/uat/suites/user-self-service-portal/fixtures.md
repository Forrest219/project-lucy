# UAT-SUITE-USER-SELF-SERVICE-PORTAL 测试夹具

S2 v0.2。2026-12-24 跑次使用 Docker lean 隔离栈 `lucy-req0311-uat`。当次只建成 required 模式、lean `superstore_orders` 单表和部分门户账号；两表行策略、真宽包、委托 Agent、OIDC 与故障注入未按下列合同夹具齐备。功能用 Docker lean，项目名 lucy-req0311-uat，复用专属 named volume，小批量自建。使用 docker compose -p lucy-req0311-uat -f deploy/compose/docker-compose.demo.yml -f deploy/compose/docker-compose.demo.split.yml -f deploy/compose/docker-compose.demo.split-wal.yml 作为统一前缀。一次性任务 run --rm，结束同前缀 down 保留卷。先核验 WAL 写入配置和 required，其他模式在隔离副本分别验证。UAT-MIP 使用自身基线与规模要求。

## 账号与起点

- admins.yaml 保留 admin-owner、ops-operator，另留独立本地恢复 Owner。无门户账号的既有客户端持独立 Agent 的有效代签凭证。仅在专属环境配置本地口令和 OIDC 测试提供方，准备精确匹配、同 sub 不同 issuer、未绑定和重复绑定样本。
- 门户账号走 Owner 管理接口。USP-01 从 alice 不存在开始，其余按需预建 alice、bob、charlie，分别绑定 agent-alice、agent-bob、agent-charlie-empty。charlie 无凭证、无表、无工具、无日志。另备未绑定成员、空闲 Agent 和并发绑定的第二个新账号。
- 每例独立批次和唯一数据后缀，记录前后 UID、批次及脱敏凭证 ID。每次通过正式流程撤销、解绑并新建，禁止清除吊销事实或恢复旧凭证效力，仅在隔离负例中使用旧 Bearer 验证拒绝。USP-05、06、12、13、16 不共享凭证，四类变更各自使用全新对象。完成后检查无 pending，恢复 required 和合规授权。

## 授权与日志

- agent-alice 仅可读 demo.sales.orders（scoped，测试数据 east 1 行、west 1 行，仅 east 可见）与 demo.sales.products（all，两行均可见），另设不可见 payroll。准备同一提交的查询和语义只读工具各一个，按当前注册表在执行前固定实际名称及五组预期，其他三组为空。准备未提交的第三表、被绝对禁止的工具输入和未分类输入，后两者仅用于投影负例。bob 只读独立表，分别产生 3 条可识别记录。
- agent-priv-write、agent-wide-all、agent-delegated、agent-disabled、agent-legacy 分别具备有效控制面写权、全量或等价宽包、有效委托、禁用、存量代签。另备带过期未撤凭证的接管样本及无权限 Agent 做空态，不以空权限模拟读取失败。
- alice 两枚自签凭证产生真实 ok、denied、error，记录工具、时间与调用 ID。另用测试夹具加入 budget_stop、未识别值、同时间戳、截断标志、不可解析摘要、密钥哨兵、历史缺 ID、相同前缀不同 token_id 和前一批记录，保存预期行集合。勿向真实服务发送敏感数据。
- 并发测试准备 4 枚有效凭证和同步提交点。过期、永久、归属不明、异常高权共存仅在隔离测试替身构造。故障注入覆盖提交前、发布前、屏障完成前、审计重投和响应释放前，记录持久状态及恢复后读数。真实浏览器与 MCP 证据不得用替身代替。
