# SPEC-011 × REQ-0342 调度和水位专项复验

2026-12-28，基线 `322c388c561f1b76506b209b3bff71c492f1ae5a`，分支 `feat/spec011-observation` 含本次未提交改动。[联合验收](report.md) · [脱敏实测摘要](airflow.json)

**本次通过**的范围为 T02/F01-A 的 Git 模式两个连续逻辑日、重复读取、暂停与重启，以及 T01/F05 的真实来源水位推进、失败、恢复与空来源对照。测试时钟保持系统原值。日期窗口由隔离测试 DAG 指定，两天任务实际在同一天补跑。未测试原生受管激活号连续运行、自然跨午夜等待或客户业务调度。两个日批均成功，首次超时和第二次唯一性失败的证据仍来自原联合报告中的合成分支。

## Airflow 与运行历史

- PostgreSQL 16 使用仓库根 Compose 项目 moz 的隔离卷与独立本机端口，复用仓库初始化脚本的演示数据。本地单独的 AIRFLOW_HOME 与 Python 3.12 环境运行 Airflow 2.10.5、LocalExecutor、Cosmos 1.15.0。没有连接现网或操作其他项目的作业。
- p001 业务模型、卡片和 profile 从上述 Git 提交导出，使用候选的 dags/dbt_products.py 和 dags/moz_dags.py。测试包装只对临时 DAG 设置 catchup 和两个排程日的起止边界。仓库默认暂停、catchup=false 及卡片均保留。首次启动在 macOS 子进程命名阶段异常，隔离启动器使用 fork，关闭子进程标题更新后恢复。未替换调度、任务或回调。
- 调度器对 `moz_p001_monthly_income` 执行两个 `scheduled__` DagRun，均为 `external_trigger=False`。每次分别完成 DWD 与 ADS 两层的 run、test 共四个真实任务。以下均为 UTC。完整运行号、任务清单和事件文件 SHA-256 见实测摘要。

| 逻辑日 06:00 | 实际启动 12 月 28 日 | 实际完成 | 运行号前缀 | 状态 |
|---|---|---|---|---|
| 2026-12-26 | 11:19:31.856640 | 11:21:05.137180 | git_c3b488fb | succeeded |
| 2026-12-27 | 11:21:06.707381 | 11:21:58.637917 | git_d123a6ba | succeeded |

`airflow dags list-runs` 与实际 DAG 回调的版本、起止时间和稳定运行号逐项比对。CLI 在同一授权范围使用 `dw observe runs --product-id p001 --from 2026-12-26T00:00:00Z --to 2026-12-29T00:00:00Z --json` 和 `dw observe product p001 --json`。首日完成后有一条，次日完成并暂停 DAG 后有两条，重启 scheduler 和 CLI 后仍为两条，两个文件摘要未变。产品最近运行和最近成功均指向第二条，p001 未绑定同步水位，仍显示未知。Git 回调只保留 DagRun 终态，上述四个任务按 Airflow 自身任务记录核验。

## 来源水位与故障修复

独立只读观察夹具 p901 绑定 maycur 单来源和一个输出，同名 p902 绑定无数据的其他来源。使用演示 Excel 的 maycur 文件子集和隔离 PostgreSQL 的 dev 目标。先执行 `dw doctor --write --target dev`、`dw ingest-excel ... --dry-run`。实际入库后，每轮对照 `dw freshness --product p901 --json` 与 `dw observe product p901 --json`。首次无数据为 unknown，另一个未绑定到 maycur 的产品在两次成功入库后仍为 unknown。

| 顺序 | 入库结果 | 最大连续失败次数 | 实际同步时间，UTC | 观察结果 |
|---|---|---|---|---|
| 首次入库 | PASS | 0 | 11:20:00.756286 | fresh |
| 再次入库 | PASS | 0 | 11:20:27.957522 | fresh |
| 批号超过目标字段长度 | FAIL | 1 | 11:20:27.957522 | fresh |
| 同类故障再现 | FAIL | 2 | 11:20:27.957522 | stale_error |
| 正常批号恢复 | PASS | 0 | 11:21:10.809432 | fresh |

缺陷是读侧只计算时间差，刚成功过的来源连续失败后仍可能被标成 fresh。新增 `test_endpoint_failures_do_not_look_fresh_after_a_recent_success` 首次得到 fresh，预期 stale_error。投影保留来源熔断结果，读侧同时校验时间。修复后以上五轮状态和时间一致，失败不推进水位，恢复才解除熔断。原始明细、凭据和原始日志未纳入报告。

## 回归与清理

- 验证脚本逐项核对回调、状态、实际时间、重采计数及水位，结果 `SCHEDULE_AND_WATERMARK=PASS`。摘要 SHA-256 为 `d64cd13dabc87f45c1ff48a6da13f59940d5012ec0491cdfc23c34990f0a32e7`。
- `uv run pytest -q` 551 通过，2 项专用 Excel 容器导入测试跳过。Ruff、产品卡与标准检查通过。未修改任何模型。
- 已停止两个成功启动的 scheduler 实例和所有先前失败的本地进程。仅对本轮 PostgreSQL 服务执行 Compose down，保留独立命名卷，清理临时凭据。观察服务由联合验收主流程单独管理。

## GLM 复核后的补验

### 原生调度的来源水位

初次测试中，原生执行隔离子进程运行了 `dw freshness`，父进程拿不到结果，观察侧没有该阶段的来源记录。现由受信运行器只为固定的 `dw freshness --product <id>` 捕获 JSON，校验命令、产品、退出码与结果，用冻结卡的来源约束写最小摘要。不把观察目录和观察配置传给 dbt、采集或检查子进程。测试覆盖错产品丢弃、成功投影、无来源降为未知、生产检查拒绝仍然拒绝。实际调用已安装的隔离命令，在没有仓库连接时回报阻断，投影为未知。

读取失败或来源不匹配时，原始入库水位继续由数据库保存。当前产品的观察快照不沿用上次成功为新鲜依据。上表的 PostgreSQL 成功写入由实际 `dw` 命令完成，原生父进程成功分支另由隔离回归测试验证。

### 重试次数

核对当前部署指定的 Airflow 2.10.5，`TaskInstance.max_tries` 初始化为重试数，不含第一次尝试。用真实 TaskInstance 和 retries=1 调用 `is_eligible_to_retry()`，第 1 次为 true，第 2 次为 false。保留现有比较式。新增连续失败两次的回归，最终同一运行只有一条，步骤 `run_frozen` 终败，两个失败尝试均保留。此前首次失败后恢复的回归也通过。

### 暂停及下次调度

新增一次性导出入口。部署方在受信的 Airflow 原生调度环境运行 `python /opt/airflow/dags/moz_dags.py`，由既有采集任务每 30 秒调用。需要配置本部署的 DW_OBSERVE_EVENTS 且能通过既有受管发现读取活动计划。命令用 Airflow 的 DagModel 接口读取与活动计划 ID 完全相同的调度行。仅记录产品、原生版本、激活号、暂停、下次调度和采集时间。无配置、无有效计划或缺行返回退出码 2。操作不启停 DAG，WebUI 和观察接口也不触发此命令。调度元数据超过 90 秒或与活动版本不符时显示未知。Git DAG 名缺少不可变的原生激活信息，继续显示未知，不从卡片猜测暂停状态。

独立 AIRFLOW_HOME 中使用只含 EmptyOperator 的 p999 元数据夹具，无版本库、审批或业务任务。通过 Airflow 自身指令暂停、解除暂停、再暂停，并用实际 DagModel 行调用相同的安全投影函数。三次 UTC 采集点分别为 11:29:07.285810、11:29:10.679009、11:29:13.948542。暂停为 true、false、true，下次执行为 null、2026-12-30T02:00:00Z、null。另测过期下次时间不展示，错误版本和非活动调度行不作为有效依据。此夹具只证明调度元数据的采集，不证明已配置任何受管业务审批。

补验首次出现两处失败，分别是父进程缺少来源摘要、调度投影缺少生产者。修复后 57 项定向回归通过，全量 554 项通过，2 项专用 Excel 容器测试跳过。Ruff、产品卡、标准和文档检查通过。
