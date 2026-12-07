# 错题：控制面 RSS 冲线——堆上限从未生效、辅助子进程无界、一次写入把同一份配置重算十余遍

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-07 |
| 标签 | `contract-stack` · `gate-gap` · `ops-delivery` · `sev-high` |
| 环境 | 本机隔离 Docker `lucy-rss`（`target-3m`，2C/4Gi，默认 576/640 MiB 阈值）；基线 `lucy-v0.40@d1d12d01` |
| 相关 | [REQ-0171](../backlog/entries/REQ-0171-control-data-plane-decoupling.md) · [REQ-0172](../backlog/entries/REQ-0172-wide-role-cartesian-elimination.md) · 分支 `fix/control-plane-rss-watermark`（`0c315f3e`…`d07a06ed`） |
| 状态 | `mitigated`（工程侧 Gate A 通过；两条需求的测试台判定仍是 FAIL，未重跑 UAT 套件） |

## 1. 症状与影响

- `lucy-control-plane` 冷启动进程树 RSS 640–730 MiB，supervisor 按 `budget_rss_replace` 反复替换控制面；宽 Role 写入期间 10 次替换、8 次请求中 7 次失败，写后常驻 627–648 MiB 不回落。
- 影响治理方的宽 Role／Agent 保存（控制面被替换时 30–60 s 不可达），并把 REQ-0171 CDP-08、REQ-0172 WRC 测试台压成 FAIL。

## 2. 复现要点

`target-3m` 夹具、默认阈值，冷启动 5 次 + 对 `uat_agent_001` 做 10 轮 bind（小→宽 Role）／narrow（宽→小），容器内按 supervisor 口径（全部后代 VmRSS 之和）200 ms 采样。

## 3. 根因

| 层 | 根因 | 实测 |
|---|---|---|
| 合同 | supervisor 只在 `argv[0]` 是 node 时注入 `--max-old-space-size=384`；控制面经 bash 包装脚本启动，堆上限从未生效 | `heap_size_limit` 2096 MiB（应 432）；一次空 PATCH 长 288 MiB，几乎全是未回收 V8 页 |
| 实现 | ktx 状态探测、诊断收集是完整 Node 子进程，无堆／arena／线程池上限，且 60 s／10 s 定时撞在一起 | 各 107–165 / 84–140 MiB，叠加冲过 576 |
| 实现（随数据量） | 审计清理 `selectPurgeCandidates` 每分钟把全部 trace id `.all()` 读成对象 | 50 万行库 Worker +255 MiB，空库 +35 |
| 设计 | 一次管理写入各层各自从头推导同一份 0.5 MiB 访问配置：YAML 渲染 10 遍、从盘重读并解析约 7 遍、摘要多遍；实际只涉及 2–3 份不同原文 | 一次宽 bind 分配 3.29 GiB |
| 实现 | 冷启动 2 MiB manifest 解析两遍 | 并入 `readCatalogYaml` 共享 |

空闲常驻拆解（修后 247 MiB）：V8 堆 88、glibc malloc 约 90、node 代码页 47、其余 <15。

## 4. 为何漏检

- 预算门禁只验「supervisor 发了参数」，没验子进程实际 `heap_size_limit`；包装脚本把参数吞掉，单测全绿。
- RSS 只看总数，没按进程与映射类型拆，周期子进程叠加与审计 Worker 被算成「控制面主进程膨胀」。
- 写路径各层的「重新读、重新解析、重新算摘要」各自合理（fail-closed），没人统计一次请求里同一原文被处理了几遍。

## 5. 举一反三

1. 资源上限类合同必须在**目标进程内**读回生效值（`v8.getHeapStatistics().heap_size_limit`、`/proc/<pid>/environ`），不能只断言父进程传了参数；经包装脚本启动的子进程要单独覆盖。
2. 内存问题先拆：按进程、再按 V8 堆／malloc／文件映射拆，再用采样分配剖析找函数；拆不开之前不改阈值。
3. 周期辅助任务（子进程、Worker）共用一个后台槽，写入期间不启动；任何「每分钟扫全表」都要流式或分页。
4. 「每次都重新验证」与「每次都重新计算」是两件事：读持久数据、比对摘要要每次做；对相同内容的纯函数（渲染、解析、摘要）在一次操作内只算一次，键用内容本身，调用方拿独立副本。
5. 去重降的是分配与延迟，不一定降峰值；峰值由同一时刻在世的对象决定，要单独量。

## 6. 后续动作

| 动作 | 状态 | 说明 |
|---|---|---|
| 堆上限经包装脚本生效、辅助子进程限定、manifest 共享解析 | 完成 | `0c315f3e` `6c1220e1` `2c3f319a` |
| 写入期辅助子进程让路、后台单槽、审计清理流式扫描 | 完成 | `3ed77e7b` `4a3fe5be` `a4fcbcb6` |
| 一次管理写入内规范链与 access.yaml 解析去重 | 完成 | `39c2db18` `f5d4c955` `d07a06ed` |
| REQ-0171 CDP、REQ-0172 WRC 测试台重跑 | 未开 | Gate A 不代替 UAT；WRC-03 预览 P95≤1.5 s 硬门预计仍不过 |
| 再降写入峰值（传不可变快照而不是文本）／压常驻（控制面 `MALLOC_ARENA_MAX`、ktx 探测不再起完整 Node） | 未开 | 需评估，登记 ≠ 授权 |
| 冷启动余量（推迟首次 ktx 探测会推迟 health 变 ok） | 未开 | 行为变化，待委托人确认 |

## 7. 证据指针

Gate A（默认 576/640，每版 5×冷启动 + 10 轮 bind/narrow + MCP 收窄探针）：

| 版本 | 冷启动峰值 | 循环峰值 | ≥576 | pause／replace | 写入 OK | bind／narrow 中位 |
|---|---|---|---|---|---|---|
| 基线 `d1d12d01` | 641–696 | — | 持续 | 多次 replace | 1/8 | — |
| fix2（前三项根因） | 531–547 | 608 | 1.2 s | 1 pause | 21/21 | 4.6／4.7 s |
| fix4（+单槽、流式清理） | 535–562 | 487 | 0 | 0 | 21/21 | 4.8／4.6 s |
| fix7（+写路径去重） | 547–562 | 494 | 0 | 0 | 21/21 | 2.8／2.6 s |

原始采样、剖析与报告在专项 worktree 的 `inbox/rss/`（临时目录，不入库）：`20261207-control-plane-rss-report.md`、`20261207-gate-a-rerun-report.md`、`out/ga-*`、`out/decomp/*.heapprofile`。
