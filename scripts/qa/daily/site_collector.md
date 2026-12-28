# REQ-0327 站点采集与四路写入接入

对应 SC-01、03–06。配合 [控制器](host.md)、[写保护](write_fence.md)、[恢复机](media.md) 使用。程序不修改网关、防火墙、应用或系统配置，不自动部署。现场必须独立固定可信来源、完成真实写入接入及恢复验收。缺任一项时保留在服服务。

## 单机只读巡检

在约定的腾讯云 Linux 主机运行 `python3 -I -B site_collector.py --inspect`，也可从标准输入加载。只读访问本地 Docker default context，核对项目 lucy 下服务 lucy 的唯一容器、已审核 bind、启动时间和状态，检查 /proc PID 命名空间和心跳。读取最近 15 分钟、至多 4097 行日志，按 PID、请求 ID 关联问询追踪 503。只输出汇总和标识，不输出 URL 参数、心跳原文、身份凭据或请求正文。

- 退出 2 表示阻断或证据不全。日志超过 4096 行、读取超时、未见完成请求、非预期换代、OOM、缺失或过期心跳以及未知 5xx 都不能签收。
- 退出 0 只表示 OBSERVED。单机巡检不覆盖外部网关、其他项目下的应用、历史日志轮换空洞或跨主机身份，亦不授予切换许可。真实回归需持续独立采样、全宿主清单和受限及合法用户验证。

## 采集器协议

受审安装将 site_collector.py 以文件名 /opt/lucy-daily/site-collector、模式 0700 提供，按实际内容固定 collectorSha256。Python 隔离启动，系统解释器须具备已审核依赖。控制器与见证服务约定的模块须在同一可信目录。上游由 observer.py 发起，协议见 host.md。下游每次向 /run/lucy-daily/site-角色.sock 发起一次本机 Unix stream 请求，核对根账号、socket 文件和 SO_PEERCRED，超时 3 秒。角色和证据必须独立绑定，禁止把申请方请求直接作为事实签回。

| 角色 | 负责的操作与来源 |
|---|---|
| ci | ci。独立查询主干、冻结提交及所需工作流与矩阵历史 |
| operator | attest、maintenance、effect。值守授权、窗口、外部清单、孤儿动作、镜像、全入口无绕过等独立观测 |
| recovery | snapshot、guard、rollback、recovery。现场只读冻结源、备份校验、恢复兼容性、外部副作用及独立停服证据 |
| checks | minimum、entry、observe。业务、权限、工作台、纯 MCP、网关、重连、原写入策略及恢复后验收 |
| gateway、direct-http、direct-mcp、background | 各自负责从对应真实入口发起不产生业务副作用的 probe |
| offhost | 只验异机恢复回执，使用独立公钥，无本机 RPC |

每角色公钥为 /etc/lucy-daily/site-角色.pub 的 32 字节 Ed25519 原始公钥。policy.siteKeySha256 显式列出上表全部角色到公钥 SHA-256 的映射。公钥不得与观察者或其他角色复用。严禁使用合成证据、固定放行值或应用提供的控制代码。站点负责运行受审证据提供方，仓库没有随附这些身份或实际签名密钥。

- 发送规范 JSON 单行，字段 role、request（见证请求全文）和 site（独立 Docker 观测，对 ci、probe 为空对象）。响应为 body 与 signature。body 含 role、request（规范发送内容的 SHA-256）、issued、expires（毫秒，签发须在本次请求之后，截止不晚于请求开始后 10 秒）、facts。signature 为 Ed25519 对字节前缀 `lucy-site-evidence-v1`、一个 LF 和 restore_guard.encoded(body) 拼接结果的签名，标准 Base64。全链路每次新 nonce。
- facts 按 host.py 对应操作的事实定义。maintenance 最终回执须另带 offhostReceipt，按完整已落盘 prestop 策略、实际归档摘要、offhost 公钥和 policy.recoveryHost 验证 media_restore.verify_receipt。recoveryHost 为独立恢复机 machine-id 去换行后字节的 SHA-256。等待异机恢复时只能返回三个字段 pendingRestore 为 true、archiveSha256 和 policySha256 均与本次实测相符。缺失、错误或伪造回执不可视为等待或完成。
- 实际停机后 guard、启动候选前 effect、最低验收 minimum、开闸后 entry 默认拒绝所有 5xx。唯一可核对例外为预登记的 GET /api/readyz。policy.controlledReady 须固定 limit、fromMs、untilMs 和 reason（draining 或 warming_up），时间窗不超过 300 秒。对应角色须独立核对真实响应后在 facts.controlledReady 提供 reason、responsesSha256 与按顺序逐条匹配的 rows（Docker 时间毫秒 ms、时间戳和请求身份摘要 ref）。无法验证拒绝原因、缺请求关联、意外 502 或业务 503 均阻断。回退动作单独走恢复证据，候选故障本身不阻止救援。
- `minimum` 操作若策略配置了 `minimumReadAllowlist`，`checks` 角色须在 facts.minimumRead 提供实际执行的只读请求清单：HTTP 条目为 `{"method","path"}`，MCP 条目为 `{"method":"POST","path":"/mcp","mcpMethod"}`。所有条目必须落在策略清单内，且清单列出的 HTTP 与 MCP 两类均至少命中一次；否则采集器与 `host.open()` 均阻断。
- `checks` provider 还须响应只读能力探测 `{"op":"capabilities","role":"checks"}`，返回 `{"capabilities":["minimumRead"]}`（`site_preflight.py` 启动前探测）；旧 provider 缺该事实时，`site_collector` 与 `host.open()` 报可区分的 `checks-provider-too-old`，不误报为 `minimum-read`。

## 四路写入适配器

每一个可信写入方在入口启动时构造固定路由的 site_writer.Writer。新写分派前调用 begin，保存票据与事务的持久映射，确认实际持久提交或实际中止之后调用 terminal。失败、取消、连接断开和丢失回执均不可自动重放或视为中止。单 SQLite 写入可用 `with writer.sqlite(db) as admission:`，在同一事务内保存业务变更和 admission 摘要。禁止在该块内自行提交、跨库写入或产生其他副作用。隐式结束或结果不明会留下未决票据，阻止开闸。

无副作用探针须由独立受信站点方通过对应真实入口发起，在与普通写入相同的分派边界调用 writer.challenge(probeId)，永不触发实际业务写入。对应角色签发的 facts 含 route、probeId、result（accepted 或 fenced）、dispatches（实测整数 0）、ingressSha256（受审入口观测摘要）。采集器独立复核持久账本中的当前世代、路由和挑战，不代替入口调用写闸。控制套接字不得暴露给候选或普通用户。

旧版容器未提供受信写入终态接入点。仅安装这些文件不能拦截它的既有直连、长连接、审计、迁移、后台任务或外部写入。所有真实路径须经独立审核接入，无法证明时不能升级。隔离测试覆盖真实 Unix 套接字、SQLite 写入和异机回执协议，测试中的站点服务、时钟、介质和身份仍为夹具。
