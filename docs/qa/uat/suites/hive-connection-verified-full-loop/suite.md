# UAT-SUITE-HIVE-CONNECTION-VERIFIED-FULL-LOOP — Hive 数据连接管理面接入与 Docker 实机 `verified` 认证

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-HIVE-CONNECTION-VERIFIED-FULL-LOOP` |
| 总账 ID | **REQ-0197**（`v0.45.0`；原 0.40 波次 4·连接闸，2026-12-08 委托人授权移至 `v0.45.0` 上线） |
| 目标 | 在隔离 Docker HiveServer2 环境中基于冻结样本验证 Hive 作为 Lucy 原生支持对象从「管理面 `/connections` 安全新建／编辑／删除／配置隔离 → 内置受管 Node.js HS2 Thrift Worker 真实连通与分区画像采集 → 发布语义资产与 `lucy_catalog` 披露 → 分区谓词门禁负控（JDBC=0，含精确稳定码）→ 有界等值／前缀／闭区间／非分区表与行策略合取问数及类型保真」全链路闭环，产出 `verified` 实机证据 |
| 合同回链 | [Spec](../../../../specs/lucy-20261206-hive-connection-verified-full-loop-spec.md) v1.4 SC-01–SC-12；[Plan](../../../../plans/lucy-20261206-hive-connection-verified-full-loop-plan.md) v1.4；[数据库支持矩阵](../../../../governance/database-support-matrix.md) |
| 跑次 | 尚无（`NOT RUN`） |

## 必做环境与冻结样本真值

- 本机隔离 Docker（lean 档即可，使用 `deploy/compose/docker-compose.hive-demo.yml`，固定无下划线网络名 `lucy-hive-demo`，含真实 standalone HiveServer2 容器与本地聚合执行引擎，以及 Lucy 内置受管 Node.js HS2 Thrift Worker；**禁止**用合成 mock、Doris／SelectDB 外部 Catalog 冒充，且主镜像不引入 JRE）。
- **冻结样本真值（测试启动前一次性建表灌数，运行期严禁自插自查）**：
  - 二级分区表 `orders_part`（有序分区键 `p1 = dt STRING, p2 = region STRING`；列 `order_id BIGINT`、`amount DECIMAL(18,2)`、`customer_id STRING`）：
    - `dt='2026-12-01', region='East'`：2 行（`amount` `100.50`、`200.25`，含 `order_id = 9007199254740993`；小计 `row_count = 2`、`total_amount = "300.75"`）
    - `dt='2026-12-01', region='West'`：2 行（`amount` `100.00`、`100.00`；`dt='2026-12-01'` 全区小计 `row_count = 4`、`total_amount = "500.75"`）
    - `dt='2026-12-02', region='East'`：1 行（`amount` `150.00`）；`dt='2026-12-02', region='North'`：1 行（`amount` `50.00`；双边闭区间 `dt >= '2026-12-01' AND dt <= '2026-12-02'` 全表合计 `row_count = 6`、`total_amount = "700.75"`）
  - 非分区表 `people_dim`（3 行）：`East`/`West`/`North` 各 1 行。
  - 受控异常元数据表（用于 `HIVE-03`/`HIVE-05` 实机验证 `unknown` 标记与 `hive_partition_status_unknown` 拒绝，不得靠内存伪造放行）。
- 真实前台 Chrome（`1920×1080`），记录浏览器就绪耗时与对应 API 耗时（分列）。
- 纯 MCP 客户端（至少 3 个独立测试 Agent／Token：全量授权角色、受限行策略角色 `region = 'East'`、越权无权角色）。

## 必做用例

| ID | 覆盖面 | 必做断言 |
|---|---|---|
| `HIVE-R0` | 前置与基线 | 隔离 Docker 栈（Lucy + HiveServer2，无下划线网络 `lucy-hive-demo`）healthy；确认 Lucy 容器不含 JRE；冻结表 `orders_part`（6 行，二级分区 `[dt, region]`）与 `people_dim`（3 行，非分区）就绪且能真实执行聚合 SQL；确认非 Doris 冒充；记录 `none`／`nosasl`／`ldap` 三种认证各自服务端版本与探测耗时 |
| `HIVE-01` | 配置隔离、凭据隔离与非法参数拒收 | API 尝试传自定义 JDBC URL／JAR、写模式入参、内联 `password` 字段或 1 字符连接 ID 均被拒绝；新建后核对 `ktx.yaml` 无 Hive 条目、配置仅落盘 `webui/config/hive-connections.yaml`、`ldap` 密码仅落独立 `.lucy/hive-secrets/<connId>-password`（`0700/0600`）且 YAML/审计 diff 零明文、编译进程零 HS2 凭据 |
| `HIVE-02` | 前台新建、编辑回滚、删除与固定只读 | 前台 Chrome 在 `/connections` 选择 `Hive`（默认端口 `10000`，展示 `none`/`nosasl`/`ldap` 与 `HIV25` 专网边界说明）新建连接并连通测试通过，界面不提供取消只读勾选且卡片展示 `Hive`（`translate="no"`）与「预期只读」，卡片上点击「连通测试」展示连通结果（页面加载本身不探测）；连通测试／同步进行中抽屉关闭按钮禁用，Esc 与遮罩点击不关闭；编辑触发 `dryRun` diff 预览，指向不可达端口时探测失败且 `hive-connections.yaml` 完整回滚；新建并删除一个临时 Hive 连接验证配置移除且对应 `.lucy/hive-secrets/` 凭据文件同步清理（记录浏览器与 API 分列计时） |
| `HIVE-03` | 真实 HS2 分区画像采集、页面展示与统一启用表 | 前台触发元数据与分区画像同步：`orders_part` 标注 `partitioned` 及有序分区键 `[dt, region]`、`people_dim` 标注 `unpartitioned`；受控异常元数据表严格标注 `unknown`（不降级为 `unpartitioned`，且不拖垮正常表）；完成带 `partition_keys` 的语义资产发布，并通过统一 `/api/connections/:connId/enabled-tables` 维护启用表（核对仅写入 `hive-connections.yaml`，`ktx.yaml` 无变更） |
| `HIVE-04` | `connection_list` / `lucy_catalog` 披露与 `explain` 零执行 | 授权 Agent 调用 `connection_list` 与 `lucy_catalog` 原生可见 Hive 连接、表、`partitionStatus` 与有序 `partitionKeys`；调用 `lucy_explain_query` 返回编译＋AST＋分区门禁诊断且 `jdbcInvokeCount === 0` |
| `HIVE-05` | 分区谓词门禁精确稳定码与只读负控（JDBC=0） | 对 `orders_part` 与异常表依次测试（全部在 HS2 执行前拦截；有计数字段时 `jdbcInvokeCount === 0`，逐请求核对审计原因及未执行状态）：① 缺分区谓词 → `hive_partition_predicate_required`；② 仅 `LIMIT 10` → `hive_partition_predicate_required`；③ 仅行策略 `region='East'` 无 Agent 分区谓词 → `hive_partition_predicate_required`（严禁被行策略代偿或误报跳级）；④ 跳级约束（仅 Agent 传 `region='East'` 无 `dt`）→ `hive_partition_predicate_skip_level`；⑤ 内联窗口 `PARTITION BY dt` 度量 → `invalid_arguments:lucy_query:measures_expr_forbidden_on_scoped`，分区门禁另有窗口负控单测；⑥ 未启用的 `fault_profile` → `table_forbidden:lucy_hive_demo.fault_profile`，已启用的 `flip_probe` 降级为 `unknown` 后 → `hive_partition_status_unknown`；⑦ DML／DDL／`ADD JAR`／`SET`／`USE`／多语句经原始 `sql`／`query` 提交 → MCP `raw_query_forbidden`，Hive AST 只读及多语句拒绝另由单测验证 |
| `HIVE-06` | 真实 HS2 正例问数（含闭区间）与类型保真 | 全量授权 Agent 经纯 MCP `lucy_query`：① 等值 `dt='2026-12-01' AND region='East'` → `row_count = 2`、`total_amount = "300.75"`；② 前缀 `dt='2026-12-01'` → `row_count = 4`、`total_amount = "500.75"`；③ 双边闭区间 `dt >= '2026-12-01' AND dt <= '2026-12-02'` → `row_count = 6`、`total_amount = "700.75"`；④ 非分区表 `people_dim` 返回 3 行；⑤ `order_id = "9007199254740993"` 与 `DECIMAL(18,2)` 字符串保真零精度丢失；⑥ 以正常慢查询为对照，在观测到 HS2 执行开始后断开 MCP 客户端，核对 HS2 确认 `CANCELED` 与审计 `hive_jdbc_canceled` |
| `HIVE-07` | ACL 与行策略合取 | 越权 Agent 拒绝且 `jdbcInvokeCount === 0`、`access_log.outcome = denied`；受限 Agent（`region = 'East'`）查 `orders_part` 带 `dt='2026-12-01'` 时，行策略与分区边界合取生效，严格返回 `row_count = 2`、`total_amount = "300.75"` 且零 `West`/`North` 行 |
| `HIVE-08` | 可复跑冒烟与矩阵指针／边界口径校验 | `npm run smoke:p0:hive-demo` 退出 0；在 `HIVE-R0`–`HIVE-07` 跑次报告落盘并更新支持矩阵后，核对 `database-support-matrix.md` 已将 Hive 移入 §3 并由 `planned` 晋级 `verified`、对外口径列与 `SYSTEM_HANDBOOK.md`「数据库类型与只读账号」已诚实写明认证范围边界（不含客户专网 Kerberos/Knox 组合，归 `HIV25`），且 `version-matrix.md` §4 仅更新命令指针未造第二状态真源（完成后再整体宣告套件 PASS） |

## 边界

- 代码已合入 `lucy-v0.40`（`dd28cea5`），Spec／Plan v1.4，阶段 `S3`。2026-12-08 委托人授权将本条目标版本移至 `v0.45.0` 上线，不再要求 `0.40` 上线；Docker 排练与正式 UAT 随 `v0.45.0` 列车推进，测试台 `NOT RUN`，支持矩阵 `planned`。
- 本套件 PASS 仅证明 Hive 达成单引擎隔离 Docker 原生 `verified` 条件（不含客户专网 Kerberos/Knox 生产组合，后者归 `HIV25`），≠ 可上线。
