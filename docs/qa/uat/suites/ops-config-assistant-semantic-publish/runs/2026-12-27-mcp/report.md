# REQ-0176 · 双名发布与原问数验证

本跑次核对 [CASP](../../suite.md) 与 [W-B 退出条件](../../../../../../plans/2026-10-28-lucy-v0.25-lucy-ops-control-plane-implementation-plan.md)。逐次记录见 [脱敏观察值](observations.json)。前台授权、计时和集成镜像问数由 [所有者跑次](../2026-12-27-owner/report.md) 独立记录。本文不改变总账、历史评审或版本交付状态。

## 范围与复现

在仓库根目录执行以下命令。镜像提供 KTX、Node 和依赖，服务端、共享模块及脚本均为本地候选源码只读挂载。各容器使用独立的临时 SQLite 与文件权威，禁用外部网络，2 核、4 GiB。测试内的建批、签发、撤权、手动同步和重载通过 Fastify 站点路由执行。预演、提交、复核及问数均走回环 HTTP 的真实 Lucy MCP Proxy，凭证仅在进程和临时测试目录内使用。除 mcp-query 外，模拟上游仅响应工具目录，禁止转发 tools/call。索引使用真实命令，故障模式只拦截指定的索引子命令。

```bash
set -eu
export LUCY_G31_TEST_IMAGE=project-lucy:req0136-e78e497ca2
project="lucy-0176-g31-$(date +%s)"
g31_compose() { docker compose -f deploy/compose/docker-compose.g31-lean.yml -p "$project" "$@"; }
trap 'g31_compose down' EXIT
for mode in mcp mcp-issued mcp-revoke withdraw handoff mcp-loss mcp-write mcp-recovery mcp-index mcp-manual mcp-query; do
  g31_compose run --rm window "$mode"
done
```

每轮由 builder 经站点导出两表维护包、编辑、校验产生 staged 批次。issuer 单独授予 consumer 在 sqlite-demo 上消费本批的有效委托。consumer 用旧名 lucy_ops_semantic_publish 预演，核对一组全部变化，带回两项摘要、计划号和幂等键，以新名 gov_semantic_publish 提交，仍用原键经旧名复核。未作自动建模、自动授予、无条件重新提交或覆盖原失败记录。输入仅声明 orders，实际一并包含 people。未有基线的轮次另含当前待生效的 Schema Manifest。初始已对齐的 mcp-query 只有两项变化，第三表 reference 用于独立对照。

## CASP 对照

| 用例 | 判据与观测 |
|---|---|
| R0 | [服务层签发前置与 9 组证据](../../../../../../reviews/2026-12-27-req0176-publish-service-review.md)。L25-11 和 G30 的校验只产报告。经 G31、D8、授权与并发负控复核后独立批准 W-B 双名实现。 |
| 01 | mcp_preview 中授权人每种协议配置只见一个对应工具，plain 两种均不可见、直调拒绝。同角色 other 缺批次交接，直调拒绝。 |
| 02 | mcp_preview、claim_rollback 证实一项请求覆盖三项执行，摘要错、换目标、认领事务失败均整批停下，原件未变。 |
| 03 | staged 独立核查 builder 的 ui_admin 建批审计、原始 planDigest 和 publishEffect=false。handoff 核查 consumer 与 issuer 的委托号和两笔发布审计。 |
| 04 | preview_guards、submit_guards、handoff_guards 和 mcp_preview 包含伪造 actor、错实例和他人身份，均拒绝。回到获授身份可成交。 |
| 05 | mcp_accepted 受理后竞争手动同步得 409。mcp-manual 锁释放后另一合法任务获准，mcp-index 可在原批锁释放后重新申请，均未外层重复抢锁。 |
| 06 | 消费操作与全部目标审计明确为 mcp_control_plane、consumer、delegated_from=issuer。handoff 对 semantic_publish 和 semantic_publish_terminal 两类记录核对来源 semantic_batch_consumer。 |
| 07 | 不匹配连接、其他批次、附带未授连接、错误授权摘要均未进入认领，无正式写入。mcp-index 另测首次写入后再变更目标／授权／范围，均未启动新索引。 |
| 08 | mcp-query 的普通问数身份 plain 复问，受影响问题在未确认期得到 semantic_execution_stale 和重试指引。 |
| 09 | mcp-issued 中相同签发请求 operator 403，owner 200，新发凭证实际调用双名。所有者前台路径与用时见单独跑次。 |
| 10 | 回执将发布结果、activation、execution 与 query_ready 分列。索引确认和问数未就绪可以同时存在，未承诺 Wiki 或授权完成。handoff 还检查历史未泄露委托凭据和客户端键。 |
| 11 | mcp 通过真实 check 取得任务号，轮询完成后取计划 404，同号调用发布工具拒绝。不存在的标识、无委托、过期未执行计划均拒绝。另行导出、校验合法维护包成功。 |
| 12 | 写入、索引、审计、问数装载和丢包逐项证据见下表。无终态证明的故障保持待处理。 |
| 13 | 原令牌和原问题对照另开只读 SQLite 连接计算的真值，订单度量从 2 变为 9。reference 在发布前、受影响问题被阻断时和恢复后均为 2。 |
| 14 | mcp-issued 使用内置 system_catalog_explorer 外加 observer 及单连接 publisher。仅 observer 可以查运行状态，数据、发布均拒绝。拆分授权不能合成写权。mcp-revoke 预演后撤权拒绝提交，withdraw 在锁内校验期间撤权，均无写入。策略代次变化后旧确认无效，新授权重新预演可用。 |

## 故障与下一步

| 模式 | 首次事实与原操作复核 |
|---|---|
| mcp-write | 非特权用户对 0555 目录发布，真实写失败。同步和同键复核均指向同一 promote_failed，failed／false，前像完整、无成功终审。权限恢复后未隐式再写。 |
| mcp-index | 对 admin reindex 返回退出码 23。正式文件保留，原键普通复核为 reindex_failed、pending_activation／null，4 条审计待定。将原提交参数连同 retry_index 对象显式提交，release_id 取原 release.id，failed_attempt_id 取原 release.attemptId。索引重试换 attempt，原失败留存。同 release、同 operation、正式文件 inode 和修改时间均不变。激活确认才提交 4 条审计，仅一次成功终审。错身份、错键、错批、失效 attempt、目标及范围漂移、授权改变均拒绝。此轮未启动问数常驻服务，query_ready=false。 |
| mcp-manual | 对照选择工作台同步，限定现有 pendingDigest，独立生成 idx 记录。即使同步成功，原批仍为 reindex_failed，4 条审计仍待定。此时基线已变，显式重试也拒绝。需要在原批上先完成确认和重试，跨批同步不证明原操作成功。 |
| mcp-recovery | SQLite 触发器中止成功终审，recoveryRequired=true 优先，4 条审计仍待核验，成功终审为 0。另启 Node 进程执行启动核对及原键复核，仍为 recovery_required，不自动重写或解锁人工恢复义务。 |
| mcp-loss | HTTP 转发器收齐服务响应后断开客户端，客户端未拿到回执。改用另一工具名带原键取回同一 release，另启进程重读同一 operation，成功终审只有一条。 |
| mcp-query | 常驻 KTX 首次装载受控关闭，索引确认后原题被拦截。由站点有权人开启合成实例装载能力，首次重试 429，等待 Retry-After，原发布记录上再试一次确认成功。原键确认 ready 后 plain 复问。 |

mcp-query 的业务规则是将 order_basis 从 COUNT(DISTINCT id) 改为 SUM(id)，两张相关表共享这次改动。每表 id 为 2 和 7。脚本中维护包编辑、交接、预演复核、发布及装载重试均为自动化操作，实际人工点击 0。正常业务确认点为 1 次所有者交接和 1 次发布确认，故障演练额外执行一次授权重建及两次重试请求。独立问数参考值没有来自工具回答。脚本测得的 previewMs、acceptMs、replayMs 是客户端 HTTP 墙钟时间，非页面计时，也不作 MIP 性能主张。

## W-B 出口逐项核对

| VOPS | 证据 |
|---|---|
| 20 | mcp_accepted 后其他写入受协调窗口排斥，直至 lock 消失。 |
| 22 | 仅发布归因段。handoff 的建批、底层消费及终审与 mcp_replay 的操作、目标审计互证。 |
| 28 | claim_rollback、mcp-write 整批失败，目标均未部分生效。 |
| 35 | 缺确认摘要或伪造摘要提交均被拒绝，原摘要可提交。 |
| 43 | handoff 两笔底层消费审计明确为 mcp_control_plane。 |
| 50 | mcp_preview.planId 等于 staged.validationId，真实消费同计划。 |
| 56 | 成功删除快照后仍可原键读取，mcp-loss 另进程重取同一批。 |
| 59 | mcp-index 首次受理及索引失败都保持 pending，原件保留。原批显式重试激活后才终结。 |
| 61 | 未授权连接额外文件阻断认领。semantic-batch-handoff.test.ts 另验空集与不可解析成员。 |
| 63 | 同调用链直接受理，其他任务 409，结束后工作台可执行。 |
| 68 | check_report、report_denied 与另行 staged 批次形成负正对照。 |
| 69 | 对未执行记录改早过期时间后拒绝。已有操作在计划过期后仍可复核，含 pending 和 succeeded。 |
| 72 | mcp-recovery 初次受理、持久化、重启复核不丢失 release 和 activation，恢复优先。 |
| 75 | 一项声明经授权执行三项，附带范围不符时操作为 0。 |
| 76 | 独立交接、人的账号代次、助手代次、实例、建批者和最终委托人相互绑定。撤权与归属篡改均拒绝。 |

## 保留的首轮失败与边界

早期试验曾选择缺失的本地镜像。合成列误带 pk 被 KTX 拒绝，去掉该非法属性后又因临时 HOME 找不到离线运行环境。恢复镜像内 HOME 后暴露 PID 1 未回收子进程，改用 Compose init。早期探针即使打印 complete 也不作验收证据。独立分支修复同步写失败只得笼统拒绝、工作台另批成功无法终结原批两个问题。对照模式保留原失败，未把另一批同步归作同一发布。

复核仅覆盖当前文件权威、明确获授、作用域合法的维护包。额外 D8 通道、直接部署、真实客户数据与稳定问数性能均不在本跑次。索引失败后若待同步基线已变化，原确认不能继续使用。须重新核实变更及最新授权。人工恢复义务仍交既有核验流程。

## 代码验证与复测边界

双名入口最初 11 个文件、205 项验证通过。同步写故障回执修复为 `572072110`，显式索引重试修复为 `91f97e2e7`。6 个专属 Compose 项目合计 16 轮，15 轮完成脚本断言，最后一轮锁观察失败。修复前对照和修复后专项详见 JSON 的 candidate 与 notes。两个索引对照使用第二个修复的提交前工作区。运行后仅缩小共用函数传入的回调类型并移除未使用的两个字段，增加参数合同测试。

最终 TypeScript 检查通过。扩大 Vitest 至 25 个文件 371 个用例，24 个文件通过，367 项通过，4 项失败均在 `semantic-batch-journal-lifecycle.test.ts`。190、261、314 行分别超出 60 秒，406 行出现 batch_import 窗口占用。保留此轮失败，由集成候选复验该文件。这里没有把资源压力推断当作已证明的失败原因。该失败不改变隔离项目的逐次实测，也不在此宣布整套通过。

最后一个项目 `1798349263` 的 mcp-query、mcp-write、mcp-revoke 通过，随后 withdraw 在观察发布锁时失败。首读发现锁，第二次读到不完整 JSON，异常位置为 `publish-coordinator.ts:385`。该次未执行撤权，不替代 `1798349019` 的锁内撤权正反证。脚本改为在首次获得完整持有人后检查 validationId，不再立刻二次读取。首次轮询仅允许 3 次记录并重读不完整 JSON，未读到持有人仍失败。此观察改动待集成候选复验。
