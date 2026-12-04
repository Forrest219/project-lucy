# 错题：demo 重建慢下载被 tail 隐藏，health 顶层 ok 提前报升级成功

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-04 |
| 标签 | `ops-delivery` · `gate-gap` · `sev-med` |
| 环境 | 本机 Docker Desktop arm64；Docker/Engine 29.5.2、Compose v5.1.3、Buildx v0.34.0-desktop.1；Lucy 0.40.0 |
| 相关 | [升级脚本](../../scripts/upgrade/upgrade-lucy.sh) · [Dockerfile](../../Dockerfile) · [重建指引](../runbooks/deployment-docker.md#local-demo-rebuild) · [前一日 cache_from 错题](2026-12-03-demo-cache-from-registry-hang.md) |
| 状态 | `mitigated`（当次恢复完成；后续 [REQ-0185](../backlog/entries/REQ-0185-demo-upgrade-reliability.md) 已实施正式脚本修复，自动化回归通过；真实冷构建受 npm 慢请求阻塞，未验证温缓存目标） |

## 1. 症状与影响

为让最新代码进入本机 demo，运行 `BUILDPLATFORM=linux/arm64 npm run demo:upgrade 2>&1 | tail -80`。约 31.3 分钟没有中间输出，最终被中止；只能观察到 `buildx bake` 进程。旧镜像未更新，随后用 `docker cp` 临时补丁维持验证。历史源码 bind 还曾让较新的 `roles.ts` 引用镜像内不存在的 `row-policy-authority-generation`，触发模块缺失并 unhealthy。

影响是重建不可观测、源码与镜像漂移；运行容器的两个文件哈希正确仍不能证明镜像已更新。并行栈资源争用未被证实为原长时间构建的根因。

## 2. 复现要点

1. 外层以 `tail -80` 接收整个升级命令输出，构建未结束时没有实时进度。
2. 正式 Dockerfile 的 supervisor 阶段直接走官方 apt，并未使用主运行层的镜像源回退脚本。
3. 升级脚本默认指定 `default` builder，但用活动 context 的普通 `docker info` 判断是否需要 socket 回退。
4. 升级后的 `/api/health` 可能已是 HTTP 200、顶层 `ok=true`，而 `data.status=degraded`、`ktxRuntime.ready=false`；脚本只判断顶层即可返回成功。

## 3. 根因与实测

| 观察 | 已确认事实 |
|---|---|
| 原 31 分钟构建 | 从 BuildKit 历史恢复完整日志：supervisor 的 apt update 获取 9322 kB 用了 **22min52s、6792 B/s**；中止时仍在安装包下载，尚未进入 Go 下载。另一主运行层 apt 官方源 180s 后回退，最终用时 342.3s。不能据此称 Bake 死锁 |
| 日志“消失” | 脚本内部已有临时 tee，但外层 tail 隐藏进度；随机临时日志路径也未在开工时输出 |
| 重跑时 builder 不通 | `desktop-linux` 的用户 socket 可用，`default` 的 `/var/run/docker.sock` 被拒绝。普通 docker info 成功漏检了实际 builder。显式本次 `DOCKER_HOST=unix://$HOME/.docker/run/docker.sock` 后预检通过；只改 BUILDX_BUILDER=desktop-linux 曾触发 Compose context 错误 |
| 另一独立故障 | socket 修正后，标准 Dockerfile 的 `# syntax=docker/dockerfile:1.7` 被 DaoCloud frontend HEAD 返回 **401**，约 6s 失败；这不是原 apt 慢下载的解释 |
| 临时镜像源版 | supervisor apt＋Go 准备 **57.6s**、编译 **10.1s**；之后仍重新安装同版本 KTX，在约 **242s** 时主动中止，未替换旧容器 |
| 当次恢复 | 核对旧镜像和工作区 package/lockfile、正式 Dockerfile、镜像脚本、KTX patches、全部 supervisor 源文件一致；复用旧镜像依赖，清除旧源码、复制当前完整构建上下文、重新构建前端后生成新镜像，未用 docker cp |
| 恢复时间与健康误判 | BuildKit **10.14s**；升级命令 **37.50s、exit 0**，但当时 health 仍短暂 degraded。Docker 首次成功探针在容器启动后约 **29.7s**，随后独立确认 runtime ready。37.5s 是命令耗时，不是严格全就绪耗时；整段排障超过 5 分钟 |
| 镜像与数据核验 | 新镜像与运行容器为 `e279f0a22dd2…`；9 个关键源码 host＝独立镜像＝运行容器；无源码 bind/热补丁；账号、ACL、连接配置及两项会话凭据哈希未变，preserve 快照通过；只读 demo-mysql SELECT 1 成功。完整 MCP 兼容套件显式跳过，**NOT RUN** |

## 4. 为何漏检

- 只有进程树与被截断的终端输出，没有及时看逐层下载日志。
- 主运行层的 npm/PyPI 镜像配置被误当成 supervisor apt/Go 也已受控；显式镜像源还会关闭辅助脚本的整体 attempt timeout。
- 指引仍有“使用 demo tag 的 cache_from”“已带 npm cache mount”等与现行源码不符的说法；前一日已禁止的配置仍出现在另一操作入口。
- 把顶层 health ok 和退出 0 当作完整 ready；没有分列构建、命令退出、Docker healthy 与 KTX ready。
- 热补丁只核对 host／运行容器；未同时核对独立镜像，也未覆盖新增 import 的完整依赖。

## 5. 举一反三

1. 重建先预检实际 builder 与 daemon，再用 pipefail＋tee 留完整日志；温缓存源码升级以 300s 为排障预算，当前没有自动看门狗时由操作者计时和中止。
2. 按 frontend、基础镜像、supervisor、KTX/Python、npm、源码逐层查缓存与下载；不能把 registry、apt、上下文和业务问题混成“Docker 卡了”。
3. 以新镜像、真实 ready、原卷保留及主路径分别交付；命令成功、health 成功、兼容 PASS 各有证据，不能互推。
4. 复用依赖须证明固定基线输入一致；无法证明时重建依赖。临时 Dockerfile 不作为无条件快路径，也不以 FROM 旧镜像掩盖旧源码残留。
5. 操作正文集中在治理与 runbook，Agent 入口只引用；每次修正同时清理相反建议，不把文档变更叙述为自动化缺陷已修复。

## 6. 后续动作

| 动作 | 状态 | 说明 |
|---|---|---|
| 当次新镜像替换旧镜像、真实健康与数据保留核对 | 完成 | 不依赖热补丁；完整兼容套件未跑 |
| 更新治理、操作手册、Cursor 入口与本错题索引 | 完成 | 本次文档变更范围 |
| builder/endpoint 一致预检与自动修正 | 已实施 | REQ-0185：默认本地 builder 与 context endpoint 对齐；不覆盖显式远程目标 |
| supervisor apt/Go 有界回退、稳定依赖缓存与 frontend 故障分流 | 已实施 | 共用 apt 阶梯，Go 分层且校验 SHA256；固定多架构基础摘要，去掉外部 frontend；首次缓存失效单列冷构建 |
| 自动阶段计时、固定日志、总预算及真实 ready 判定 | 已实施 | REQ-0185：300s 自动核心预算、进程组取消、逐阶段日志、严格 health＋Docker healthy；真实冷构建未通过，未声称 5 分钟成功 |
| preserve 核验独立于兼容 hook 的失败路径 | 已实施 | 核验在 hook 前执行；构建／健康失败的退出路径补做，独立 30s 清理上限 |

上述代码改动来自委托人后续对正式脚本修复的授权；历史恢复实测不自动证明新入口通过，验收以 REQ-0185 后续记录为准。

## 7. 证据指针

- 原构建 BuildKit ref：`desktop-linux/desktop-linux/kvadzcdgqkmttet12xit4zblr`，06:27:19–06:58:27 UTC；原终端任务 `796762`。
- 临时镜像源版 ref：`hda436xd4hnjsp7e6uxuaqpsv`；成功源码重建 ref：`z2fng0ty9nmy3fwd3ayygh0ul`，07:18:00.605–07:18:10.745 UTC。
- Docker 首次 healthy：07:18:43.681 UTC；容器 StartedAt：07:18:13.981 UTC。
- [当次复盘记录](../../inbox/2026-12-04-demo-upgrade-hang-req0183.md)与[完整重跑报告](../../inbox/demo-upgrade-20261204-codex/report.md)在 `inbox/`，属于可删的本机临时证据；本错题已保留必要事实，不依赖临时附件长期存在。
