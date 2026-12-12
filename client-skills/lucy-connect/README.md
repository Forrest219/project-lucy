# Lucy 接入 Skill

`lucy-connect` 帮助 Agent 完成 Lucy 客户端接入、个人凭据配置和连接恢复。当前为 `0.2.6` 开发制品，适配 Lucy `0.42.x`；公共下载入口尚未发布，Docker／真实宿主 UAT 进行中，结果以测试台跑次为准。

用户任务入口见 [SKILL.md](SKILL.md)。本包只维护接入流程，查询、授权、审计和业务指导继续由 Lucy `/mcp` 提供。

## 生成与校验独立目录包

在 Node.js 22 或更高环境执行：

```bash
node scripts/package.mjs build --out /absolute/path/lucy-connect-0.2.6
node scripts/package.mjs verify --dir /absolute/path/lucy-connect-0.2.6 --sha256 <供应方通过可信渠道提供的清单摘要>
```

生成器只包含本包的 Skill、说明、脚本及发布清单，不带测试、状态、凭据或 `node_modules`。输出目录必须不存在；构建不会下载依赖或发布到外部平台。

生成的 `release.json` 为每个 payload 文件登记 SHA-256 和字节数。清单自身不自哈希，生成命令返回的 `manifestSha256` 必须通过供应方可信渠道转交。仅运行没有外部摘要的 `verify` 能发现包内不一致，不能证明发布者身份；不能把同包里随附的摘要当作独立信任锚。

目录包可以由管理员离线转交。安装前先在可信工具中校验包，再把包放到目标宿主可发现的 Skill 目录；接入命令和支持边界见 [客户端说明](references/clients.md)。当前测试只证明工具行为，真实客户端首问通过前不宣称完整接入认证。

## 维护接入

登记、升级和移除连接前，先停止同一客户端配置的并发编辑。每个 profile 绑定最初的客户端配置位置；出现 `CLIENT_NAMESPACE_CHANGED` 时恢复原 `CODEX_HOME`／`CLAUDE_CONFIG_DIR` 再重试，或者为新位置创建新 profile。

对现有 profile 轮换个人凭据时，重跑 install 并加 `--replace-credential`。用 `--token-file` 指定仅包含新 Token 的文件，或在交互终端隐藏输入；不要把 Token 值放进参数。普通重复接入会复用已保存凭据。

异常退出后若持续出现 `STORE_BUSY`，先停止其他接入写任务，再执行：

```bash
node scripts/lucy-connect.mjs repair-lock --state-dir /absolute/path/private-state
```

默认状态目录可省略 `--state-dir`。工具只处理归属和进程状态可确认的遗留锁；活锁或无法确认的锁不会被删除。更详细的恢复及卸载步骤见 [恢复说明](references/recovery.md)。

0.2.0：默认macOS系统钥匙串，profile仅存引用。旧文件profile仍支持既有bridge运行，通过明确install迁移。Linux等未认证系统走manual。显式private-file为降级兼容模式，不宣称凭据隔离；不自动从钥匙串降级。doctor失败也返回固定脱敏JSON，stdout可供Agent诊断，hostVerified始终false。

系统凭据写入前先保存不含Token的分配引用记录。异常退出后可执行repair-credentials --profile <name>清理仅本工具记录、且未被当前profile或回滚元数据引用的孤立系统项；不改连接或服务端Token。明确删除连接时若系统凭据清理失败，profile状态为removal_pending（连接已移除、凭据待清理），允许原移除命令幂等重试。

移除采用removal_requested（意图已记录、原生结果待核实）→removal_pending（连接已移除、系统凭据待清理）→profile移除；中断后重跑原命令核实。当前profile最多保护一条最近恢复引用，旧分配归属不丢失，仍在分配记录中，可显式repair-credentials清理未引用项，不因累计轮换次数永久卡住。修复前先停止相关helper和系统凭据写入任务。

完整性引导：执行任何候选包内JS之前，先用可信系统工具（macOS可用/usr/bin/shasum -a 256）比对release.json的供应方外部完整SHA-256，再将scripts/package.mjs的系统hash与这个已验证manifest内对应sha256比对。JSON仅作为数据读取，不导入候选模块。验证器自身字节可信后，才执行上面的package.mjs verify以校验所有payload；不能直接运行未验证的候选验证器。校验到安装期间保持私有目录和停止并发改写。同用户任意代码替换Node/源目录不在隔离保证内。
