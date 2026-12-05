# UAT-SUITE-HIVE-CONNECTION-VERIFIED-FULL-LOOP — Hive 数据连接管理面接入与 Docker 实机 `verified` 认证

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-HIVE-CONNECTION-VERIFIED-FULL-LOOP` |
| 总账 ID | **REQ-0197**（0.40 核心·波次 4·连接闸，承接 `REQ-0190` W4-4 与 L25-10） |
| 目标 | 在隔离 Docker HiveServer2 环境中基于冻结样本验证 Hive 从「管理面 `/connections` 安全新建／编辑／配置隔离 → 真实 HS2 连通与分区画像采集 → 发布语义资产与 `lucy_catalog` 披露 → 分区谓词门禁负控（JDBC=0）→ 有界等值／前缀／非分区表与行策略合取问数及类型保真」全链路闭环，产出 `verified` 实机证据 |
| 合同回链 | [Spec](../../../../specs/lucy-20261206-hive-connection-verified-full-loop-spec.md) v0.1-draft SC-01–SC-12；[Plan](../../../../plans/lucy-20261206-hive-connection-verified-full-loop-plan.md)；[数据库支持矩阵](../../../../governance/database-support-matrix.md) |
| 跑次 | 尚无（`NOT RUN`） |

## 必做环境与冻结样本真值

- 本机隔离 Docker（lean 档即可，使用 `deploy/compose/docker-compose.hive-demo.yml`，含真实 HiveServer2 容器与 Lucy 受管 Hive JDBC Worker；**禁止**用合成 mock 或 Doris／SelectDB 外部 Catalog 冒充）。
- **冻结样本真值（测试启动前一次性建表灌数，运行期严禁自插自查）**：
  - 二级分区表 `orders_part`（有序分区键 `p1 = dt STRING, p2 = region STRING`；列 `order_id BIGINT`、`amount DECIMAL(18,2)`、`customer_id STRING`）：
    - `dt='2026-12-01', region='East'`：2 行（`amount` `100.50`、`200.25`，含 `order_id = 9007199254740993`；小计 `row_count = 2`、`total_amount = "300.75"`）
    - `dt='2026-12-01', region='West'`：2 行（`amount` `100.00`、`100.00`；`dt='2026-12-01'` 全区小计 `row_count = 4`、`total_amount = "500.75"`）
    - `dt='2026-12-02', region='East'`：1 行（`amount` `150.00`）；`dt='2026-12-02', region='North'`：1 行（`amount` `50.00`）
  - 非分区表 `people_dim`（3 行）：`East`/`West`/`North` 各 1 行。
- 真实前台 Chrome（`1920×1080`），记录浏览器就绪耗时与对应 API 耗时（分列）。
- 纯 MCP 客户端（至少 3 个独立测试 Agent／Token：全量授权角色、受限行策略角色 `region = 'East'`、越权无权角色）。

## 必做用例

| ID | 覆盖面 | 必做断言 |
|---|---|---|
| `HIVE-R0` | 前置与基线 | 隔离 Docker 栈（Lucy + HiveServer2）healthy；冻结表 `orders_part`（6 行，二级分区 `[dt, region]`）与 `people_dim`（3 行，非分区）就绪；确认非 Doris 冒充 |
| `HIVE-01` | 配置隔离与非法参数拒收 | API 尝试传自定义 JDBC URL／JAR 或写模式入参均被拒绝；新建后核对 `ktx.yaml` 无 Hive 条目、配置仅落盘 `webui/config/hive-connections.yaml`、编译进程零 HS2 凭据 |
| `HIVE-02` | 前台新建、编辑回滚与固定只读 | 前台 Chrome 在 `/connections` 选择 `Hive`（默认端口 `10000`）新建连接并连通测试通过，界面不提供取消只读勾选且卡片展示 `Hive`（`translate="no"`）与「预期只读」；编辑指向不可达端口时探测失败且 `hive-connections.yaml` 完整回滚（记录浏览器与 API 分列计时） |
| `HIVE-03` | 真实 HS2 分区画像采集与页面展示 | 前台触发元数据与分区画像同步：`orders_part` 标注 `partitioned` 及有序分区键 `[dt, region]`、`people_dim` 标注 `unpartitioned`；模拟采集异常表标注 `unknown`（不降级为 `unpartitioned`）；完成语义资产发布与启用表维护 |
| `HIVE-04` | `lucy_catalog` 披露与 `explain` 零执行 | 授权 Agent 调用 `lucy_catalog` 可见 `partitionStatus` 与有序 `partitionKeys`；调用 `lucy_explain_query` 返回编译＋AST＋分区门禁诊断且真实 HS2 JDBC 业务执行次数＝0 |
| `HIVE-05` | 分区谓词门禁与只读负控（JDBC=0） | 对 `orders_part` 依次测试：① 缺分区谓词；② 仅 `LIMIT 10`；③ 仅行策略无分区谓词；④ 跳级约束（仅 `region='East'` 无 `dt`）；⑤ 仅窗口 `PARTITION BY dt`；⑥ `unknown` 状态表（返回 `hive_partition_status_unknown`）；⑦ DML／DDL／`ADD JAR`／`SET`／`USE`／多语句——全部在 JDBC 前拦截（`hive_partition_predicate_required` 或等价拒绝码），JDBC 调用次数＝0，审计记拒绝 |
| `HIVE-06` | 真实 HS2 正例问数与类型保真 | 全量授权 Agent 经纯 MCP `lucy_query`：① 等值 `dt='2026-12-01' AND region='East'` → `row_count = 2`、`total_amount = "300.75"`；② 前缀 `dt='2026-12-01'` → `row_count = 4`、`total_amount = "500.75"`；③ 非分区表 `people_dim` 返回 3 行；④ `order_id = "9007199254740993"` 与 `DECIMAL(18,2)` 字符串保真零精度丢失 |
| `HIVE-07` | ACL 与行策略合取 | 越权 Agent 拒绝且 JDBC＝0、`access_log.outcome = denied`；受限 Agent（`region = 'East'`）查 `orders_part` 带 `dt='2026-12-01'` 时，行策略与分区边界合取生效，严格返回 `row_count = 2`、`total_amount = "300.75"` 且零 `West`/`North` 行 |
| `HIVE-08` | 可复跑冒烟与矩阵指针校验 | `npm run smoke:p0:hive-demo` 退出 0；在 `HIVE-R0`–`HIVE-07` 跑次报告落盘并更新支持矩阵后，核对 `database-support-matrix.md` 已将 Hive 移入 §3 并由 `planned` 晋级 `verified`，且 `version-matrix.md` §4 仅更新命令指针未造第二状态真源（完成后再整体宣告套件 PASS） |

## 边界

- 登记 ≠ 执行；开发台现为 `S1`（`v0.1-draft` 草案，终稿未确权，未获开发授权；测试台 `NOT RUN`）。
- 本套件 PASS 仅证明 Hive 达成波次 4 单引擎隔离 Docker `verified` 条件（不含客户专网 Kerberos 组合），≠ 0.40 核心完成 ≠ 可上线。
