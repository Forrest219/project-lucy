# REQ-0327 宿主写闸接入与停服核验

适用于 SC-03、SC-04、SC-06 和 TQ-04–07。此组件没有部署权限，也不设置路由、防火墙、调度或 Docker 参数。只允许在可信宿主执行。不要把宿主 SQLite 账本、套接字、观察者密钥或 Docker API 挂给 Lucy。

## 接入前提

宿主维护四类独立受控适配器，分别覆盖原网关、直连 HTTP、直连 MCP 和后台写入。所有写入者在分派前都必须领取票据，持久提交或已证实中止后才能登记终态。必须涵盖已经打开的长连接、延迟任务、配置文件写入、审计与外部写。任何旁路、未知写入源或匿名入口均须在首次维护前排除。管理旁路须受控、可审计，只放行合同核准的恢复检查。控制器另行核验维护通知、入口清单、探测结果及独立签名。

**旧版实机接入未证实。** 构建标记 6f59e66d6 的 scripts/runtime/docker-entrypoint.sh:1415–1448 在收到 TERM 后才让应用排空，并可能在 ACK 前直接退出。webui/server/runtime/process-drain.ts:142、312–314 的 DRAINING 不可逆。当前主干对应启动脚本第 1485–1519 行。两者均不能凭排空文件证明停机前已拦截直连和后台写入。不能用代理只读、SQLite 单库锁、健康探针或手写回执替代接入。缺少四路受控入口及可信观察者时，保持原服务，不发送 stop。

## 宿主进程

安装在冻结的受审宿主路径。依赖与 restore_guard.py 一致。运行账号独占本地 0700 目录，位于应用数据和候选构建之外。控制器和宿主适配器共享这一私有信任域，客户端不可透传请求参数到管理端。初始化仅在首次接入前执行一次。目录不存在、账本丢失或已存在均不得重新初始化以解除冻结。

```sh
python3 -B write_fence.py init --root "$FENCE_ROOT" --instance "$INSTANCE_SHA256"
python3 -B write_fence.py serve --root "$FENCE_ROOT" --instance "$INSTANCE_SHA256"
```

四个 Unix 套接字分别为 gateway.sock、direct-http.sock、direct-mcp.sock、background.sock。每个连接处理单行 UTF-8 JSON，含换行最多 1024 字节。下列示例只展示可信适配器协议，票据保存在受保护的任务账本中，不得回传最终用户或打印。

```python
from write_fence import request

admission_ticket = request(root, route, {"op": "begin"})["ticket"]
if admission_ticket is None:
    reject_maintenance_without_dispatch()
else:
    # 异常或断开导致结果未知时保持未决。不要在 finally 登记成功。
    outcome = dispatch_and_read_durable_outcome()
    if outcome in ("committed", "aborted"):
        request(root, route, {"op": "finish", "ticket": admission_ticket, "state": outcome})
```

请求超时、账本错误、套接字不可用、无有效票据一律禁止分派。已准入请求须先将票据与真实事务关联。进程死亡或响应丢失后，持久账本保留未决，不按时间自动解锁。服务收到 TERM 时关闭套接字。强杀后存在遗留套接字时拒绝顶替，须独立确认原进程已退出后由管理方处理。不可通过删除账本恢复。日常压缩旧终态历史尚未实现，监控磁盘容量。

## 主控与观察

- 使用 `Fence(root, instance, probe=probe)`。首次关闸前调用四路无副作用探测，核对开闸放行记录。probe(route, probe_id) 必须从真实入口发起约定的无副作用写入探测，由对应适配器通过 `request(root, route, {"op": "probe", "id": probe_id})` 返回 result，值为 accepted 或 fenced。探测永不分派业务。适配器只能接受独立观察者授权的此类探测。宿主控制器不得把直接调用套接字当成全入口实测。仅受信观察者能够证明无旁路、未分派和真实终态来源。
- 控制器持有 restore_guard 对应锁和维护锚点，先记录意图，再调用 `fence(policy, anchor)`。SQLite IMMEDIATE 事务在同一边界截取在途集合并停止发票。调用 `observe(policy, anchor)` 等待既有票据结算，默认最多轮询 5 秒，外部探测与 SQLite I/O 另受控制器总截止约束。每次使用新挑战，两个阶段都须在 TERM 前分别完成四路探测。direct-http 与 direct-mcp 均必须成功，合并到旧回执 direct，coverage 保留明细。
- 观察方通过 `verify_observation(policy, anchor, observation)` 独立复读同一账本，核对未重开、世代、锚点、探测关联、四路覆盖、终态与 30 秒有效期。停后不得补造停前探针。仅 stopped 场景可额外传入独立观察者从同一 boot、同一旧实例的 stopEvents 核验出的 `term_mono_ms`，探针必须在实际 TERM 前 30 秒内。账本持续冻结、180 秒锚点及独立签名回执的 30 秒期限不变。签名方还须独立证明当时覆盖全部入口和事务、当前无新写及兼容、外部依赖等其余事实。本模块不签发切换许可。
- `verify_stop` 仅核对受控 stop 当次容器的 Docker events、带时间戳日志、inspect 和运行实例列表。要求容器 TERM、父进程读到 ACK、同 PID 的子进程 inFlight=0 与 status=0、父进程回收、Docker 正常 die、零运行实例。容器可为 143，因脚本捕获 TERM 调用 shutdown 143，绝不以此单独判定成功。deadline、forcing、OOM、KILL、提前退出、事件缺失或预算超限均阻断。主控另行验证实际 argv、单调时钟和完整实例清单。日志与 inspect 含敏感信息，只在内存核验。
- 只有主控核对恢复或回退安全后方可 `reopen(policy)`。开闸后重新验证原入口写策略与业务读。任何未知结果保留现场，不自动重试或解锁。

本地测试运行 `python3 -B scripts/qa/daily/test_write_fence.py -v`。使用临时私有目录、实际 Unix 套接字和 SQLite 事务，停服日志、时钟及身份为合成输入。通过仅证明协议与负控，不代表真实宿主已接入。

## Lucy 写入中继及隔离测试（2026-12-27）

受信宿主上的 writer_relay.py 连接四个私有 Broker。只将独立的中继目录只读挂载给经审核的应用进程，绝不暴露父目录、原始 Broker、管理 API、密钥或账本。使用固定的只读程序和受信 Python 解释器，运行目录与父目录均须由宿主管理，禁止应用替换、改挂载或与其他实例共享。示例仅用于独立演练，现场仍缺全量覆盖和恢复证明。

```sh
python3 -B writer_relay.py --root "$FENCE_ROOT" --instance "$INSTANCE_SHA256" \
  --directory /run/lucy-daily-writer --uid "$LUCY_HOST_UID"
```

- 独立中继目录启动前须为空。不同 UID 时要求中继服务持有 0711 目录及切换 socket 属主所需权限。同 UID 时允许 0700，仅适合隔离演练或额外有命名空间和挂载隔离的受信环境。四个 socket 模式 0600，归应用映射到宿主的专用 UID 所有。不得与非受信程序共用该身份。重启前须独立核对陈旧 socket 和未决事务，不自动删除或补写。
- 每个中继连接处理一条不超过 1024 字节的 JSON。采用 Linux SO_PEERCRED 校验 UID，路由由监听端确定，实例由宿主注入。check 仅供分派前快速拒绝，返回 open，不能代替逐事务 begin。finish 仅接受原路由、一次性票据和明确终态。中继拒绝 probe、管理指令、实例覆盖和多余字段。宿主 Broker 仍为最终裁决者。失联可能留下未决记录，不重试写入、不按超时自动结算。
- 应用设置 LUCY_DAILY_WRITER_DIR 为容器内该目录的绝对路径，LUCY_DAILY_GATEWAY_PEER 为独享、可验证的网关直连 IPv4 地址。禁止在共享地址转换、原始来源不可区分或转发头可伪造对端身份的拓扑中启用。两个变量均缺省时维持现有行为。不能单独启用任一项。
- 此次接入限受测事务。入口 check 之后仍有并发关闸的可能，必须靠每个持久写点的 begin 拒绝新写。对其他存储、长连接、延迟任务、外部效果及启动迁移仍须逐项提供终态及无旁路证明。四个 socket、成功交易或合成探针均不能证明整站可停机。生产环境未开放挑战入口，中继不代答可信观察者。

## 6B 关闸期只读准入与启动迁移租约（2026-12-28）

- `{"op":"read"}` 返回 `{"read": true|false}`。开闸恒为 true；关闸时仅当 `policy.minimumReadAllowlist` 非空才为 true，且只表示允许受控只读最小检查，**不**写入 `writes` / `probes`，不改变水位，也不能代替 begin。关闸只读请求不得产生持久写或外部副作用；应用收到 true 后以只读上下文处理，任何持久写一律 503。
- 关闸只读 HTTP 响应带 `x-lucy-read-only-probe: omitted` 标记：应用跳过 access log 写入（MCP 只读路径不写 ingress/audit/trace），不伪造成功审计记录。
- `{"op":"migrate","manifest":<sha256>}` 仅允许经 `background.sock` 在关闸期发起，且 manifest 命中 `policy.requiredMigrationManifests`；同一 epoch 只允许一个未完成租约，重复请求返回 `{"lease": null}`，不抢占、不自动复用。成功返回一次性 `LEASE`（64 hex）；账本只存其 SHA-256、epoch、host bootId、manifest、started。
- `{"op":"migrate-finish","lease":<hash>,"state":"completed|failed","digest":<sha256>}` 仅接受原路由、原租约与明确终态；gate 必须仍关闭。`reopen(policy)` 额外核对：该 epoch 无 pending 租约，且 `policy.requiredMigrationManifests` 每项都有 completed 终态（finished ≥ 关闸锚点）；策略清单漂移、缺失、失败或 boot 变化均阻断。不按超时自动结算或解锁。
- 应用在租约窗口内完成启动初始化与监听前的 `onReady` 写入；若租约结算失败则关闭已监听套接字并 fail-closed。`observe` 仍只结算写票据，不计只读请求或迁移租约。
- 中继 `frame()` 仅新增放行上述 `read`、`migrate`、`migrate-finish` 精确字段集合；仍拒绝 probe、管理指令、实例覆盖与多余字段。
- 规范清单：`scripts/qa/daily/read-allowlist.json` 与 `webui/server/runtime/daily-read-allowlist.json` 必须逐字节等价（契约测试校验），`scripts/qa/daily/migration-manifest.json` 记录迁移 steps 及其 `sha256`（= sha256(steps 以 LF 拼接)），宿主 `policy.requiredMigrationManifests` 固定该摘要。

隔离环境在仓库根执行 `python3 -B -m unittest discover -s scripts/qa/daily`。在 webui 执行 `LUCY_TEST_DAILY_INTEGRATION=1 npm test -- server/__tests__/req0327-daily-writer.test.ts` 可联测真实业务处理函数和临时宿主进程。需受信 Python 环境具备上述依赖。Mac 的时钟与 HTTP 对端是夹具，Linux 另测真实回环地址，测试中控制面的探针不作为站点证明。
