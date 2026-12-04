# REQ-0185 正式 Docker 重建入口修复与验证

| 项目 | 内容 |
|---|---|
| 日期 | 2026-12-04 |
| 范围 | 本机 Docker 构建／升级工具；不修改业务权限和问数逻辑 |
| 授权 | 委托人要求修复正式构建脚本；本次按已列明的问题实施与验证 |
| 需求 | [REQ-0185](../backlog/entries/REQ-0185-demo-upgrade-reliability.md) |
| 状态 | 实现与自动化回归通过；正式冷构建受 npm 慢请求阻塞，温缓存目标未验证；不主张整项验收完成、完整 MCP 兼容 PASS 或可上线 |

## 实现

- [upgrade-lucy.sh](../../scripts/upgrade/upgrade-lucy.sh) 对默认本地 builder 解析实际 context endpoint，并分别预检 daemon 与 builder；不改全局 Docker context/代理，不覆盖显式远程目标。
- [upgrade-process.mjs](../../scripts/upgrade/upgrade-process.mjs) 负责持久阶段日志、心跳、共享截止时间与进程组取消。默认核心预算 300s，超时退出 124，主动中止保留 130/143，普通命令／信号退出码保留；日志不可写时失败关闭。可用 `--timeout-seconds` 显式延长冷构建。
- 升级前 snapshot 失败立即中止；核心结束先 verify，再执行兼容 hook；兼容运行后（含失败）再次核验原数据，失败退出核验最多另给 30s。全部 compose 文件先合并，取实际 volume/bind/image，避免只读最后一份 override 或按目录名猜卷。
- 重建使用 `--no-build` 切换容器；验证运行镜像、数据目标及 demo 无 `/app` 源码覆盖挂载，再等待 Docker healthy、health `data.status=ok`、KTX runtime ready。HTTP 200/顶层 ok 不足以通过。
- [Dockerfile](../../Dockerfile) 使用内置 frontend，固定 Node/Debian 多架构索引摘要（amd64/arm64 已从原始索引验证）；`LUCY_BASE_REGISTRY` 可覆盖企业源，默认官方 registry endpoint。supervisor 使用统一 apt 阶梯并拆分 apt、固定 Go 下载/校验、编译层；Go 固定版本与 SHA256 保留。
- [docker-build-mirrors.sh](../../scripts/runtime/docker-build-mirrors.sh) 的官方 apt 尝试 30s，大依赖镜像尝试上限 600s，显式 npm/PyPI 镜像也有 600s 上限；下载 timeout 增加 `--kill-after=5`，防止 npm 延迟响应 TERM 拖长退出；日常入口仍由核心总预算在 300s 内取消。大依赖冷构建不能以过短单源窗口反复丢弃下载；这不等于放宽日常总预算。npm 安装 RUN/flags 保持，未新增 npm cache mount。
- KTX cache 状态按 BuildKit step ID 解析，避免 supervisor 并行日志把 CACHED 误判为 UNKNOWN。日志不记录命令 argv/完整 compose 配置，配置解析错误也不回显凭据。

## 自动化验证

| 验证 | 结果／边界 |
|---|---|
| 三个 upgrade 测试文件（unit＋真实进程组＋CLI 集成） | 47 PASS；涵盖成功、build 失败、2s 总预算、TERM-resistant 子进程取消、degraded、错误镜像、前／后 snapshot 失败、兼容失败及其后数据丢失、显式远程不被替换、配置凭据不泄漏、日志不可写、信号退出码 |
| `npm run smoke:p0:upgrade-lucy:test` | 34 PASS |
| `npm run smoke:p0:delivery-isolation:build-context` | 1 PASS，真实 Docker scratch 构建确认敏感／临时上下文被排除 |
| `sh scripts/runtime/docker-build-mirrors.test.sh` | PASS，由 Node 回归一并调用；无网络、无实际安装，验证源选择、有界调用、Go 摘要失败拒绝 |
| Docker 内 GNU timeout 强杀兜底 | PASS：TERM-resistant 子进程在 0.1s 截止＋1s 强杀后退出 137（仅验证实际 timeout 原语，不冒充新镜像构建通过） |
| 正式入口真实 10s 核心预算注入 | PASS：实际进入 Docker build，截止后取消本次进程组，退出 124；未执行 recreate，随后 preserve 核验成功，旧镜像 healthy；含退出核验总耗时 **12.65s** |
| macOS Bash 3.2 语法 | PASS，测试执行 `/bin/bash -n`；未引入 Bash 4 数组语法 |
| root-test-registry | 7 PASS；新测试已登记到现有 workflow-contracts。使用临时 Git index 模拟新增文件纳入版本控制，未修改用户真实暂存区 |
| `npm run lint:inventory-stage` | PASS |
| 新增相对链接／锚点 | 28 项 PASS |

自动化 CLI 集成用临时 Docker/hook 桩和 loopback HTTP 夹具，验证真实 Bash/Node 控制流；不是对真实 Docker/MCP 业务路径的替代。

## 真实环境限制与已保留失败

本机 Docker 29.5.2、Compose 5.1.3、Buildx 0.34.0-desktop.1；Apple Silicon arm64，Node 24.14.1。旧服务为 healthy 的 `e279f0a22dd2…`，保留本地 tag `project-lucy:demo-before-req0185`。

| 尝试 | 事实 |
|---|---|
| 初次正式入口 | 浮动基础 tag 经 DaoCloud HEAD 401，命令 68.76s 失败，保留核验执行成功，旧容器未替换 |
| 固定摘要、仍走 Docker Hub mirror | 元数据解析过慢，人工中止，退出 130，保留核验成功；不是成功构建 |
| 官方 registry 直连 | Docker 内部访问超时，126.93s 失败；主机却可通过现有本机代理获取相同索引 |
| 基础镜像预取 | 使用机器已有 crane 从主机预取同一 Node/Debian 多平台 OCI 索引；全部 blob SHA256 校验通过，仅加载 linux/arm64。Debian 预取 111.042s，Node 218.254s（并行）；导入分别 2.432s／4.346s。未改全局代理，未复用旧业务镜像冒充正式构建 |
| 短 apt 尝试窗口 | 已保留日志；85.5MB／80 包的冷安装在正常下载期间被过短窗口切源，405.79s 失败；据此修正冷构建单源上限，同时保留入口 300s 总预算 |
| 冷构建网络配置 | 容器经 `host.docker.internal:7890` 的既有代理连通验证通过；仅本次通过临时 compose build-args override 传入代理，正式 Dockerfile 未替换。多 compose 的实际卷解析亦在此真实验证 |

原始过程证据位于 `inbox/req0185-formal-validation/`，属于可删的本机临时证据；本记录保留必要事实。网络预取／故障诊断及首次依赖冷安装不计为温缓存升级成绩。

## 最终镜像、数据与耗时

- 最终一次真实冷构建使用正式 Dockerfile、正式升级入口、临时 build-proxy override；显式核心预算 **1200s**。系统 apt 层完成 **356.7s**，supervisor 编译成功；随后腾讯 npm 源的 KTX 全新安装迟迟未完成。
- 此次镜像内使用的是补强 kill-after 前的 helper：npm 收到 600s 的 TERM 后延迟到 **751.4s** 才失败退出，整段 build **1116.864s**，命令 **1126.55s、exit 1**。据此在最终源码补上 5s 强杀兜底并通过 shell 回归＋真实 GNU timeout 故障注入；未再次延长冷构建或把其写成成功。
- **没有生成／切换新业务镜像**。运行容器仍使用 `sha256:e279f0a22dd2f0fdf550f2b1e14f8f5a1a39a7d4c4c184ce06763a905e7c8864`，Docker healthy。
- 所有失败退出均执行了原卷保留核验；额外独立前后 snapshot 比较通过。连接配置、access/admins、WebUI session secret、KTX internal token 共 5 个文件的 SHA256 前后一致；未声称审计 SQLite 全表等价。
- **默认 300s 温缓存升级：NOT RUN／未验证**。新镜像内关键源码三方哈希与新镜像最小业务路径：NOT RUN，不能用旧容器的健康状态或上一轮临时依赖复用成绩代替。
- 最终源码已补做真实 **10s** 故障注入：build 阶段收到剩余共享预算约 6s，按期取消并返回 124；整个命令连同退出核验 12.65s。事件表确认未进入 recreate，原镜像仍 healthy。这证明真实 Docker 失败控制路径，不代表温缓存成功构建。
- 现有服务地址仍为 WebUI `http://127.0.0.1:55176`、MCP `http://127.0.0.1:57881/mcp`，属于旧镜像基线。
- 下一步先恢复 npm 依赖获取的可用吞吐，或单独完成可核验的依赖缓存预热；再跑正式冷构建及不带代理 override 的默认 300s 温缓存验证。本次停止继续盲试，不改全局 Docker 代理、不推高日常总预算。

## 验收边界

完整 MCP 兼容／真实 Agent 套件、WebUI 页面验收、性能／规模套件、客户部署：NOT RUN。此任务为无 WebUI 改动的本机构建工具修复，默认不需要页面浏览器验收；不借用旧镜像或先前热补丁冒充本次正式镜像证据。SQLite 保留快照只按现有文件大小／表数能力检查，不声称全表内容等价。构建失败保持旧容器；已进入 recreate 后没有自动回滚承诺。

本记录形成时，工作区同时存在其他会话的业务提交／未提交改动，相关文件尚未提交。后续按委托人指令仅提交本任务文件；提交不改变上述验收结论，未执行 push，未停止其他 Docker 栈。
