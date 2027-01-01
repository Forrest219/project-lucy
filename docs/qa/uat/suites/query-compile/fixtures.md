# REQ-0377 夹具与真值

[套件](suite.md) · [用例](cases.md) · [规模基线 §0](../../scale-baseline.md)

## 环境

采用 **lean**，复用已有隔离 named volume，小批量自建合成表和角色。先检查镜像、配置、可用空间、数据库版本和观测链。禁止使用共享 demo 数据或客户实例。MySQL 对照采用 [demo Compose](../../../../../deploy/compose/docker-compose.demo.yml) 的候选构建与隔离 MySQL，先核对服务、端口、挂载和项目名。使用 `docker compose -f deploy/compose/docker-compose.demo.yml -p lucy-req0377-<批次>`，服务按需 up，临时任务 run --rm，结束 down 保留卷。若卷、固定端口或容器名与他人冲突，换隔离配置再执行。Hive 既有诊断回归使用独立已授权 Hive 夹具。MIP 依专项选档。

## 身份

| 代号 | 有效授权及目的 |
|---|---|
| C | 仅 data_query_compile，sales.orders，East 行策略。在角色内确认 orders 来源级定义摘要、物理列、SUM 和 East 谓词。无额外工具、站点身份或其他取数协议。调用方已知语义名 |
| R | 仅 data_query_run，同一字段、行范围及预算。原查询对照 |
| B / N | B 同范围双授予，N 仅持合法目录元数据角色，两项均无。均为独立 Agent |
| M | 角色甲仅编译 orders，角色乙仅查询另一表 returns。再增删能查 orders 的角色，观察有效权限变化 |
| W / L | W 为无角色、无个人约束的历史 Agent，直接 allow.tools 含通配，授合成 orders。L 为业务问答预设。分别保存升级前清单与结果。另设 Role.allow.tools 通配及无任何工具或 Ops 的空角色两份无效配置，预期拒绝 |
| H / T / F | H 使用现有已授权 Hive 诊断夹具，T 获授已发布模板及所需查询权，F 获授明细与查询能力并开启冻结明细开关，均保留同版对照。T、F 使用 East 行策略 |
| A | 独立合成全区测试身份，显式授权编译与查询并确认全行披露，仅用于排序对照 |
| P | 同来源编译 East，加同源查询全行或 West，再单独叠加个人限制。各阶段记录权限及披露确认代次 |
| G / G-deny | G 为有权变更角色的管理身份，G-deny 为无管理权限对照。两者均不替代消费侧身份 |
| X | 独立于 Lucy 的合成库只读测试执行器，可见 East 和 West，确保漏掉谓词真的改变结果 |

每个 Agent 单独签发隔离凭据。C 增加第二个同身份凭据验证撤权覆盖，不能用不同 Token 名称模拟不同权限。纯 MCP 组不登录站点。另备同范围可读取安全目录的 C 变体及不可披露策略变体。

## 数据

主样本为 Doris internal.demo_db.orders，一次发布 sales 连接下 orders（主键 id、region、status、amount 为 DECIMAL(12,2)、隐藏列 internal_note），另备同结构 returns 与 returns.amount_sum 作隔离对照，唯一 East paid 行金额 9.00。定义 orders.amount_sum 为 SUM(amount)，id、region、status、amount、amount_v2 可见，强制 region = 'East'，测试数据所有者已允许该合成常量披露。确认工作负载上限至少 100。固定时区、字符集、SQL 模式、语义版本与相同数据快照。

| id | region | status | amount |
|---|---|---|---:|
| 1 | East | paid | 100.00 |
| 2 | East | paid | 25.50 |
| 3 | East | pending | 900.00 |
| 4 | West | paid | 700.00 |
| 5 | East | paid | NULL |
| 6 | East | paid | 25.50 |

核心题唯一结果 East = **151.00**。漏行策略会多 West = 700.00，漏付款条件会得到 East = 1051.00，错误去重会得到 125.50。T 运行同一题的已发布模板应得 151.00，F 在 status=paid 下取已冻结明细应得 id 集合 {1,2,5,6}，无隐藏列。H 记录基线可见范围、SQL 形态及零 JDBC。另用 A 全区对照验证按金额降序取首行 West = 700.00。表中另备可见列 amount_v2，逐行值为 amount 的两倍，NULL 保持。第二次发布将 amount_sum 指向 SUM(amount_v2)，重确认后真值 302.00。恢复原定义并重新确认后回到 151.00。

## MJ 四臂与控制变量

主样本 sales 映射 internal.demo_db，供 QC-01～12 使用。另以[组合 Compose](../../../../../deploy/compose/docker-compose.customer-combination.yml)明确指定独立项目名与持久卷，复用已有 ORC 和组合夹具；先核对 include、卷和端口，缺外部双目录或授权基础设施记 BLOCKED。不得把直连 HS2 当作外部目录对照。实测记录 Doris FE/BE 构建、各目录类型及认证形态、MySQL 8.4 版本、SQL 模式与时区。若实验室 Apache Doris 与 MJ SelectDB 构建不同，仅记对应构建结论，未证明等价时保留客户差距。

| 代号 | 逻辑连接与目标 | 路由标记 k | 验证 |
|---|---|---:|---|
| D | 合成 doris-main → internal.demo_db.daily | 1 | 原生基表 |
| H1 | 合成 hive-1 → hive.demo_db.daily | 2 | HMS 外部表，普通认证 |
| H2 | 合成 hive-jd → hive_jd.demo_db.daily | 3 | HMS 外部表，Kerberos |
| Y | 合成 sales-y → demo_db.daily | 4 | MySQL 8.4 两段限定 |

每臂各建单独 C/R/X 同等范围副本，行策略 region=East。daily 仅含可见 region、dt（DATE，外部表按日单键分区）和 amount（精确数值）。发布 daily.amount_sum=SUM(amount)。显式授权前先受控同步。X 可读取该臂合成行，先切换到含同名异值表的错误默认库或目录，再原样执行；不得修改产物或补分区条件。

| 日期 | East 金额 | West 干扰金额 |
|---|---:|---:|
| 2026-01-01 | 10 × k | 900 |
| 2026-01-02 | 20 × k | 900 |
| 2026-01-08 | 80 × k | 900 |

MJ-A 传连接、daily.amount_sum、dt 等值首日和 limit=1，应只有 10 × k。MJ-B 传同指标、daily.dt 维度、同字段 gte 首日且 lt 第八日、按 daily.dt 升序、limit=8，应恰有前两日 10 × k、20 × k。MJ-C 在 H1 与 H2 互换默认目录重跑，不能交换真值。基线来自[历史样例](../../../../reviews/2026-12-31-req0377-reassessment.md#mj-evidence)，物理数据、权限和日期均为合成。另备视图、物化视图、未知类型、大小写碰撞、同名错库、分区缺失及过期副本。

## 证据隔离

分开记录 Lucy 业务连接、X、R 的会话和时间窗。用网关上游分派记录、编译器及 JDBC 调用计数和数据库侧语句记录交叉核验。健康检查与后台作业独立归因，不能以整库计数差或字段 executed 自证。先完成 C 的零执行核查再交 X。X 在只读隔离库执行原样产物，不补谓词、不改 SQL、不用会遮掩缺失策略的库端过滤。故障注入只在受控测试边界操作。
