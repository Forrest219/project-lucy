# 角色权限保存期间的主路径可用性与自愈归因 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 角色权限保存期间的主路径可用性与自愈归因 |
| 文档类型 / 版本 | 功能合同／**v1.0**（终稿已确权） |
| 日期 / 目标版本 | 2026-11-30／— |
| 功能编号 / 优先级 | REQ-0141／P0 建议，不入既有核心分母 |
| 台账号 | 无 |
| 阶段 | S5.func |
| 状态 | S5.func｜v1.1。终稿已确权；开发授权已获得（委托人 2026-11-30）。四项参数已按冻结记录（docs/reviews/2026-12-01-req0141-param-freeze-record.md）与委托人 2026-12-01 确认落定。功能合同收口：SC-01–SC-06 全部挂证关闭（收口记录 docs/reviews/2026-12-01-req0141-s5-closure.md；UAT 证据 RSR-R0 重校＋RSR-01～06，见测试台）。≠ 可上线 |
| 需求来源 | [REQ-0141 需求正文](../backlog/entries/REQ-0141-role-save-resilience.md) |
| 配对计划 | [Plan](../plans/lucy-20261130-role-save-resilience-plan.md) |
| 测试台 | [UAT-SUITE-ROLE-SAVE-RESILIENCE](../qa/uat/suites/role-save-resilience/suite.md) · [INDEX](../qa/uat/INDEX.md) |

### Changelog

| 版本 | 变更 |
|---|---|
| v0.1 | 2026-11-30 草案。需求已入池；未获终稿确权与开发授权。 |
| v1.0 | 2026-11-30 终稿确权并获得开发授权（S1→S3）。委托人明示「授权 REQ-0141」。四项未冻结参数不随本版改成验收阈值。 |
| v1.1 | 2026-12-01 功能合同收口（S3→S5）。SC-01–SC-06 全部挂证：RSR-R0 重校 PASS、RSR-01 自然复现＋确定性反例 PASS、RSR-02 三子臂 PASS、RSR-03（既有）臂 1/3 PASS＋臂 2 越窗语义由单测受控时钟覆盖、RSR-04 双臂 PASS、RSR-05 四 Phase PASS、RSR-06 PASS。收口记录 docs/reviews/2026-12-01-req0141-s5-closure.md；finding F-R1-1（保存窗口授权屏障瞬时误拒，间歇性）随收口记录登记为后续观察项。 |

## 闭口层级

- 层级：功能合同
- 本条承诺：角色工具权限变更期间，Lucy 保持仍有授权的业务入口可用、只对已确认的故障范围执行自愈，并提供可回查的保存和恢复证据。
- 本条出口：SC-01–SC-06。以角色提交、展示快照、独立健康观测和恢复记录的接口与进程内断言打假。
- 不在本条出口：发布组合整体验证、生产拓扑、原事故换进程原因的追认、一般化多实例高可用。
- 上线关系：本条收口不表示可上线。
- 收口范围（S5）：本文件功能合同与 SC-01–SC-06，验证面＝隔离 Docker 栈（候选 `lucy-rsr-uat`、事故 `lucy-rsr-incident`）上的 UAT-SUITE-ROLE-SAVE-RESILIENCE 全部必做用例（RSR-R0 重校＋RSR-01～06）。不在收口范围：发布组合整体验证、生产拓扑、0.35.0 可上线判定。

## 事故证据与待证事项

| 观测 | 草案中的用法 |
|---|---|
| 17:01–17:02，问数方报告三个辅助工具被拒。首次反馈早于 17:29 的外部采样。 | 回放时构造一个可确证的工具级拒绝，并另验已授权事实查询。现场原始拒绝码与 API 载荷未取得，保留其不确定性。 |
| 18:52，角色权限列表返回 HTTP 503 `DISPLAY_SNAPSHOT_BUSY`，4,743 ms。同窗 `metadata_overdue` 与 `build_wait_timeout` 都增加。 | 冻结角色请求单独取证。累计计数与 `permissions` 总耗时只能提供线索，验收分开记录核验与构建。 |
| 18:05、18:19，外部样本同时看到 Lucy `readyz` 的 `stuck` 和 MCP 重载拒绝，此后出现网关 503。19:47 左右进程更替，当前健康接口无法回取旧事件。 | 做本地调度迟到与真实 KTX 不可达的受控对照。现场首次阻塞、旧重载发起者和进程更替原因仍待证。 |

## 范围与依赖

| 范围 | 合同分工 |
|---|---|
| 角色工具权限提交、核对结果与 API 补写 | 复用 [P1-59 对象版本与回执](lucy-20261119-roles-agent-concurrent-edit-spec.md)。本条约束同一操作的单次提交、并发不重复发布，以及无回执时的可确认路径。 |
| 展示与目录工作 | 复用 [P1-75 展示状态](lucy-20261123-interactive-read-resilience-spec.md#251-a-类处置只读展示的四种-200-状态) 与 [REQ-0132 双代次和目录 I/O](lucy-20261130-write-window-zero-503-and-io-relief-spec.md)。新增约束聚焦角色工具权限提交的目录复用和路径分段。 |
| 探针与恢复 | 在 [P1-81 自愈](lucy-20261124-stuck-state-self-healing-spec.md) 上增加本地迟到分类与确认规则。KTX 后台探针保留单飞。有现时合法业务成交证据时，不允许旧探针失败触发重载。 |
| 其他性能与部署事项 | [REQ-0131](lucy-20261130-large-catalog-role-config-ui-perf-spec.md) 负责角色页的大目录 UI 性能，[REQ-0133](lucy-20261130-cold-start-catalog-tail-and-trace-purge-spec.md) 负责冷启动、目录长尾与追踪清理。保持单实例合同，使用 Lucy 代理及现有监管进程。 |

## 功能合同

1. **保存及重试。** 治理方期望的工具增量保留既有表范围、连接和行级策略。沿用对象版本、预览确认与操作 ID 合同。等待页面回执超时时，先用操作 ID 查询状态。同 ID 同语义补写复用已确认结果，处理中可返回现有等待／冲突语义。同 ID 不同语义与独立过期版本明确冲突。HTTP 客户端取消不等于发布取消。只有策略切换、确认和终态已完成才允许回执成功。既有 API 提交完整 `allow` 的语义仍按原合同。
2. **发布与展示解耦。** 纯工具授权变更、且已核验的目录版本一致时，复用目录映射。编译受影响对象，必要的保守全量重编译走单飞与有界资源，在启用前核对配置版本、目录版本与策略输入。合并前产生的新外部目录变化必须阻止过期候选发布。展示在安全条件下走现有 `fresh`／`grace`／`stale`／`pending`。若构建结束时核验已逾期，仍安全的结果可保存供降级读取，直到核验成功才可按 `fresh` 服务。watcher 失去可靠覆盖时应触发有界重新核验。权限预览、编辑底稿与 MCP 以各自现行授权合同为准，撤权与在途读取的竞态沿用现行授权屏障。
3. **故障确认。** 记录探针预定执行时间、实际启动时间、RPC 阶段和响应处理时间。当本地调度迟到或探针过期使证据不可信时，记录本地拥塞或待确认，立即降低或合并低优先级后台工作。一次短探针的超时、缺失或过期不记入 KTX 故障确认连续窗。确认观察应由独立于 WebUI 事件循环的 Lucy 监管路径执行，以受限速的只读上游探测、最近实际查询证据或明确子进程状态区分 KTX 故障与本地拥塞。不得采集业务参数。
4. **有限恢复。** 可确认的 KTX 持续故障按既有观察窗和恢复预算进入原位恢复，超过恢复预算时保留排空、进程替换和断路器。展示局部阻塞优先恢复对应核验任务，保留同代次且仍可安全展示的槽位。实例持续无法服务时保留真实的就绪失败和监管恢复。仅由本地拥塞导致的缺测不触发 KTX 重载、MCP 准入暂停或整实例摘流。恢复确认需要回到有效就绪并取得合法查询结果，迟到的健康成功不能抹掉仍在发生的业务失败。
5. **持久诊断。** 复用 Lucy 已有诊断和审计读面，新增管理员可读的有界持久事件。按时间、进程运行标识、请求／操作／重载 ID 关联事件，保留角色请求的失败原因及核验、编译、提交三段耗时，记录重载来源、结果、故障域与判定证据。草案保留窗口为 24 小时，容量上限为 10,000 条或 8 MiB，先到上限即轮换，单元验证写失败与截断。非管理员只能读取现行公开健康摘要。诊断持久化使用有界异步写入，失败告警且不挡业务。事件仅含状态、计时和关联标识，无 Token、请求体、SQL 或业务行。

## 核心流程（伪代码）

```text
save_role(preview, operation_id):
  check_current_authority()
  if operation_id matches recorded intent: return recorded status or terminal receipt
  claim existing publish window
  verify version, confirmation and unchanged protected configuration
  reuse verified catalog for same catalog version, otherwise revalidate catalog
  compile candidate with bounded work, re-check versions before atomic activation
  commit terminal receipt, enforce revocation, invalidate affected display views
  on failure: use existing rollback or recovery-required contract

observe_and_recover():
  read local scheduling samples, actual business evidence and independent upstream result
  if recent evidence proves KTX serves requests: clear upstream failure streak
  else if upstream result is missing, stale or not independently confirmed:
    record uncertainty and resample within a bounded window
    reduce background load when local delivery is late
  else if independent evidence confirms continuous upstream failure:
    let existing watchdog open one scoped runtime recovery
  if only display reconciliation lags: recover that task and serve safe display state
  if local readiness or confirmed scoped recovery exceeds existing recovery budget:
    apply existing instance-level rules using independent liveness evidence
  append causal diagnostic record asynchronously
```

## 验收

| 编号 | 功能断言 | 对应 UAT |
|---|---|---|
| SC-01 | 超时后核对、同操作补写、过期版本和不同载荷冲突均可判别。同一变更至多一个实际提交，表范围与行级策略等未编辑项保持等价。 | RSR-02 |
| SC-02 | 同目录版本角色工具变更复用已核验的数据源映射，编译与背景核验可分段取证。目录变化或失败触发重核验或回滚。 | RSR-01、02、03 |
| SC-03 | 短暂本地调度迟到时无 KTX 重载、无整实例摘流。已提交安全展示可继续使用，无可用快照时诚实等待。 | RSR-02、03 |
| SC-04 | 真实上游持续不可达触发受控原位恢复，状态和恢复结果与事实一致。未恢复时保留现有升级路径与断路器。 | RSR-04 |
| SC-05 | 同窗授权查询得到预期事实行，撤权与未授权连表依旧被拒，展示降级不参与运行时授权。 | RSR-02、05 |
| SC-06 | 管理员可用请求和进程 ID 还原失败与恢复，同一卷更替进程后仍可查询上一进程的事件。非管理员无法读取详细记录。 | RSR-06 |

## 受影响画像

| 画像 | 变更前 | 变更后 | 判定 | 依据 |
|---|---|---|---|---|
| 问数方 | 授权变更与单进程拥塞可能中断合法问数 | 已授权同窗查询保持可用，真正故障后恢复成交 | ↑ | SC-03、04、05 |
| 治理方 | 页面慢时难以确认首次保存结果，补写可能冲突 | 可核对终态并安全补写，列表状态诚实可见 | ↑ | SC-01、02、03 |
| 运维方 | 重启后健康接口丢失历史逐条原因 | 可以关联重载、慢阶段和前一进程事件 | ↑ | SC-04、06 |
| 管理层 | 不操作角色保存和自愈诊断 | 业务统计口径与授权维度保持一致 | ＝ | SC-05 |

## Terminology Compliance

This feature follows [webui/docs/00-product-terminology-standard.md](../../webui/docs/00-product-terminology-standard.md).

New terms: 无新增产品可见术语。沿用「角色权限」「允许的 MCP 工具」「确认权限变更」「配置审计」与既有保存结果、展示状态文案。

## 交互合同豁免

- 原因：不改变用户可见 WebUI 表面，事故修复在服务端，既有页面继续消费现有保存回执及展示状态。
- 不改变：角色编辑、权限确认、列表重试的控件、入口、布局与文案。前台浏览器仍验现有用户旅程和计时。

## 授权后仍须冻结的参数

下列数值仍是草案参数。开发授权不把它们收成验收阈值；写进断言或注入器默认值之前，先在本 Spec 留一条冻结记录。

- 工作区已有事件驱动新鲜窗对齐、慢构建保留及后台探针预算扩展／单飞，可作为候选增量。须对照 P1-75 的 `grace` 与持续降级合同验证 630 秒新鲜窗、750／810 秒宽限值和 watcher 失效边界，并复核逾期构建的返回路径确实带降级标识。
- 2026-11-30 工作区复核中，展示快照／后台探针单测 72 项通过。两组集成测试 21 项通过、1 项出现现有 `write_pending` 用例期望 503 而工作区返回 200 的分歧。按 REQ-0132 合同补验响应头、无已提交快照时的等待体、授权不泄漏与释放后恢复，HTTP 状态单项不足以判定。上述为开发验证，UAT 判定见测试台。
- 冻结独立上游确认的数据源与回执关联字段，核对观察窗与 P1-81 的兼容性。
- 在改前基线校准压力与计时阈值，确认 SC-03 不误伤 SC-04 的真故障恢复。
- 确认诊断读面与既有管理员授权复用方式以及持久环的容量。诊断字段、时序阈值和优先级为草案参数。
