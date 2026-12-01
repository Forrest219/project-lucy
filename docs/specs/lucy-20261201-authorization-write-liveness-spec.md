# 授权写入不拖死进程

| 元数据 | 内容 |
|---|---|
| 文档名称 | 授权写入不拖死进程 |
| 文档类型 | Spec |
| 版本 | v0.2 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Grok 4.7 |
| 委托人 | xingchen |
| 基于材料 | 2026-11-30 客户现场角色授权事故；[REQ-0141](../backlog/entries/REQ-0141-role-save-resilience.md) v1.0；[2026-12-01 错题](../lessons/2026-12-01-lean-uat-missed-scale-process-stall.md)；2026-11-23 规模档基线；本草案 v0.1 的架构审阅 |
| 适用范围 | 修订草案，供继续评审。功能合同。不授权改运行代码，不代表可上线 |
| 输出位置 | docs/specs/lucy-20261201-authorization-write-liveness-spec.md |
| 稳定 ID | REQ-0143 |
| 阶段 | S1 |
| 状态 | S1｜v0.2 修订草案。终稿未确权。未获开发授权。≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |
| 授权边界 | 本修订只落盘接受继续评审。终稿确权与开发授权都未发生。未授权前禁止改运行代码 |

## 修订记录

v0.2 撤销 v0.1 里四处不能授权的写法：

- 可让出的本地拥塞不再提议走进程内看门狗原位恢复。该写法与 REQ-0141 功能合同第 4 条相反，也救不了同步死锁。
- 重叠保存不再写成无界等待到对方结束。等待耗尽改为 409。安全失败关闭的 503 保留。
- `EXECUTION_RUNTIME_RELOADING` 不再写成「本地编译的返回值」。它只在 KTX 重载窗打开时由准入返回。
- 同一次提交必须按角色复用编译结果。只在源扫描里切片，不去重，总耗时仍然随 Agent 数线性拉长。

交互六问已按合同文本自评。自评通过不等于浏览器验证，Plan 的证据仍是未执行。

## 与已有合同的边界

[REQ-0141](../specs/lucy-20261130-role-save-resilience-spec.md) 功能合同第 4 条保持原文：仅由本地拥塞导致的缺测不触发 KTX 重载、MCP 准入暂停或整实例摘流。第 3 条已经要求确认观察走独立于 WebUI 事件循环的监管路径。第 5 条的诊断存储与保留期原样复用。本条不修订这三句。

事故里的执行引擎正在重载，是「编译占住事件循环，探针缺测，看门狗打开了重载窗」的连锁。重载码只由 `admitMcpProcessWork` 在重载窗打开时返回。本条禁止本地编译去打开这个窗，不把这个错误码改到编译函数上。

REQ-0117 的发布协调裁定（`maxWaiters=1`、等待预算 15 秒、`Retry-After` 5 秒）对授权写入保留前两项和重试提示。窄修订只有一句：授权写入在等待耗尽、且调用方没有取得发布槽时，返回 409，不再返回 `PUBLISH_COORDINATOR_BUSY` 的 503。其他发布种类不改。`ACCESS_RECOVERY_REQUIRED` 与 `SECURITY_STORE_UNAVAILABLE` 继续失败关闭并返回 503。展示对账失败的既有 503 不在本条改写。

## 背景

给一个绑定了大量 Agent 的角色增补表或工具时，`commitEffectivePolicyUnlocked` 对每个受影响用户调用 `resolveEffectivePermissions`，每个用户又把同一个宽角色 `compileRole` 一遍。500 个用户就是 500 次全量选择器匹配和源扫描。事件循环在这一段里让不出探针和问数。

连接列表走 `getSourcesDisplaySnapshot`，键是 `sources`，与角色列表、Agent 列表共用展示快照的构建和对账。角色写入使这一代展示失效时，连接页会一起等待。这是它被拖慢的原因，不是连接页自己又编译了一遍角色。

## 闭口层级

- 层级：功能合同
- 本条承诺：规模档上，正常授权写入让页面有界等待、增补期间已授权问数继续成交、撤权从受理起失败关闭，可让出的拥塞不触发重载，假死由监管路径处理，诊断可回查。
- 本条出口：SC-01 至 SC-06 在测试台有跑次，且没有把 503 后重试成功记成通过。
- 不在本条出口：客户现场升级、Helm 或 Kubernetes 交付、REQ-0141 第 4 条与第 5 条的改写、其他发布种类的忙返回、对账失败 503、历史 UAT 改判、导航改版。
- 上线关系：本条收口不表示可上线。

## 受影响画像

> 事实源：[docs/governance/user-personas.md](../governance/user-personas.md)。4 画像逐行判定。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 宽角色被重复编译时，已授权问数被堵住；连锁重载时收到执行引擎正在重载 | 增补期间用上一份策略成交；撤权从受理起被拒；冷启动得到可重试结果 | ↑ | SC-03、SC-04 | — |
| P2 治理方 | 列表以快照忙的 503 结束；重叠保存可能拿到别人的结果或无界卡住 | 已有列表时看到正在生效；自己的操作可查询；别人占槽时得到 409 | ↑ | SC-01、SC-02 | — |
| P3 运维方 | 进程内看门狗既跑不到同步死锁，又可能把本地拥塞重载成问数拒绝 | 可让出的拥塞不重载；假死由监管路径替换；诊断沿用现有文件 | ↑ | SC-05 | — |
| P4 管理层 | 连接概览因共用展示队列呈现不可用 | 已有上一份内容时显示正在生效，并在收敛上限内回到新范围 | ↑ | SC-01、SC-02 | — |

没有 `↓`。约束加上之后，合法的增补问数、列表读和监管恢复仍有逃生。撤权从受理起失败关闭，这是收紧危险窗口，不是把合法问数变成不可用。

## 第一性原理

| 新约束 | 合法用户的逃生 |
|---|---|
| 正常授权写和三类列表读不再因快照忙或短阻塞以 503 结束 | 已有列表保持可见并标明正在生效。同一操作查询自己的状态。占不到槽得到 409。安全账本不可用和待恢复仍是 503 |
| 同一角色在一次提交里只编译一次，切片不大于 100 毫秒 | 增补继续用上一份策略回答问数。没有旧策略时，探针预算内等不到就返回可重试的 `policy_lazy_compiling` |
| 可让出的本地拥塞不打开重载窗 | 问数不被执行引擎正在重载拒绝。真正的进程假死由独立监管路径替换进程，替换后已授权问数成交 |

## 冻结参数

| 参数 | 冻结值 | 用途 |
|---|---|---|
| 外部探针预算 | 1500 毫秒 | 沿用现有问数探针预算。只判断探针是否还能被调度到 |
| 编译切片上限 | 100 毫秒 | 单段 `compileRole` 或单段用户合并必须让出。与探针预算分开，避免 1300 毫秒的切片打满探针 |
| 发布等待 | `maxWaiters=1`，预算 15 秒，`Retry-After` 5 秒 | 沿用 REQ-0117。耗尽后的状态码按本条改为 409 |
| 写入收敛上限 | 60 秒 | 规模夹具上，从授权写入受理到列表展示新范围。超过则失败。正在生效不得停在这个上限之外 |
| 诊断触发 | 单段超过 100 毫秒，或本次编译总耗时达到 500 毫秒 | 取消「至少 8 个用户才记录」。500 到 1500 毫秒的编译仍要留下日志 |
| 诊断存储 | `.ktx-ui/causal-diagnostics.jsonl` | 沿用 REQ-0141：保留 24 小时，10,000 条或 8 MiB 先到先轮换。进程更替后管理员可读。不另建存储 |

## 范围与非目标

范围是角色或 Agent 的授权写入，以及这次写入期间的角色列表、Agent 列表、连接列表（`sources` 展示快照）、已授权问数、探针和监管恢复。

非目标：

- 不改写 REQ-0141 第 3、4、5 条。
- 不改其他发布种类的忙返回，不改安全失败关闭 503，不改展示对账失败 503。
- 不在本条拆域锁。REQ-0134 仍拥有那个设计。
- 不修改 KTX 源码。上游真故障仍按 REQ-0141 第 4 条恢复。
- 不改导航，不新增页面，不新增页头按钮。
- 不把客户现场 `f5f2eb95` 说成已修复。
- 不改判历史 UAT。
- 工作区里按用户让出的切片仍是候选，不是出口。见「候选切片」。

## 验收标准

规模夹具下限与 2026-11-23 规模档同形：至少 500 个 Agent，其中至少一个角色被这批 Agent 引用，至少 1400 张已启用表。已有更严的 `target-3m` 时用更严的。lean 不能用来主张通过。

| 编号 | 标准 | 测试台 |
|---|---|---|
| SC-01 | 只增补工具或只增补表期间，角色列表、Agent 列表、连接列表的读不因 `DISPLAY_SNAPSHOT_BUSY` 返回 503。同一操作 ID 只返回该操作自己的状态。另一份不同写入占着发布槽时，有界等待后返回 409 与 5 秒 `Retry-After`，不返回对方结果，不返回 `PUBLISH_COORDINATOR_BUSY`。`ACCESS_RECOVERY_REQUIRED` 与 `SECURITY_STORE_UNAVAILABLE` 仍是 503 | AWL-01、AWL-02 |
| SC-02 | 已有上一份列表，且响应带写入生效信号时，前台保持该列表并显示正在生效。信号是在既有 `grace` 或 `stale` 正文之上附加 `X-Lucy-Display-Write: in-effect` 与正文 `display.write.operationId`。没有上一份快照时仍走既有 `pending`（200，无业务数据），页面显示正在加载，不伪装成旧列表。首访无缓存、断网、鉴权失败、进程不可用时，面板内写明原因，并用该页既有重试。从受理到列表展示新范围不超过 60 秒。浏览器耗时与接口耗时分列 | AWL-01 |
| SC-03 | 增补编译期间，已有策略的已授权问数返回事实行，且没有打开 KTX 重载窗，因此不会因本地编译收到 `EXECUTION_RUNTIME_RELOADING`。撤权或收窄从该写入被受理起，被收窄的主体与对象失败关闭；原子切换完成后再次查询仍被拒。展示降级不参与这次授权判定 | AWL-03、AWL-07 |
| SC-04 | 同一次提交对同一 `roleId` 与同一输入摘要只调用一次 `compileRole`，其余用户复用该结果。这一次编译按不大于 100 毫秒的切片让出。没有上一份策略时，并发问数不再集体堵在整轮 `commitEffectivePolicy` 上；探针预算内未编译完的问数得到 `policy_lazy_compiling`。该结果可重试，不是无权限，也不是 HTTP 503 | AWL-04 |
| SC-05 | 超过切片上限或编译总耗时达到 500 毫秒时写入现有因果诊断，不受人数门槛限制。可让出的本地编译不触发 KTX 重载、MCP 准入暂停或整实例摘流。进程假死由独立于主事件循环的监管路径替换进程，替换后已授权问数成交，更替前诊断仍可回查。断路器打满时留下可见说明和诊断，不静默空转。正常的规模档写入本身不引起进程替换 | AWL-05 |
| SC-06 | 本套件只在规模档上通过。任一 503 之后重试成功，整次记失败。安全失败关闭用例里预期的 503 写在用例前置里，不从这条否决里豁免其他 503。lean 上的通过不计。本条不改写历史跑次 | AWL-06 |

## 核心流程（伪代码）

```text
onAuthorizationWrite(change, operationId):
  if operationId is already known:
    return that operation's own status
  if the publish slot is held by a different write:
    wait at most one waiter and at most the 15s budget
    if this write still has not acquired the slot:
      return 409 and Retry-After 5s
      do not return the other write's result
      do not return 503 for this exhaustion
  if the security store is unavailable or access recovery is required:
    return the existing fail-closed 503
  admit the operation
  if the change revokes or narrows:
    fail closed for the revoked subject and object from this admission
  compile:
    for each distinct roleId and input digest in this commit:
      compileRole once, in slices of at most 100ms, yielding a macrotask
      reuse that result for every user who references the role
    if a slice exceeds 100ms or this commit's compile time reaches 500ms:
      append one causal diagnostic to the existing jsonl
  queries while this commit is in flight:
    if a previous policy exists and the query is not revoked:
      answer from that policy
    if no previous policy exists:
      wait at most the 1500ms probe budget
      otherwise return retryable policy_lazy_compiling
      do not block every query on the whole commit
    do not open a KTX reload window
  on atomic switch:
    later queries use the new policy
    a revoked query is still denied

display read of role-list, agent list, or sources:
  if a committed snapshot exists and this operation is not yet reflected:
    return 200 with those rows, grace or stale, plus the in-effect write signal
  if no snapshot exists:
    return the existing 200 pending without business data
  do not return DISPLAY_SNAPSHOT_BUSY
  a security fail-closed 503 and a reconciliation-failed 503 stay on their own contracts

if the main event loop is not yielding and the independent supervisor sees the instance down:
  replace the process under the existing breaker
  do not open a KTX reload window for this replacement
  after the new process is up, an authorized query succeeds
  the previous diagnostic file remains readable
  if the breaker is exhausted:
    record the cap and a visible reason
```

## 候选切片

当前工作区的未提交切片按用户让出，并在至少 8 个用户或至少 500 毫秒时写 `policy_compile`。它不满足本条：同一宽角色仍按用户重复编译，切片上限不是 100 毫秒，冷启动仍会把问数堵在整轮提交上，发布耗尽仍是 503，诊断仍有人数门槛。

本修订不把这段切片算进出口。终稿未确权、未获开发授权之前，不继续改运行代码。

## 交互合同

- 路由：/admin/roles、/admin/agents、/connections
- 基准页：/admin/agents
- 一件事：授权写入期间，已有列表的三个页面保持该列表并显示正在生效，直到新范围出现
- 状态：首访：有上一份列表则显示它，没有则显示正在加载或面板内原因，不把空列表伪装成旧数据；空：不适用：本条不改变没有数据时的既有空态；加载：已有上一份列表且响应标明写入仍在生效时，主列表保持上一份内容并写明正在生效；错误：没有上一份列表、断网、鉴权失败或进程不可用时，面板内写明原因，并用该页既有重试；0 条：不适用：本条不改变零条的含义；成功：生效后主列表显示新的授权范围；部分：不适用：本条不引入部分成功
- 主动作：不新增 primary。不做新的页头按钮。保存仍用各页既有主按钮。错误态重试用该页既有重试
- 决定信息：正在生效时能看见这句话和仍未完成的操作。内容被截断时仍能看见这一句。409 时能看见可以重试
- 术语：本条新增「正在生效」。角色、Agent、连接已登记
- 台账：无新台账
- 状态维度：正在生效、正在加载、面板内错误、冲突分开呈现。同一状态维度不得互相否定

## 元素清单

- E1｜/admin/roles｜首访｜主列表｜有上一份则显示它，没有则显示正在加载或面板内原因
- E2｜/admin/roles｜加载｜主列表｜仅在已有上一份列表且响应标明写入仍在生效时，保持该列表并写明正在生效
- E3｜/admin/roles｜错误｜主列表面板｜没有可展示列表、断网、鉴权失败或进程不可用时写明原因，并用该页既有重试
- E4｜/admin/roles｜成功｜主列表｜显示新的授权范围
- E5｜/admin/roles｜主动作｜页头｜不新增主按钮，不做新按钮
- E6｜/admin/roles｜决定信息｜主列表｜能看见正在生效和尚未完成的操作，冲突时能看见可以重试
- E7｜/admin/agents｜首访｜主列表｜有上一份则显示它，没有则显示正在加载或面板内原因
- E8｜/admin/agents｜加载｜主列表｜仅在已有上一份列表且响应标明写入仍在生效时，保持该列表并写明正在生效
- E9｜/admin/agents｜错误｜主列表面板｜没有可展示列表、断网、鉴权失败或进程不可用时写明原因，并用该页既有重试
- E10｜/admin/agents｜成功｜主列表｜显示新的授权范围
- E11｜/admin/agents｜主动作｜页头｜不新增主按钮，不做新按钮
- E12｜/admin/agents｜决定信息｜主列表｜能看见正在生效和尚未完成的操作，冲突时能看见可以重试
- E13｜/connections｜首访｜主列表｜有上一份则显示它，没有则显示正在加载或面板内原因
- E14｜/connections｜加载｜主列表｜仅在已有上一份列表且响应标明写入仍在生效时，保持该列表并写明正在生效
- E15｜/connections｜错误｜主列表面板｜没有可展示列表、断网、鉴权失败或进程不可用时写明原因，并用该页既有重试
- E16｜/connections｜成功｜主列表｜显示新的授权范围
- E17｜/connections｜主动作｜页头｜不新增主按钮，不做新按钮
- E18｜/connections｜决定信息｜主列表｜能看见正在生效和尚未完成的操作，冲突时能看见可以重试

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## Terminology Compliance

This feature follows [webui/docs/00-product-terminology-standard.md](../../webui/docs/00-product-terminology-standard.md).

New terms: 「正在生效」。已有上一份列表，且响应对应的授权写入尚未反映到这一代展示时，角色列表、Agent 列表和连接列表用来说明仍在等待的状态。它不是错误，不是服务不可用，也不是没有上一份数据时的正在加载。

## 评审结论

v0.1 文末四个问题按审阅收成合同，不再悬挂：

1. 版本冲突和占不到发布槽都返回 409。同一操作 ID 只返回自己的状态。`ACCESS_RECOVERY_REQUIRED` 与 `SECURITY_STORE_UNAVAILABLE` 继续 503。
2. 1500 毫秒只冻结为外部探针预算。编译切片上限另冻为 100 毫秒。
3. 事件循环还能让出时，不触发 KTX 重载。进程假死交给独立监管路径。进程内看门狗不承担同步死锁的检测。断路器打满的可见说明归 AWL-05。
4. 诊断直接复用 `.ktx-ui/causal-diagnostics.jsonl` 的 24 小时、10,000 条或 8 MiB 轮换。触发改为切片超限或总编译达到 500 毫秒。
