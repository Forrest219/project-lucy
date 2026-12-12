# 连接恢复与退出

先用 `status`／`list` 查看明确配置的非敏感摘要，再对该 profile 执行 `doctor`。登记、升级和移除连接前，先停止同一客户端配置的并发编辑；原生命令不能替代这一协调窗口。普通输出只能包含配置名称、客户端、阶段及脱敏错误类别。Agent 禁止读取私有 profile、凭据原文件、认证配置或凭据备份，不把其内容送入模型上下文；这些文件仅由本包脚本或宿主认证模块读取。命令权限被拒绝时停止并说明所需授权，不改用 Read／cat 读取私有文件，也不重复试探其他命令。

| 现象 | 下一步 |
|---|---|
| 配置已保存，宿主还没有 Lucy 工具 | 按该客户端实际提示重载 MCP 或新开会话；再次检查工具，不能用辅助脚本成功替代宿主验证 |
| 401／Token 已失效 | 通过原有治理流程取得自己的有效 Token；对原 profile 重跑 install 并明确加 `--replace-credential`，通过新指定文件或隐藏终端输入提供新 Token。不要反复重试旧 Token，不索取管理员 Token |
| 403／工具或数据不在可见范围 | 给管理员提供实例名称和所需业务范围等非敏感信息；或选择已有权限的实例；不改 Role／ACL |
| 没有可用数据 | 保留“连接可用但首问未验证”的事实；由治理方准备可见数据后继续，不编造零行或样例答案 |
| 地址、DNS 或网络失败 | 核对管理员给出的 `/mcp` 地址和网络；不要自动试探备用域名或向新域名发送旧凭据 |
| TLS 或重定向被拒绝 | 修复证书或核对新的明确目标后重新配置，不关闭证书校验。开发用 loopback HTTP 可用 |
| 同名连接或 profile 冲突 | 保留原配置；选另一明确名称，或先核对用户希望移除的连接；不覆盖其他 MCP 服务 |
| `registration_pending` | 私有凭据已保存，但原生客户端登记尚未核实；修复客户端命令后对同一 profile 重跑 install。已保存凭据可复用，不必再次提供 |
| `CLIENT_NAMESPACE_CHANGED` | 恢复该 profile 最初登记时的 `CODEX_HOME`／`CLAUDE_CONFIG_DIR` 和客户端配置位置，再重试原操作。需要另一个配置位置时使用新 profile；不通过删除原凭据强行迁移 |
| `STORE_BUSY` 持续出现 | 先停止其他接入写任务，再执行 `repair-lock`；非默认私有目录须带原 `--state-dir`。工具核对归属和 PID，只修复确认已退出写进程的遗留锁。活进程、无法确认或损坏的锁均保留；不要直接删除锁或整个私有目录 |
| 用户取消或查询失败 | 说明停在哪一步，保留已完成配置，停止新增工作；修复原因后从该阶段继续 |

恢复后的成功条件仍是目标宿主内的一次真实授权查询及来源，不是健康接口、目录或 `doctor` 成功。

凭据轮换不改变实例和客户端配置位置。无 `--token-file` 的 `--replace-credential` 会进入隐藏终端输入；无交互终端时，使用明确指定且仅包含新 Token 的文件。普通重跑 install 不带轮换标志时复用已保存凭据。

## 升级

先验证新包的可信来源、版本清单和外部摘要，再安装。未知版本兼容性不推定为已通过；失败时保留原有效连接和运行目录。用户后续编辑过的客户端条目不能自动覆盖或回滚。

## 卸载

仅移除 Skill 时，保留 MCP 连接和所有仍被引用的私有运行文件／凭据。关闭旧会话并新开客户端后验证既有连接，避免已有认证会话掩盖运行文件断链。

用户明确要求移除连接时，使用 `uninstall --profile <name> --remove-connection`。工具只应移除自己登记且未被外部修改的连接；保留其他 profile、服务配置和业务资产。最后一处引用解除后才清理对应运行依赖，不自动吊销服务器上的 Token。

## 初始化失败时的诊断入口

当宿主只显示server failed而无Lucy工具时，对明确profile执行doctor，读取stdout的一条脱敏JSON；失败退出码为1并不代表没有诊断结果。category/code/message/nextAction/next描述独立诊断实际发现的authentication、permission、tls、network、session、timeout等类别；hostVerified始终false。系统钥匙串锁定或无访问权限归credential阶段。没有诊断执行能力时给用户同一条明确命令，不猜故障原因，不要求粘贴原始配置/日志。修正后新开宿主会话，真查成功才完成恢复。

0.2.0默认macOS钥匙串：profile不含Token；旧明文profile需通过本包install显式升级，迁移失败保留原有效连接。不要让0.1.x脚本读取schema2引用profile来回退；只使用支持系统凭据引用的兼容版本，或保留当前运行文件。明确删除连接时只删除此profile绑定的系统凭据及其轮换恢复引用；清理失败保留profile供重试。此操作不吊销服务端Token。系统存储限制不能阻止同一用户任意执行取密命令；Agent仍须遵守秘密访问禁止与宿主工具权限。

系统钥匙串访问失败时，不把CREDENTIAL_STORE_UNAVAILABLE直接解释成“钥匙串已锁”。先区分宿主受限执行环境与本机系统凭据权限；对同一可信helper入口可使用宿主标准单次命令审批，或由用户在本机终端执行。不得关闭全局sandbox，不自动改用private-file。审批拒绝才停止所需操作，不试探其他取密命令。

系统凭据分配记录位于私有state的credential-allocations，仅包含绑定引用，不含Token。中断或清理双失败后可使用repair-credentials --profile <name>，只清理未被当前profile/回滚记录引用的本工具项；不得直接读取系统密码。removal_pending表示连接已移除、系统凭据待清理，先恢复本机权限再重跑原uninstall --remove-connection；doctor不会把它误报成待重载连接。

removal_requested表示移除意图已落盘，但原生移除结果还待核实；不要当作连接仍在或已移除，重跑原uninstall --remove-connection。仅在确认原生移除后才写removal_pending并清理系统项。当前profile只保护一条最近恢复引用，旧引用仍有分配记录，不自动删除；repair-credentials前先停止相关helper和系统凭据写入任务。
