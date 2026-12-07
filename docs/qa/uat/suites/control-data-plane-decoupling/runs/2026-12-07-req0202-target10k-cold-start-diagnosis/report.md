# REQ-0171 D171-06 万表分进程冷启动诊断

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-07 |
| 归属 | [REQ-0171 D171-06](../../../../../backlog/entries/REQ-0171-control-data-plane-decoupling.md#uat-缺陷登记2026-12-06先登记再修) |
| 对靶 | [REQ-0202 HWS-06](../../../high-watermark-503-504-stress/cases.md#hws-06--万表冷启动稳态与-5000-表宽角色打开sc-06) |
| 候选 | `e59f9994193ae39d6f366ac60ec422ad55ec1c25`，镜像 `sha256:b8d4c0318323c1bf9f0aea018edb9e2f268b0462485b6876ea220af1208a2551` |
| 环境 | 专用 Docker 项目 `lucy-retest-10k`，split + WAL，2C/4Gi，20,001 张发现表、8,015 张启用表、5,000 表宽角色 |
| 取证范围 | 万表首次分进程就绪的诊断，供 D171-06 修复回归和 HWS-06 复验使用 |

## 纯镜像对照

第一次分进程冷启动在监听前两次触发控制面子进程 RSS 替换，实测进程树 **645 MiB、665 MiB**，超过默认 **640 MiB** 阈值。容器 `OOMKilled=false`、容器重启计数为 0。首次替换在控制面子进程启动约 36 秒后发生，代理在此之前已报 `missing_confirmed_policy_preparation`。第三代控制面才进入就绪，首次 HTTP 200 出现在容器启动约 132 秒后。

证据见 [镜像与资源](evidence/combined-e59f9994-identity.txt) · [启动和替换事件](evidence/combined-e59f9994-milestones.log) · [就绪采样](evidence/combined-e59f9994-readiness.tsv)。

## 分阶段对照

同一镜像与数据卷用只读绑定的启动阶段标记复跑。控制面主进程在 `reloadCatalog` 阶段约 26.1 秒内由 **230 MiB 升到 414 MiB**。该阶段的进程树曾达到 **590 MiB**，触发 576 MiB 准入暂停。审计库预热时主进程 RSS 基本持平，策略准备与发布后约 457 MiB。带标记的这一轮首代就绪。纯镜像回归仍需验证启动时序下的峰值和具体分配对象。

纯镜像两次替换均早于监听。分进程追踪清理在控制面监听返回后注册，首轮间隔 60 秒。夹具补齐保护证据后，原生清理验证保留 550,000 行，纯镜像照样发生替换。

证据见 [阶段标记](evidence/phases-e59f9994-milestones.log) · [阶段采样的就绪记录](evidence/phases-e59f9994-readiness.tsv) · [原生追踪清理](evidence/trace-retention-result.json)。
