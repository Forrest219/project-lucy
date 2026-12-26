# REQ-0310 · 隔离 lean 故障注入

2026-12-27 · [用例](../../cases.md) RS-05、06、08、09 本机子集。仅故障臂，不计 RS-07 或 RS-11 正向窗口，不抵扣规模、正式 MIP 和发布取证。所有时间戳为 UTC，原始凭据、SQL、返回行、未过滤日志及诊断包不归档。

## 运行条件

- 运行提交 `7b77db53f407f046a04ec12ec0b91cf9d77f8e64`，本地 arm64 镜像 `sha256:2a573a40601396dd66b37f588f1f2d7ae58fb8c44c0d739ce64ca1163932cf3d`。#260 的测试基线为 `47c6794f9`。无产品代码修改。
- SQLite demo Compose 独立项目 `rslean1227`，仅回环 WebUI 19431、MCP 19432。正式重试逐臂 2 CPU、4 GiB，独立空卷初始化，两臂使用相同合成 SQLite。轮换阶段先停旧实例，始终单写者。保留项目卷。[启动预检](deadline-preflight.txt) · [异常臂预检](fault-preflight.txt) · [末态夹具](end-fixture.txt) · [清场](cleanup.json)。
- 先核查镜像、资源和卷。通过 `NODE_OPTIONS=--require=/tmp/rs-lean.cjs` 只读挂载 [注入器](../../../../../../../scripts/uat/req0310-lean-inject.cjs)。仅 WebUI 主线程启用，按 generation 和触发文件注入，不改产品阈值、预算和判定器。测试观察器每 200 ms 检查触发文件，仅用于故障验收，不提供性能结论。[采样器](../../../../../../../scripts/uat/req0310-lean-snapshot.cjs) 只读心跳、预算与退出白名单字段。
- 首次探索使用 2 CPU、1.5 GiB，低于通用档，仅作[首轮记录](exploratory.json)。初始化前 `readyz=200` 但 KTX 状态未缓存。手工触发 SQLite 夹具初始化并核对 OPEN 后进入注入。owner 和 operator 读摘要均成功，诊断包均返回 503 DIAGNOSTIC_EXPORT_BUSY。[诊断路由](../../../../../../../webui/server/admin/diagnostics-incident-bundle.ts#L561) 经过[共享内存门](../../../../../../../webui/server/admin/reconciliation-memory-budget.ts#L121)，默认档低于 4 GiB 被拒绝。未调整门槛。首轮未运行父子同时消失。

## 独立组件校准

- [边界实测](boundaries.json) 可在仓库根执行 `node --experimental-strip-types scripts/uat/req0310-lean-boundaries.mjs`。真实读函数接纳 2 KiB，超一字节、损坏、旧格式及 64 KiB 与超限一字节记录均拒绝。同 PID 事件根据代次分离，重复读取相同。64/65 项在途均最多观察 64 项，32/33 代启动后保留 32 代。64 KiB 单文件拒绝不等价于单代累计写入上限验证。
- Node 22.20.0 执行 `node --test scripts/runtime/{webui-replace-watchdog,webui-exit-monitor,docker-entrypoint,process-drain}.test.mjs`，57/57。webui 的 Vitest 定向 8 文件 118/118，范围为 incident-bundle、ktx-mcp-reload、mcp-reload-inflight、mcp-runtime-reload、authorization-write-liveness-contract、process-drain、semantic-execution-reload-gate、runtime-blackbox。早期沙箱 Node 两轮各 51/57，tsx IPC 监听报 EPERM；Vitest 首轮 71/103，回环 listen EPERM。允许本地 IPC 和回环后复验，未改产品实现或断言。组件层 non-admin 403 使用测试角色。

## 2C/4Gi 复验设计

负责人为运行时验收 A。初探之后、复验之前冻结 [rslean1227-4g-r1 负控目标](plan.json)。按下述事件顺序核对，故障信号只施加到本项目，旧卷不复用。

1. 以 `docker compose -f deploy/compose/docker-compose.sqlite-demo.yml` 叠加 2C/4Gi、回环端口、注入器与独立卷覆盖，显式项目名 `-p rslean1227`。每臂先 `run --rm --no-deps -T lucy-data-init`，再 `up --no-build --no-deps -d lucy`。首次启动前核对卷不存在、镜像 ID 正确，用全新 bootstrap 凭据，完成后销毁本地临时凭据。
2. deadline 臂在首代启动前暂停，超出原始 55 秒约束并触发替换。第二代 readyz 成功后等 4 秒，暂停进程直到监管替换，第三代 readyz 成功后执行项目 `stop -t 50 lucy`。从同卷只读采样脚本重读状态，核对正常排空。检查独立预算、原始 wait、动作、批次与信号。
3. fault 臂按 SQLite smoke 初始化空库连接、orders 和 people 元数据、启用表与 overlay，重建后核对新代 OPEN。逐代确认心跳和就绪后等 3 秒。前两代依次创建 `/tmp/rs-lean-uncaughtException`、`/tmp/rs-lean-unhandledRejection` 标记，第三代对子进程注入 SIGKILL，第四代暂停至日志出现 budget_denied_hold 后恢复，等 10 秒。以实际父子记录核对信号来源，不从 137 反推 OOM。
4. [实际 API 与纯 MCP 探针](../../../../../../../scripts/uat/req0310-lean-probe.mjs) 以专用合成 owner 建 operator 并签发 demo_agent 凭据，逐身份访问诊断摘要和包。管理端重载前、发起后约 250 ms 和结束后各做一次合法问数和无会话 GET。POST 以固定夹具独立真值 6 校验，GET 只观察协议状态，不把无会话 GET 当作有效会话。
5. 以 Compose 对整实例注入 SIGKILL。重启前只读卷，重启后核对新批次、上一代心跳、延迟 11 秒的异常事件归属。最后 `down`，保留卷。所有注入均在一次性实验栈发起，未变动现场服务或其他 Compose 项目。

[证据字节数和摘要](manifest.json) · [校验和](SHA256SUMS)。在仓库根执行下列命令只复核已存证据，不注入故障。

```sh
run=docs/qa/uat/suites/req0310-runtime-stability/runs/2026-12-27-lean
(cd "$run" && shasum -a 256 -c SHA256SUMS)
node scripts/uat/req0310-lean-verify.mjs "$run"
```

## 实测结论

| 项目 | 本轮结论 | 可复核观察及缺口 |
|---|---|---|
| RS-05 | PASS（L 七种注入） | [监管日志](deadline.log) 和[排空快照](stop.json) 显示启动超时、确认停顿均由父进程 KILL，首次 wait 137，两次各扣一次预算。正常排空收到 ACK，TERM 后 wait 0，cleanExit=true，未再次替换。[异常链](chain.log) 中未捕获异常、未处理拒绝分别持久化不同 origin，wait 均为 1。外部对子进程强杀 wait 137，三次父信号均为 none，旧代无 cleanExit=true。[父子同时消失](loss.json) 时容器 137、OOMKilled=false，子进程 wait 未知，无伪造父记录。[新批次启动](restart.json) 关联原心跳，[四条未清洁退出事件](unclean.json) 分别与四个旧代一一对应。[判定复算](verdict.json) 和[八个篡改负控](negative.json) 均符合预期。 |
| RS-06 | BLOCKED，已测子集符合预期 | [API 原始记录](access.jsonl) 中 owner 和 operator 的摘要、包四笔均 200，两个包各 5 条唯一事件，无拒收，凭据与错误哨兵未检出。demo_agent 的有效 MCP 凭据和匿名各两笔均 401。MCP 身份不等价于有效低权管理会话，[管理账户](../../../../../../../webui/server/auth/admins-store.ts#L12) 只有 owner 与 operator。本轮缺受信任低权管理上下文实测、只读目录与迟落盘实栈故障、单代累计写入上限及超限一项。 |
| RS-08 | BLOCKED，冷却分支符合预期 | [第四次预算拒绝](held.json) 后原 PID 2005 及 processRunId [保持不变](recovered.json)，30 分钟窗内仅三次替换，未启动第四个新写者。授权读成功，合法纯 MCP 首次查询 2,348 ms，真值一致。日志有 upstream_changed，但不据此认定已测 KTX 换代屏障。尚缺换代与故障交叠、语义日志不可决和未收敛操作的写阻断及重入幂等验证。 |
| RS-09 | BLOCKED，L 部分实测，S 未执行 | [原始记录](access.jsonl) 中重载前 POST 200、GET 200，重载重叠的 GET 与 POST 均 503 EXECUTION_RUNTIME_RELOADING，分别 2 ms、3 ms。重载 1,332 ms，报告成功、可达且校验通过。无会话 GET 404 保留，同身份重新发起 POST 200，621 ms，真值一致。探针无隐式重发，仍缺服务端实际派发与执行次数、带会话重连、已派发 POST、等待超时、启用表写入重叠及规模臂。 |

上述探针的 0 退出码只覆盖脚本内断言，不用于签收完整合同。负控时窗不填充正常可用性样本，单个管理/API 或 MCP 样本不作性能宣称。
