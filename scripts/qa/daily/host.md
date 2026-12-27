# REQ-0327 单实例宿主控制器

[实施计划](../../../docs/plans/lucy-20261227-tencent-daily-deploy-continuous-qa-plan.md) · [验收合同](../../../docs/qa/uat/suites/req0327-tencent-daily-qa/cases.md)

## 安装与操作边界

仅适用已完成独立审查的 Linux 宿主安装。命令行从固定位置加载，禁止把分支 checkout、容器应用目录或上传的候选挂到控制器路径。root 专用目录权限 0700，普通策略和密钥文件 0600。宿主依赖包括 Python 3.9+、cryptography 42+、Docker Compose v2+ 与本机 default context。先在隔离树运行下列合同测试。

```sh
python3 -B scripts/qa/daily/test_host.py -v
```

- /opt/lucy-daily 存放可信控制器、恢复验证器、备份和写闸模块。观察者独立部署并持有签名私钥。控制器只读 /etc/lucy-daily/observer.pub 的原始 32 字节公钥、backup.key 的 32 字节归档密钥与策略。禁止将宿主密钥注入候选。
- /var/lib/lucy-daily 为持久化控制根。预置独立加密 scratch、已接入所有写者的 fence 账本、可用恢复介质与足够空间。不能用测试密钥、合成探针或空账本授权真实变更。
- 宿主维护通知、值守、时窗、主机锁、受控旁路、外部依赖一致性、可恢复的旧镜像和已审目标镜像、独立只读快照、全入口写保护、独立签名观察与事故通知均须先验证。缺任何条件时停止。控制器不自动安装或修改系统服务、防火墙、网关和写入方，不提供内置信任豁免。旧程序未接入写闸时不能升级。
- 仅允许固定宿主程序 `python3 -I -B /opt/lucy-daily/host.py inspect` 查询当前部署与最近阶段。`reconcile` 只比对持久意图与 Docker 事实。`apply` 由已获授权的可信调度者在批准时窗内调用。`recover` 仅由值守恢复者按下文处理。四种调用共用同一个 lock。此工具不执行每日全部日检，也不能签发 GREEN。

## 策略和制品

`/etc/lucy-daily/policy.json`通过受保护渠道逐轮配置。epoch 是递增整数，runId 使用字母、数字、下划线与连字符。target 是经独立验证的 main 40 位提交 SHA。instance 是逻辑实例摘要，oldContainer 是在服容器完整 ID。oldImage、candidateImage 为不可变本地 amd64 镜像 ID 去除 sha256 前缀。config 是原两份 Compose 配置按 config --format json 输出解析后经 restore_guard.encoded 计算的 SHA-256。mounts、external、rehearsal、timing 使用 restore_guard.validate_policy 的字段约定。collectorSha256 来自独立审查的站点采集器。策略不能携带宿主脚本或命令行。

每个镜像需要一份固定的 /etc/lucy-daily/镜像ID.json，内容只允许 services.lucy.image 等于 sha256 加冒号及完整镜像 ID，services.lucy.stop_grace_period 等于约定宽限秒数加 s。独立核对原项目、/home/ubuntu/lucy 工作目录、docker-compose.yml 和 deploy/compose/docker-compose.customer-config.yml 的顺序、镜像和渲染差异。旧容器 stop 必须显式传 timeout，父进程和 WebUI 排空、退出码、无强杀与零实例另验。仅对原服务执行不构建、不拉取、不替换依赖的重建。旧版恢复只换程序与已核配置，不回灌数据。

## 证据协议

`/run/lucy-daily/observer.sock`逐请求使用本机 Unix stream，单行 JSON、最多 1 MiB，序列化由 restore_guard.encoded 定义。请求字段为 op、nonce、policy（策略摘要）及 context（含 runId、epoch）。应答 body 包含请求摘要 request、issued 与 expires 毫秒、ok 及 facts，signature 是 Ed25519 对 PREFIX 与规范化 body 拼接签名的标准 Base64。每次新随机数，拒绝过期、串轮、缺失或重放。站点采集器必须独立量测，不得将调用方主张回显为事实。

| op | 主控验证 |
|---|---|
| ci | 仓库、main、Lucy CI 文件、提交、触发类型、历史处置、runId、attempt、scope、selected 与 required。用实际矩阵作业名比对四档全集。开闸前只按已冻结的目标复验。若停服前主干漂移立即阻断，由受信取源端另轮重取。 |
| attest、maintenance | 初始身份、审批、可信干净制品、CI 资格、窗口、旁路、监护、恢复能力和全部写入路径。不能仅按镜像标签或 dirty 标记判断。 |
| snapshot、probe、guard | 冻结源策略和 source 绝对路径、实际无副作用探针、签名证明。主控调用 backup.create 和 Fence，核对增量基线、签名内外两层、现场写闸与实际时钟。 |
| effect、minimum、entry | 动作前独立核对授权、唯一性、孤儿命令及写入保护，开闸前核对身份、页面、权限、数据、问数和重连，开闸后从原入口复验。 |
| rollback、recovery、observe | 独立复核数据可逆性、未放写、停止证据、值守授权，或同版日检。完整字段参见 host.py。 |

## 失败与交接

持久 ledger 为 transaction.json。控制器在动作前刷盘意图，随后核实实际状态并写回执。持锁子命令继承同一描述符，独立调用者不可并发接管。下一轮留存前一份记录。恢复点留存、保护、外部处置与到期清理归站点保管方。

- 无在途动作的 SAME、REVERIFY 不重启。CHANGE 仅说明动作完成。切换后实栈验收、证据脱敏、清场与晋升另行决定。
- 确认关闸后出错且旧程序仍在时先验证旧版再恢复入口。停止后封存失败或候选最低检查失败，仅在独立证明数据安全且未写入后允许一次回退。恢复旧程序也记 RED 并冻结下一轮。
- recover 只接管同一 boot、相同策略与完全匹配实际身份的 fenced、stop-done、snapshot-intent、snapshot-done 或 start-done 状态。必须拿到独立恢复许可，禁止计时器自动放写。无法判明 docker 命令终态、重复回退、开闸后失败、系统重启或人工停机时，不盲发命令。ISOLATE-AND-ALERT 交独立守护和值守人员，先核实旧命令、写入、进程和快照，保留现场。
- 现场与独立恢复证明缺失时不得据控制器测试签收真实切换。test_host.py 采用假控制面测状态机、故障与回执，未启动真实目标服务。

## 独立见证与预检

先执行 `python3 -I -B site_preflight.py`。仅核对约定位置的文件类型、属主和访问权限等元数据。返回 BLOCKED 时保留在服实例。INVENTORY_ONLY 也不授权停机。现场另须验收适配器来源、写入覆盖、独立只读快照、加密临时介质和恢复演练。不得为通过检查创建占位文件。

在受信任的独立安装中，`python3 -I -B /opt/lucy-daily/observer.py` 使用专用 0700 目录 /run/lucy-daily，核对 observer.key 与 observer.pub 的原始 Ed25519 密钥配对，仅允许本机 root 发送请求。控制器和观察者属于同一个受信宿主，进程分离不防御已失陷的 root。轮换策略后须重新核对并启动对应轮次的见证服务。若遗留套接字，先查明原进程与交易状态，禁止自动抢占。

固定执行文件 /opt/lucy-daily/site-collector 必须由站点独立提供、审查和固定摘要。通过标准输入接收上述请求，10 秒内输出单行 JSON。request 为规范请求摘要，at 为本次采集期间的 UTC Unix 毫秒，facts 为独立实测结果。guard 的 facts 是未签名的 restore_guard.check_receipt 正文，另含四路 coverage。见证端核对落盘策略、交易阶段、写闸、时间锚及实际停机区间，再签名。归档、恢复、维护窗口、CI 和外部副作用须从可信来源采集。不得让采集器将请求原样签回。snapshot 只引用已冻结、可验证的挂载，不在该调用中临时拷贝活库。

仓库提供采集器和写入适配接口，旧版站点仍须真正接入全部写入方。测试文件、临时目录、模拟器、SSH 登录权限和业务账号均不得代替上述信任来源。运行以下命令仅验证隔离合同。

```sh
python3 -B -m unittest discover -s scripts/qa/daily -v
```

## 预备份的异机恢复等待

当前站点采集器实现见 `site_collector.py`，受审安装固定命名为 `site-collector`。只读身份和日志检查可先用 `python3 -I -B site_collector.py --inspect`。安装和维护窗口仍需独立站点凭证、操作方、检查器和四条实际写入路径。预检必须区分文件存在、真实请求接入和应用恢复。

在可信策略 timing 里可设 restoreWaitMs。默认 0，最大 3,300,000 ms，现场剩余窗口和恢复预算另验。主控持锁并保持旧版开放。仅当采集器返回独立签名的 pendingRestore 为 true 且仅含一致的 archiveSha256 与 policySha256 时，才每五秒再次查询维护证明。等待限额从首次查询起算，使用同一启动周期的单调时钟。无回应、串轮、重启、超时、归档漂移或旧实例改变均阻断。完成后重新核验主干与 CI。实际恢复、传输与签发在独立受信恢复机执行，不能卡在单次见证 RPC 内。停服后没有此等待路径。
