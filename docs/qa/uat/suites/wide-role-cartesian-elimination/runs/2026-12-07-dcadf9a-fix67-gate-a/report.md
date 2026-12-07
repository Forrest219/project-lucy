# 2026-12-07 fix6／fix7 独立候选复验

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-07（UTC+8） |
| 需求／套件 | REQ-0172、REQ-0171 T01B／UAT-SUITE-WIDE-ROLE-CARTESIAN |
| 候选 | `codex/wrc-fix67` · `dcadf9a825eca8b8e92d2c05c34012d1bb75e2bf` · `gitDirty=false` |
| 基线 | 已过 Gate A 的 `e59f9994193ae39d6f366ac60ec422ad55ec1c25` |
| 镜像 | `project-lucy:wrc-fix67-dcadf9a` · `sha256:a1af8907a9efc2257c612d64d675a84b66a937dbcdb4a49726cded80f8a656b4` |
| 拓扑 | 独立 Compose `lucy-wrc-fix67-next`，split WAL，Lucy 2 CPU／4 GiB；独立 Lucy 与 MySQL 数据卷 |
| 范围 | Gate A 服务端及前台 Chrome，WRC-02 谓词及落盘，WRC-03 暖预览及严格复算对照，WRC-07 前台 Chrome 和 MCP |
| 同基线对照 | [Gate A](../2026-12-07-e59f9994-gate-a/report.md) · [WRC-03 及 fix6／fix7 逐项失败对照](../2026-12-07-e59f9994-wrc03/report.md) |

fix6／fix7 采用此前对照验证过的合并解析，从 `e59f9994` 叠入 11 个文件的改动。重新构建镜像，克隆上轮 WRC-03 数据卷后复验。 [候选](evidence/environment/candidate.txt) · [容器限制](evidence/environment/identity.txt) · [健康响应](evidence/environment/health-identity.json) · [Compose 覆盖配置](evidence/environment/compose.yml)

## 分项结论

Gate A（WRC-01）服务端与前台 Chrome 均通过，WRC-02 的 API、前台边界和定向测试通过。WRC-03 暖预览过延迟门，真实快确认受阻。WRC-07 前台编辑保存通过，纯 MCP 行集正例受阻。追加负载触发两次 RSS 替换，留作连续负载风险。套件现行判定为 FAIL，REQ-0172 处于 S4。

## WRC-R0 规模基线

`target-3m` 检查退出 0。WAL 为 224 个 Role、560 个 Agent、1,683 个凭据。Gate A 用 2,800 表宽 Role，WRC-03 用单独的 200 表宽 Role。两者均有 200 张同组共享谓词表、1 条组级谓词和 20 个引用 Agent。 [规模预检](evidence/environment/scale.log) · [WAL 检查](evidence/environment/wal-check.json)

## Gate A／WRC-01

本跑次每次容器冷启就绪后保留 70 秒观察窗，涵盖 60 秒维护周期。写入按同负载顺序执行 1 次空操作、3 次宽预览、10 轮宽绑定与权限收窄，请求间隔 15 秒，尾部观察 45 秒。进程树 RSS 与 supervisor 事件按冷启动和写入窗口分开记录。 [服务端汇总](evidence/gate/summary.json) · [请求对照](evidence/gate/timeline.tsv) · [事件](evidence/gate/all-events.ndjson)

| 服务端检查 | 实测 |
|---|---|
| 冷启动 | 5/5 就绪，用时 10／11／11／11／11 秒，进程树峰值 586.5 MiB |
| 写入 | 24/24 HTTP 200 且 `ok=true`，写入窗进程树峰值 497.9 MiB，宽绑定最近秩 P95 为 3,441 ms |
| 进程替换 | 0 个 `budget_rss_replace`，0 个 `child_replace` |
| 收窄后纯 MCP | 目录只返回 20 张表，查询 `t_00001` 成功，查询 `t_00021` 返回 `table_forbidden`。 [MCP 记录](evidence/gate/mcp.json) |

前台 Chrome 为 1920×1080，两轮均为可见且有焦点的页面，第二轮刷新后执行。两轮均出现已保存提示。PATCH 的 `patch.allow` 始终为 2 个选择器／2,800 张表，共享组 200 个表名／1 条谓词，无伪 `sourceName`，重复保存后的授权配置一致。服务端确认体回显含 `sourceName`。 [浏览器原始记录](evidence/wrc01/wrc01-browser.json)

| 轮次 | 打开到可编辑 | 保存到审阅 | 确认到保存完成 | 行约束预览 API | dryRun PATCH | 提交 PATCH |
|---|---:|---:|---:|---:|---:|---:|
| 第 1 轮 | 1,354 ms | 5,332 ms | 6,844 ms | 200／7,273 ms | 200／4,602 ms | 200／5,906 ms |
| 第 2 轮 | 1,864 ms | 3,906 ms | 6,428 ms | 200／4,064 ms | 200／3,222 ms | 200／5,575 ms |

WAL 复读确认了第 2 轮描述以及 2,800 表、200 表一条谓词的配置。 [复读](evidence/wrc01/persisted-role.json)

## WRC-02 谓词、绑定与上限

| 200 表试项 | 结果 |
|---|---|
| 共享 1／5 条 | 两者预览 HTTP 200，返回确认的表数均为 200。5 条保存 200、运行确认和复读均成立 |
| 精确重复 | 3 条输入折叠为 2 条，诊断计数 3／2／1，提交 200 并复读 2 条 |
| 32／33 条 | 32 条预览通过。33 条预览、提交均为 HTTP 400 `INVALID_ROLE`，报告 33／32 上限，读回对象版本保持一致 |
| 操作和值类型 | 6 条输入保留 6 条，含数值／字符串同值、布尔、大小写及 `eq`／单值 `in` |
| 模板与内联 | 1 条模板加 32 条内联形成 33 条，预览和提交均报真实超限，零写入 |

恢复后，以 9 秒检查间隔执行，较密集的首次尝试单独保留。候选定向复测 5 个文件／77 项通过，含字段绑定 200／1,000 次、200 个分桶、值类型与规范化断言。候选和父提交的 typecheck 均有相同的 4 条凭据路由／测试类型错误，按相同命令复跑，日志逐字节相同。 [间隔复验](evidence/wrc02/wrc02-paced.ndjson) · [定向测试](evidence/environment/unit.log) · [候选 typecheck](evidence/environment/typecheck.log) · [父提交 typecheck](evidence/environment/typecheck-parent.log)

前台 Chrome 有焦点，导航到行级策略编辑器 3,769 ms。编辑 33 条后点保存，934 ms 观察到拒绝，预览 API 880／886 ms，dryRun PATCH 854 ms，均 HTTP 400。重开编辑器仍有第 33 条草稿，发出的提交 PATCH 为零。 [浏览器计时](evidence/wrc02/wrc02-browser.json) · [草稿保留](evidence/wrc02/draft-retained.png)

## WRC-03 暖预览与权威证明

| 场景 | 有效样本／尝试 | P50 | P95 | 判定 |
|---|---:|---:|---:|---|
| 仅确认响应 | 40／40 | 733.81 ms | 1,197.31 ms | 通过，门槛 1,500 ms |
| 完整展示响应 | 40／45 | 677.27 ms | 922.35 ms | 通过，门槛 1,500 ms |
| 锁内快确认 | 0 | — | — | BLOCKED，门槛 100 ms |

每种响应预热三次，分别串行采样到读完整响应。按最近秩计算 P95。每个有效请求确认 200 表 × 20 个可达 Agent。保留策略将一批完整展示样本的追踪行数裁切到低于 550,000；该批五次 HTTP 200 全部排除并补采。 [原始样本](evidence/wrc03/wrc03.ndjson) · [统计](evidence/wrc03/wrc03-summary.json)

普通预览路由传入操作者及项目等绑定字段，未提供 `authorityProof` 或 `authorityMint`。凭据库存入客户端可回传的 `previewProof`，其中缺少服务器确认快路径所需的权威证据。保存路径已尝试构造权限复合证明，内容围栏仍由默认值 `not_managed` 判定。持有发布与连接锁只证明同一写窗口内的本地互斥。证明还需对当前预览真正读取的发布输入建立受管理的同代链路。

容器内对 `/data/lucy` 直接执行生产 `readPublishAuthority`，返回 `unavailable / baseline_missing`。WAL 和运行版本可用的夹具仍缺已激活发布基线。 [发布权威实测](evidence/wrc03/publish-authority.json)

同一 200 表 × 20 Agent 夹具上一笔严格复算保存返回 HTTP 200，已写入 WAL 并取得运行确认。HTTP 全程 3,831 ms，现有局部 `verifyMs` 为 693.3 ms。 [保存记录](evidence/wrc03/strict-control.ndjson) · [因果计时](evidence/wrc03/strict-causal.jsonl)

现有 `verifyMs` 在锁内部分基线复核后开始，在 RACS 最终校验前结束。完整计时和 WAL Role PATCH 的最小真实接线待确认后实施，随后在同一夹具补跑至少 40 个有效快确认样本。 [实施方案](../../../../../../plans/lucy-20261207-row-policy-fast-confirm-authority-plan.md)

## 追加负载观察

暖预览的密集批次触发三次准入暂停。第三次于 15:21:34 开始，15:22:24 恢复，期间启动的严格复算与 WRC-02 第一次探针未进入有效保存。在同一进程上恢复后再次执行严格复算和连续 WRC-02，15:24:08 严格保存已提交且确认，15:24:09 控制面进程树到 684,961,792 B（653.23 MiB），超过 640 MiB 替换线并触发一次 RSS 替换。WRC-02 出现 HTTP 429 `WORKLOAD_CAPACITY_BUSY` 及连接重置。进程于 15:24:27 就绪。间隔版 WRC-02 API 和前台上限复验均有有效业务结果，随后 15:28:50 进程树达 677,769,216 B（646.37 MiB）并发生第二次替换，15:29:08 就绪。两次替换均在 Gate A 服务端和浏览器取证窗口之后，保留为候选的连续负载风险。同基线此前只跑了不同的负载编排，该观察的归因仍待同编排对照。 [Supervisor 事件](evidence/gate/post-server-events.ndjson) · [中断请求](evidence/wrc02/wrc02-burst.log)

## WRC-07 多表共享个人行限制

前台 Chrome 恢复后在 `uat_agent_002` 保存 1 个来源组 × 40 张表 × 1 条谓词。可见且有焦点，导航到编辑器 3,678 ms，点保存至确认 2,637 ms，确认至完成 3,716 ms。预览及提交 PATCH 均 200，接口为 1,812／3,357 ms，提交收到运行确认。 [浏览器与请求](evidence/wrc07/wrc07.json) · [保存画面](evidence/wrc07/saved.png)

在克隆库的三张表各放入 `c0=1`、`c0=9`，分别覆盖角色行限制、个人行限制、无这两类限制。表达式形式被已有的 scoped 查询形状保护拒绝，表外正对照返回 2 行。更换为标准维度查询，三个来源均报 `field_exposure_unavailable`，缺已激活定义与执行代次证明。再查命名指标，KTX 返回夹具没有预定义 `row_count`。个人行限制的真实 MCP 正向行集待独立取证。 [物理行夹具](evidence/wrc07/wrc07-fixture.tsv) · [形状负对照](evidence/wrc07-mcp-expr/wrc07.json) · [维度查询](evidence/wrc07-mcp-dimensions/wrc07.json) · [命名指标](evidence/wrc07-mcp-measures/wrc07.json)
