# p012 腾讯云 MySQL 只读核验与原任务恢复记录

2026-12-28，S3 部分验证。依委托人确认，腾讯云使用 Lucy 现有的阿里云 MySQL 只读连接，每日北京时间 08:00 核验。无可证明源数据完整性的批次记录，数据水位保留未知，核验时间单列。云端未运行 PostgreSQL。

## 两条路径的边界

| 对象 | 本次实测 | 限制 |
|---|---|---|
| 原始交接 | 记录中的交接单 `ho_20261226_1e20d07f`、任务 `job_f862f393850a`、产品 p012 对应 demo-postgres | 本机工作树、可用队列、临时目录、相关历史卷及云端可读 Moz 目录均未找到原任务文件。远端只读恢复预检返回 missing_original，未建单或改写队列 |
| 云端源表核验 | 腾讯云上部署 Moz 试点到用户目录 `~/moz`，只读连接 `mysql-aliyun` 指向 `dataforai.superstore_orders`。复核 6 组，差异 0 | 验证的是原始数据上两种计算的等价性。没有拿本地四组结果跨环境比较，没有验证 MySQL 下游成品或重新授予消费权限 |
| 生产路径 | 原受管环境及签收仍需复核。旧卡的时区计划已更新，未替换原始来源 | 未启用生产 DAG，未批准版本，未在云端执行 PostgreSQL 模型、跨库传输、写入 RDS 或发布成品。演示库前次联调见[隔离回放](2026-12-28-lucy-moz-p012-replay.md) |

## 云端运行与取证

- 云端校验代码来自 Moz 分支 `fix/p012-managed-acceptance-20261228` 的 `5d4606f`。已校验部署文件摘要。调用 `dw explore dataforai.superstore_orders --order-count-check --json`，仅在 MySQL 模式下复用同机 Lucy 的只读连接和既有表范围。唯一一条查询按 region 比较 COUNT(DISTINCT order_id) 与 region、order_id 去重后按区域统计非空订单数。无组阻断，有差异失败。输出不含区域名、订单号或凭据。
- 首次只读探查 16:25:12，脚本复验 16:26:02，模拟精简调度环境复验 16:27:31（均为北京时间），均为 6 组、0 差异。最后一轮回执为 `execution=verify`，`checked_at=2026-12-28T16:27:31+08:00`（精确至秒），`data_as_of=null`，`freshness_state=unknown`。
- 主机时区 Asia/Shanghai，cron 服务 active。用户 crontab 只增加一条带 `moz-p012-mysql-verify` 标记的任务，已核对原条目保留。主机 cron 为 `0 8 * * *`，与产品卡在 UTC 下的 `0 0 * * *` 等价。Airflow 2.10.5 只做时间表计算，未注册第二条任务。用独立临时目录验证并发阻断、失败回执和同日成功去重。
- 首次自然触发应为 2026-12-29 08:00（北京时间）。在主机核对 `~/moz/logs/p012-daily.log` 与 `~/moz/state/mysql-p012/2026-12-29.json`。要求日期匹配、execution=daily、result=PASS、groups>0、mismatches=0。未取得该回执前，不能认定次日已通过。操作说明在主机 `~/moz/mysql-p012/README.md`。

## 时间与回归

- Moz `0dde5a0` 修正缺乏来源绑定的产品可能继承其他任务同步时间的问题。只读 SPI 的 data_as_of 来自匹配水位，gate_summary.checked_at 来自该产品的 dw check 证据。云端源表探查的 checked_at 只记在探查回执中，不冒充 dw check 或生产运行时间。
- `uv run --frozen pytest tests/test_spec006_lifecycle_spi.py -q -k scoped_watermark` 修复前 3 项失败，修复后 3 项通过。`uv run --frozen pytest tests/test_explore.py -q -k mysql_regional` 新增前 1 项失败，新增后 1 项通过。
- Moz 全量 522 项通过，2 项 Excel DAG 容器测试按环境跳过。Ruff、产品卡、标准及文档检查通过。本机独立 PostgreSQL 演示环境回归 dw check p012 通过，Lucy 后端调用本机 Moz SPI，实时与缓存均保留核验时间且水位为空。没有以本机结论替代云端结果。

## 原单恢复条件

需要原工作区的 `.moz/jobs/ho_20261226_1e20d07f.json` 与配套状态备份，或可核对出处的原始 Lucy 交接包。只读预检核对任务标识、交接时间、来源、列和产品卡，不以重放产生的相同编号代替原件。若决定把 MySQL 作为正式新来源，需独立移交并复核相应模型、权限和审批。两条来源不共用审批记录。
