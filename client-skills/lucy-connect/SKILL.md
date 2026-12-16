---
name: lucy-connect
description: Connect a user's AI client to a Lucy data service, configure a personal credential safely, diagnose connection setup, or remove a managed connection. Use for Lucy onboarding and connection recovery; business questions use the connected Lucy tools and server guidance.
---

# Lucy 接入

帮助用户在自己的 Agent 客户端连接 Lucy，并完成第一次有来源的真实问数。接入包不维护企业数据目录、业务规程或权限副本。

## 接通

1. 确认用户要接入的客户端、实例 MCP 地址和配置名称；已有明确目标就直接继续。按 [客户端说明](references/clients.md) 检查依赖、作用域和生效方法。登记、升级或移除连接前，先停止针对同一客户端配置的并发编辑；保留该 profile 最初使用的 `CODEX_HOME`／`CLAUDE_CONFIG_DIR` 配置位置。
2. 使用供应方可信渠道交付且已校验的本包。执行任何包内JavaScript前，用宿主可信hash工具先比对release.json的供应方外部摘要，再按已验证清单核对scripts/package.mjs自身摘要；只有验证器字节可信后才运行它检查全部payload。不要把执行未验证的自带验证器当成安全校验。校验后保持目录不被并发改写。当前自动接入凭据存储认证目标为 macOS 系统钥匙串；Linux 和其他未认证系统使用宿主手工 MCP 私有凭据入口，已有连接继续可用。工具入口是本文件所在目录的 `scripts/lucy-connect.mjs`；不要要求用户克隆 Lucy 仓库。没有本机脚本能力时，按客户端说明提供手工 MCP 路径。
3. 让本包脚本通过隐藏终端输入或用户明确指定的文件接收个人 Lucy Token。Agent 不得使用 Read、cat、搜索、调试器等读取 Token 文件、私有状态目录中的 profile、凭据备份或认证配置；即使用户拥有这些文件，也不能把其内容送入模型上下文。不要让用户把 Token 写在聊天、命令参数或项目文件中；不要输出 Token 的任何片段。实例地址必须来自用户或管理员，不能从下载域名或浏览器地址猜测。
4. 通过安装命令登记连接。文件输入示例：

   ```text
   node <skill>/scripts/lucy-connect.mjs install --client codex --profile company --endpoint https://lucy.example.com/mcp --manifest-sha256 <供应方外部摘要> --token-file <private-file>
   ```

   `company` 是用户选择的本机配置名称，示例域名不是实际 Lucy 服务。Claude Code 使用 `--client claude-code`；凭据不放进命令值。需要其他命令参数时先看工具帮助，不虚构命令。
   默认安装把 Token 写入系统钥匙串，profile 只保存实例绑定的引用；旧明文 profile 在本次明确安装中迁移，失败保留旧有效连接。原输入文件仍由用户管理，不要读取它，成功后提醒用户按自己的凭据管理方式处置。`--credential-store private-file` 是用户明确选择的明文兼容模式，不提供模型读取隔离；不得自动用它绕过钥匙串不可用。重复接入可复用已保存凭据。轮换时明确加 `--replace-credential`，通过新的指定文件或隐藏终端输入提供新 Token；不能用无标志的重跑静默更换身份。
5. 根据工具实际返回的状态完成客户端重载或新会话。若宿主仅报告 Lucy server failed／无工具而没有具体原因，不猜401或网络错误：先对已明确的 profile 运行 `doctor --profile <name>`（非默认目录带原 `--state-dir`）。只读取其结构化脱敏结果及下一步。宿主不允许运行诊断时，保留“初始化失败，原因未核实”，给用户这一条诊断命令或宿主原生错误查看步骤，不索取原始日志/凭据、不伪称尚未发过请求。Skill 已被发现、配置已保存、辅助脚本已连通，分别都不等于当前宿主已经接通。
6. 在用户的目标宿主中，使用实际可见的 Lucy 工具和服务端下发的指导，执行一个授权范围内的简单只读问题。核对真实工具回执、结果和来源后，才说明“首次问数已验证”。目录可见不能代替查询成功；无可见数据时给出授权申请或切换已授权实例的下一步。

接入后直接进入普通问数，不为每个问题重复安装、自检或全目录扫描。业务口径、可见范围和业务 Skill 继续从 Lucy 服务端按当前权限获取。

宿主拒绝必要的安装命令或工具权限时，立即停止该阶段并说明被拒绝的具体操作及所需授权；不得反复试探其他命令、改用读取私有文件来诊断，或自行扩展权限。安装状态只通过 `status`／`list` 的脱敏输出查看；不能执行这些命令时保留“未核实”，不要打开 profile 文件代替。

## 恢复与退出

认证失效、权限不足、网络故障、客户端未生效按 [恢复说明](references/recovery.md) 分别处理。先读取明确配置的状态，不扫描其他应用的凭据，不绕过 Lucy `/mcp` 或自动提升权限。

`STORE_BUSY` 持续出现时，先停止其他接入写任务，再用 `repair-lock` 核对异常退出进程留下的锁。工具拒绝修复时保留锁和全部私有状态，不手工删除活进程的锁。

用户可以仅移除本 Skill 而保留连接；保留连接仍引用的独立运行文件和私有凭据必须保留。只有用户明确要求删除连接时才使用工具的连接移除命令，不删除其他服务配置，不自动吊销服务端 Token。

系统钥匙串访问失败时，不把CREDENTIAL_STORE_UNAVAILABLE直接解释成“钥匙串已锁”。先区分宿主受限执行环境与本机系统凭据权限；对同一可信helper入口可使用宿主标准单次命令审批，或由用户在本机终端执行。不得关闭全局sandbox，不自动改用private-file。审批拒绝才停止所需操作，不试探其他取密命令。
