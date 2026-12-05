# R2-W2／TB-171-D · T06 围栏接线切片 Codex CR2

| 字段 | 内容 |
|---|---|
| 日期／审阅人 | 2026-12-04／Codex，独立第二轮 code review 与兜底修正 |
| 基线 | `lucy-v0.40`，HEAD `bfb2582c7af7ab3e0a75272bf3cab9e648207f47`＋送审工作区 diff |
| 结论 | **有条件通过**：本次默认远程围栏接线、ACK 前不装控制面本地保护可保留；已修复确认回滚后遗漏远程保护释放的问题。仅定稿本切片，不代表 T06／TB-171-D 整项完成。 |
| 条件 | 保留 N-01～N-03 的整项出口限制；完成跨进程提交／激活／排空／恢复取证前，继续保持 legacy split 写口关闭。 |

## 审阅基线与限制

已阅读 [CR1](2026-12-04-r2-w2-171d-fence-cr1.md)，逐项核对指定三个文件的实际 diff，并追踪共享 Agent 写闭包、guard client／ACK／Proxy handler、legacy 持久证明及 split 写口门禁。合同以 REQ-0171 Spec §3（`docs/specs/lucy-20261202-control-data-plane-decoupling-spec.md:135–156`）、核心流程（同文件 `198–230,247–263`）、Plan T06／T07（`docs/plans/lucy-20261202-control-data-plane-decoupling-plan.md:69–71,83`）为准。CR1 自述不替代源码或执行证据。

本轮仅改 `webui/server/admin/access-config.ts` 的回滚释放分支、`webui/server/__tests__/access-config-audit-closure.test.ts` 及本记录；未修改 split 启动文件。进场已有的其他已跟踪／未跟踪改动（含 R2-W1、进度板与 CR1）保留。未改 Spec／Plan／需求台／测试台现值、未升阶段、未 git commit。

## 发现列表

### B-01／P1：远程 ACK 后确认回滚遗漏远程保护释放（已修复）

原显式 sync 路径已有此缺口，本轮进程默认接线会承接它：`activate` 成功后，候选写入／提交终态失败进入 `rollbackOrClose`，即使旧字节、旧策略和 `rolled_back` 终态均已核实，也只调用本地 `releasePersistedNarrowingGuard`。本轮远程模式不安装本地保护，该调用直接返回；Proxy 的保护仍留存。违反 Spec §3「确认未提交，仅释放本操作保护，避免残留误拒」的要求（Spec `144`）。

- 修复：在旧配置恢复、旧策略摘要核实、回滚终态持久化且写者许可仍有效后，使用本次 guard 与 auditId 调用 `guardSync.releaseUncommitted`（`webui/server/admin/access-config.ts:798–827,829–858`）。没有可持久证明的终态时不释放；远程释放失败记录诊断，不能把已持久的回滚终态伪装成审计写入失败。
- 精确性：client 将 `operationId`、`writerGeneration`、audit locator 与当前 Proxy epoch 传给 release；Proxy 再读权威终态、核对同操作同代次后才删除（`webui/server/runtime/access-guard-client.ts:37–50`；`webui/server/runtime/access-guard-channel.ts:100–119`）。legacy reader 仅在匹配 guard 且 `rolled_back`＋released 标记成立时证明 `not_committed`（`webui/server/access-store/legacy.ts:247–266`）。
- 复现：先加回归、未修产品代码时，确认回滚用例失败，`releaseUncommitted` 调用数为 **0**；同组其余三例通过。修复后验证释放发生时旧字节已恢复、审计终态已为 `rolled_back`，并验证回滚终态未确认时不释放（`webui/server/__tests__/access-config-audit-closure.test.ts:185–234`）。回滚使用原子替换会更新 mtime，断言核对恢复字节；ACK 失败根本未写路径则同时核对原字节与原 version。

**本切片未留未修复的代码阻塞项。** 以下缺口继续约束整项出口和写口开放。

### 非阻塞发现及整项出口条件

| ID | 源码事实／证据 | 出口限制 |
|---|---|---|
| N-01 | 远程 guard ACK 仅证明保护已安装；YAML 成功分支仍由控制面本地 `commitEffectivePolicy` 得出状态，随后本地关流／释放并返回 `runtimeAck:true`（`webui/server/admin/access-config.ts:885–896,944–979`）。该分支未接 Proxy 新策略激活确认；legacy reader 明确拒绝以 committed 审计证明另一进程已激活并排空（`webui/server/access-store/legacy.ts:264–266`）。 | **不能把 guard ACK 当作新策略 runtime ACK，也不能据本切片开放 legacy split 写入。** 连续代次、缺口补齐、Proxy 激活、2 秒下游排空与提交成功释放仍按完整 T06／T07 验证。WAL 写剖面有独立实现，本轮未据它的存在宣布这些门禁通过。 |
| N-02 | ACK 失败或回滚后的远程释放失败，目前捕获并输出 reconciliation 诊断；本次调用没有自动重连重试（`webui/server/admin/access-config.ts:768–773,849–852`）。split Proxy 注册的是安装／释放／截断等 handler，启动时从冷快照安装保护（`webui/server/runtime/start-split-test-plane.ts:345–373`）。 | “释放失败后重新连通即可按持久终态清理”仍缺完整运行证据，不能以日志或本地释放返回 true 证明远程已清。T06 整项出口须覆盖 ACK 丢失、释放回包丢失、重连／重启收敛、结果不明保持保护及未收窄范围持续成交。 |
| N-03 | 默认 split 构建仍传 `splitReadOnlyTest:true`（`webui/server/runtime/start-split-test-plane.ts:245–249`）；HTTP 只对显式 WAL ports 放开规定写路由，其余写返回 503（`webui/server/index.ts:1072–1102`）。 | CR1 F-03 继续成立：默认 demo.split 中本接线不等于 Admin 写主路径已可用。本轮没有 Docker split／真实公共 MCP／正式身份两工具／SSE 取证，F-01、F-02、F-04 保留。门禁定义见 `docs/plans/lucy-20261203-s2-s3-s4-dependency-taskboard-plan.md:45–46`。 |

## 合同对照与未发现问题

| 审查项 | 独立核对结果 |
|---|---|
| 预受理顺序 | 共享闭包先检查恢复态与 `expectedVersion`，再计算收窄、落恢复点和审计 intent；存在远程 sync 时不执行控制面 `putNarrowingGuard`；等待远程保护 ACK 后才到 `markWriterAdmitted` 与候选写（`webui/server/admin/access-config.ts:514–527,564–666,748–781,885–900`）。这里“不本地 put”仅指控制面内存，**不取消** ACK 前的持久 intent，也不取消 Proxy 在 ACK 前实际装保护（`webui/server/runtime/access-guard-channel.ts:85–97`）。未据此宣称完整 actor／跨对象 claim 合同已验。 |
| ACK 失败关闭，门禁不过宽 | `unknown`／`unavailable`／异步拒绝不能进入提交；退休写许可后核对旧字节并记录精确 abort，证明不足进入恢复态（`webui/server/admin/access-config.ts:750–779,1006–1038`）。ACK 校验操作、写代次与 Proxy epoch，仅接受 installed／safe_closed（`webui/server/runtime/access-guard-ack.ts:59–73`）。 |
| 不误拦合法增补，门禁不过窄 | sync 仅在存在 `activeNarrowingGuard` 和持久 intent 时调用；增补不产生 guard 则不依赖远程存活。新增测试证明纯新增 Agent 成功持久并确认；旧版本冲突在 intent／sync 前拒绝且原文件不变（`webui/server/__tests__/access-config-audit-closure.test.ts:236–270`）。这只是写闭包证据，非真实 MCP 成交证明。 |
| 默认与显式覆盖、Agent 入口 | `explicit ?? configured`；除了 Role 包装器，内层共享闭包也解析默认值（`webui/server/admin/access-config.ts:406–442,614`），覆盖 Agent 直接调用共享闭包的路径（`webui/server/admin/agents.ts:479–483`）。新增测试覆盖共享入口默认值和显式 sync 优先（`webui/server/__tests__/access-config-audit-closure.test.ts:272–299`）。未配置 sync 的既有本地路径仍经原保护安装与释放。 |
| 3 秒预算与迟到 ACK | client 握手扣减同一 3 秒预算（`webui/server/runtime/access-guard-client.ts:23–35`）；ACK helper 使用单调截止、重试不重置预算，超时 settled 后迟到结果不再改变回执（`webui/server/runtime/access-guard-ack.ts:28–75`）。定向单测通过；未作跨进程实时时延保证。 |
| split 接线／生命周期 | 仅 control 配置指向私有 `proxy.sock` 的 client，在启动控制面前配置，正常停收／关服务后清除（`webui/server/runtime/start-split-test-plane.ts:229–248,318–326`）。未开放额外 HTTP 写口，未改变默认单进程接线。异常启动路径未显式 clear，异常向顶层传播并设置 `process.exitCode=1`（同文件 `305–310,476–483`）；该入口未提供同进程重试启动路径，未将此缺口列为本切片阻塞。 |
| 受影响画像与主路径 | Spec 四画像及验收映射存在（Spec `78–97`）。B-01 修复服务于 P1 问数方避免失败残留误拒、P2 治理方核对失败结果；P3 复用既有诊断，P4 审计终态保持真实。本轮未改变页面／导航；Spec 的整体 ↑ 判断仍须 SC-01／03／04／09 等真实路径证据，本轮不宣布画像体验实测通过。 |

## 补充验证

送审基线先运行指定命令：**2 files／18 tests passed**。新增回归确认 B-01 后修正，最终再次执行：

```text
cd webui && npx vitest run --maxWorkers=1 \
  server/__tests__/access-config-audit-closure.test.ts \
  server/runtime/access-guard-client.test.ts
→ 2 files / 23 tests passed（14＋9）
```

补充 `cd webui && npx vitest run --maxWorkers=1 server/runtime/access-guard-ack.test.ts`：**1 file／4 tests passed**，覆盖精确 ACK、3 秒超时、共享预算重试与迟到确认。上述为单元／闭包级测试，远程通道使用替身；没有把它们写成真实 Socket／Docker 故障注入证据。直接运行 npx vitest，未执行 npm pretest 或全库 lint／build。

指定三个源码／测试文件的 `git diff --check` 通过。未执行 Docker 重建与 split 实跑、正式 UAT、浏览器、完整 SC-04、T07 2 秒截断及 SSE 长连接、T08 正式身份两工具公共 MCP 验收；本轮无 WebUI 用户可见面改动，不主张页面验证通过。

**CR2 仅有条件通过 R2-W2 的 T06 围栏接线切片；不放行 G-171-FENCE／G-171-WRITE，不登记 TB-171-D 整项 DONE，不升阶段，不主张 UAT PASS、功能合同收口或可上线。**
