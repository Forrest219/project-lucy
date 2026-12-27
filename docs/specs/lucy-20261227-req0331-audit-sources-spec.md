# REQ-0331 代理审计来源持久化终态与 CI 冒烟等待加固 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 | Spec |
| 稳定 ID | REQ-0331 |
| 版本 | v1.0 |
| 阶段 | S4.2 |
| 状态 | S4.2｜审计和参数恢复通过，关联 Agent 与复测哨兵失败，未收口，详见测试台 |
| 目标版本 | 待排期 |
| 关联 | [需求](../backlog/entries/REQ-0331-audit-sources.md) · [Plan](../plans/lucy-20261227-req0331-audit-sources-plan.md) · [UAT](../qa/uat/suites/req0331-audit-sources/suite.md) |
| 架构对齐 | 治理面 §2 · 治理面 §5 · AR-02 · AR-06 |
| 架构对齐说明 | 本条审计差异限来源持久终态与冒烟等待。共同 P1 另含查询指引、判定、身份夹具及计时；不改授权裁决、MCP 协议、UI、KTX 或 CI。 |
| 授权边界 | 委托人于 2026-12-27 批准两项优化并指定 Claude Code 实施、Codex 独立审查和验收。后续批准关联 P1 和[第四轮复验](../reviews/2026-12-27-req0331-r4-plan.md)，不含 P2 或 REQ-0304 开发。 |
| 终稿确权 | [独立终审通过](../reviews/2026-12-27-req0331-s2.md) |
| 更新 | 2026-12-27 |

## 闭口层级

- 层级：功能合同
- 本条承诺：成功 MCP 调用的主审计行与来源记录在 `audit.sqlite` 有可核对的持久终态，主行优先且不丢失、不重复、不把解析错误混作零来源；冒烟测试按该终态验证而非固定等待。
- 本条出口：SC-01–SC-09 的单测、延迟注入回归、独立 CR 与 AS-01–06 实测，保留原始 CI 失败证据。
- 不在本条出口：CI 流程改造、真实 CI 失败唯一归因、UI、鉴权、KTX、全库审计回填、备份恢复或发布取证。
- 上线关系：本条收口不表示可上线。

## 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。4 画像逐行判定；不得写「所有用户」。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 纯 MCP 问数成功；审计来源记录存在异步晚到窗口 | 纯 MCP 响应时机与协议不变；问数后来源证据可在审计中稳定核对，零来源与解析失败可区分 | ↑ | SC-01／SC-02／SC-06／SC-09 | — |
| P2 治理方 | 审计来源行可能晚于主行出现；解析失败被记成零来源 | 审计记录按操作给出明确终态与来源精确集合；解析失败显式可识别 | ↑ | SC-01／SC-05／SC-06 | — |
| P3 运维方 | CI 冒烟偶发因固定 300 ms 等待失败；失败现场难区分是晚到还是缺失 | 等待基于持久终态，超时输出独立诊断，清理前完成收尾；真实故障不因放宽阈值被掩盖 | ↑ | SC-02／SC-03／SC-08 | — |
| P4 管理层 | 审计摘要来源统计可能受晚到或失败归类影响 | 来源口径不变，零来源与解析失败不再混写；不改管理层视图或指标定义 | ＝ | SC-06／SC-09 | — |

未触碰语义口径编辑、权限授权与导航路径；本变更非 WebUI，不触发浏览器验证。

## 场景与基线

**触发事实。** PR #190 首轮 Lucy CI `52069129966`／job `160999697899` 在 `webui/server/__tests__/mcp-proxy-smoke.test.ts:564` 失败：`waitForAuditSources` 返回 0 行而断言期望 1 行。首轮 85 份文件样本中仅此 1 次。隔离副本在来源写入前把账本序号解析人为延迟 420 ms，两次复现为来源行于 432 ms／440 ms 晚到，超过测试固定 300 ms 等待窗口。真实 CI 触发原因未唯一归因；该复现只证明主行与来源行分步落盘的时序缺口。

**基线路径。** `mcp-proxy.ts:1326` `recordAudit` 在响应后异步写审计；`:1420` 先 `writeLog` 写主行再单独 `writeAccessLogSources` 写来源行，两者不在同一事务；`:7580` 来源解析错误被 `.catch(() => [])` 吞成空数组；`audit.ts:2299` 写来源前异步解析 `ledger_seq`。测试 `:254` 只等主行，`:271` 用 300 ms 轮询来源。

**主路径。** 真实 MCP `tools/call` 成功返回 → 主审计行与其持久待补全状态／预期来源继续在既有异步路径提交 → 来源集合与完成状态原子落盘 → 测试等待本次操作的持久终态，再核对 RPC 成功、上游命中次数、主行 `outcome` 与来源精确集合。响应时机与协议不因审计来源持久化而新增同步等待。

**零来源与失败路径。** 成功且确无来源的操作写入「已完成、来源数为 0」终态，不写来源行；来源解析失败写入可识别的失败状态与固定脱敏错误码，不冒充零来源；来源写入失败保留待补全状态并按有界重试／重启恢复。

**回退。** 回退仅撤销本次提交；新增审计持久化结构为追加式，不修改旧行语义、不删除任何既有审计数据；旧版读取路径在回退后仍可按原字段读取。

**迁移与兼容。** 旧库首次打开时以幂等创建独立表及局部索引；历史无终态字段的行按历史未知处理，不触发全表回填。新状态按主审计行标识索引查询。

**并发边界。** 遵循单实例单进程边界；同一操作的来源补全单飞，补全队列有界，并发与重试有上限和退避，事务使用即时写锁；不引入跨进程锁、多副本一致性或分布式任务。重放／重启幂等，不产生重复来源行、不留下部分集合却宣称完成。

## 合同

1. **A 冒烟验证语义。** 成功用例必须验证真实 MCP／JSON-RPC 成功响应、上游恰好命中一次、主行 `outcome` 与来源精确集合（字段与数量一致，不只看行数）；零来源用例验证确认零来源终态且无来源行；来源解析错误用例可区分为失败而非零来源。
2. **A 持久终态等待。** 等待只针对本次操作（请求／操作标识）在 `audit.sqlite` 的持久终态：来源完成（含精确集合或确认 0）、失败（含固定错误码）。待补全为中间态，必须继续等待；不得以固定睡窗或提高等待阈值冒充稳定。终态完成后才断言；超时必须输出独立诊断（主行是否存在、当前状态、预期与实际来源数、等待耗时等），不得只报「期望 1 行实得 0 行」。清理前先停止补全并等待在途写入收尾，关闭服务与删除夹具后才结束，避免晚到写入污染后续用例。
3. **B 主记录优先与同事务入账。** 保留既有响应后异步审计，不新增同步阻塞。主审计行插入的同一 `audit.sqlite` 事务内，持久化该操作有界的待补全工作与预期来源（或确认零来源／解析失败状态）；主行写入不因来源行持久化失败而丢失或回滚。预期来源数据量沿用现有单次来源上限，超限显式标记不完整，不得无界存储。
4. **B 原子完成与幂等恢复。** 来源行集合与「完成」状态在同一事务内原子写入；事务失败整体回滚并保留待补全状态。进程重启或重复触发按操作标识幂等，不重复插入、不出现部分来源却标完成；失败状态可识别、可由有界重试或重启恢复流程重试；来源解析错误与真实零来源在持久状态中严格区分。
5. **B 账本序号、as-of 与脱敏。** 每条来源行保留其写入时独立解析的 `ledger_seq`，不继承主行序号；as-of 视图仍按来源行自身 `ledger_seq` 过滤，晚到来源不混入更早快照；待补全／失败状态不得被投影成零来源。待补全载荷与错误只保存既有来源字段与固定脱敏错误码，不新增原始参数、完整 SQL、令牌或凭据。
6. **B 兼容与有界。** 旧库兼容通过追加式、带默认值的幂等迁移实现；恢复与补全只按状态索引取有界批次，禁止全表扫描、无界队列或无限重试任务；未完成补全不改变既有审计查询字段含义。实施范围限代理审计实现与测试，不改 UI、鉴权、KTX 或 CI，不删除或改写原始失败记录。

### 恢复与审计边界

- 已有操作重复写主行时复用原 ID 和首份状态，禁止覆盖原计划或把历史行推定为完成。新操作同事务落主行和状态。预期来源仅保存规范化字段，约束为最多 256 条、编码后 128 KiB，溢出或解析异常记固定失败，拒绝截断后宣称完成。已确认无来源直接完成。完成后清除待写载荷。
- 有效载荷写入故障可重试。每批最多 16 项，逐项短事务内二次检查，单次最多 3 次自动尝试并退避，耗尽后保留可诊断状态与重放依据。解析失败无可信载荷，不伪造自动重建。重启无需首个新请求驱动，处理积压分批让出事件循环。关闭数据库时隔离旧任务，禁止跨库写入。旧库和已完成操作不做破坏性重建。
- 事务不得跨异步边界。主记录和来源均遵循原有序号可用性合同，序号未知按既有 as-of 不可证明语义处理，禁止借用主行序号。手动补录不可抢写已受管理的记录。保留审计失败信号，等待依据本操作状态，沿用原主行与明细的总预算，超时最终复读。测试收尾有界。
- 测试覆盖来源解析异常的具体代理分支、重放、故障和跨进程恢复。独立执行纯 MCP 对照与 MIP PR 档。功能结论仅适用于已验证范围。

## 核心流程（伪代码）

```text
# 主行与持久待补全工作同事务（仍为响应后的异步路径）
recordAudit(entry, expectedSources, resolutionOutcome, ...):
  beginAuditWrite()
  finalEntry = await ready                    # 既有响应后异步准备，不阻塞 MCP 响应
  finalEntry = attachCostDraft(finalEntry)
  tx = auditDb.transaction IMMEDIATE:
    accessLogId = insertOrReuseMainRow(finalEntry)      # 幂等：同 operationId 复用
    if reused: return existingId             # 不重置状态
    if resolutionOutcome == ERROR(code) or oversized:
      insertSourceState(accessLogId, status="failed", errorCode=fixedCode(code), count=0)
    else:
      bounded = boundExpectedSources(expectedSources)    # 有界；超限标 failed
      if bounded.count == 0:
        insertSourceState(accessLogId, status="completed", expectedCount=0)
      else:
        insertSourceState(accessLogId, status="pending",
                          expectedCount=bounded.count, expectedSources=bounded)
  tx.commit()
  reportMainCommitAndTrackSourceOutcome()
  signalBoundedDrain()                        # 非阻塞；不 await 来源完成

# 来源补全：单飞、有界、幂等
drainBoundedBatch():
  rows = loadPendingByStateIndex(limit=BATCH_LIMIT)     # 仅索引查询，不扫全表
  for each row (single-flight & concurrency cap):
    try:
      ledgerSeq = await resolveLedgerSeq()              # 沿用序号未知的不可证明语义
      tx = auditDb.transaction IMMEDIATE:
        current = reloadStateForUpdate(row.accessLogId)
        if current.status != "pending": continue        # 已被完成或失败
        for s in current.expectedSources:
          insertSourceIfAbsent(accessLogId, s, ledgerSeq=ledgerSeq)   # 按主行状态复核去重
        verifyExactPhysicalSet(accessLogId, current.expectedSources)
        markSourceState(accessLogId, status="completed",
                        writtenCount=current.expectedCount)
      tx.commit()
    catch err:
      markBoundedRetry(row, fixedErrorCode(err))        # 保持 pending 或 failed，可恢复
      scheduleBackoffBounded(row)

# A 测试等待
waitForOperationTerminal(requestId):
  deadline = now + WAIT_BUDGET                # 不改大原预算掩盖竞态
  loop until deadline:
    state = readStateByOperation(requestId)   # 读主行与来源终态
    if state is completed or failed: return state
    sleep(shortPoll)
  throw diagnostic(readStateByOperation(requestId), mainRowExists, counts, elapsed)
```

## 验收

| 编号 | 判据 | 证据类型 |
|---|---|---|
| SC-01 | 成功 `tools/call` 用例验证真实 JSON-RPC 成功、上游恰一次命中、主行 `outcome` 正确、来源精确集合匹配 | 单测 |
| SC-02 | 等待基于本次操作的持久终态；人为延迟来源写入超过原 300 ms 时最终通过，未提高超时阈值；零来源操作等同验证终态且无来源行 | 单测 + 延迟注入 |
| SC-03 | 超时输出独立诊断字段；清理前停止补全并等待在途写入，清理后无晚到写入；保留原失败记录 | 单测 + CR |
| SC-04 | 主行与待补全／预期来源同事务落盘；注入来源写入失败后主行仍在且待补全可恢复；主行不因来源失败回滚 | 单测 + 故障注入 |
| SC-05 | 来源集合与完成状态同事务原子写入；重启／重放幂等，无重复行、无部分集合冒充完成 | 单测 + 重启／重放 |
| SC-06 | 真实零来源、来源解析错误、待补全三态可区分；失败含固定脱敏错误码且可恢复；不泄露参数、SQL 或凭据 | 单测 + CR |
| SC-07 | 来源行使用独立 `ledger_seq`；as-of 快照不包含晚于该快照写入的来源；待补全／失败不投影为零来源 | 单测 |
| SC-08 | 旧库带默认值兼容打开且不触发全表回填；恢复／补全按索引有界执行，无全表扫描与无界任务 | 单测 + 迁移测试 |
| SC-09 | MCP 响应不因来源持久化新增同步等待；现有成功／失败／零来源审计行为兼容；diff 限代理审计与测试，未改 UI、鉴权、KTX、CI | 单测 + 回归 + CR |

## UAT

本条为非 WebUI 的代理审计修复，默认不测浏览器；[测试台](../qa/uat/INDEX.md) 按 AS-01–06 和关联 MIP PR 档记录结果。执行口径：

- 夹具档 `lean`，隔离副本或隔离 Docker 复用独立 named volume；真实入口为纯 MCP `tools/call`（`lucy_read_source` 成功与零来源路径），不依赖 WebUI 会话。
- Day-0 第一梯队先跑延迟注入复现（来源写入前延迟超过原固定窗口）与成功断言、零来源断言、超时诊断与清理顺序；再做旧库打开与重启恢复幂等检查。失败留档，不放宽阈值。
- 实施后重启容器验证待补全恢复；核对 `audit.sqlite` 与内部状态查询的终态、来源精确集合、as-of 与脱敏字段。
- 不在本条内修改或调度 CI；真实 CI 首败记录保留在评审材料中。

## 实施与验证记录

以独立表 `access_log_source_delivery` 持久化工作，主键指向 `access_log.id`，随父记录删除。主记录首次插入与状态建立同一事务，状态建立失败时整体回滚并报告写入故障。主事务提交后，来源写入的失败与重试独立，不修改主行事实列。旧库无状态记录表示未知。回退时保留新增表，旧程序不负责重试，恢复新程序后再核实积压。

按连接、库、来源、物理表、提取方法和置信度去重并核对精确集合。按到期时间及主键取最多 16 项，写入重试退避为 100、250 ms，第三次失败保留工作供重启。异常载荷和解析失败只保留固定错误码。调度或失败状态落盘连续失败时另行退避，三次熔断，后续新工作或重启可再唤醒。首次提交之前的进程退出仍遵循既有主审计边界。

审计主行与待补状态在异步投影 worker 的同一事务创建。补全和启动恢复在写事务内复核，局部零等待，退出时恢复连接原超时。SQLite BUSY 或 LOCKED 视为暂时争锁，按 50、100、200、400、800、1,000 ms 退避，封顶后按上限再调度。争锁不消耗业务失败次数。长时间持锁不保证完成时限，验收等待仍须限时并给出诊断。

[独立 CR](../reviews/2026-12-27-req0331-r4-cr.md) · [跑次](../qa/uat/suites/req0331-audit-sources/runs/2026-12-27-r4/report.md)

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:
- None（`pending`／`completed`／`failed` 为内部持久状态与测试字段，不作为用户可见文案；不新增界面术语。）
