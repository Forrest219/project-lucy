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
