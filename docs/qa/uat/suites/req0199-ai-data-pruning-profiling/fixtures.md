# UAT-SUITE-REQ0199-AI-DATA-PRUNING-PROFILING 夹具说明

## 1. 环境与档位

> 最低充分夹具档与水位定义见 [`scale-baseline.md` §0](../../scale-baseline.md#0-环境档位选型leanscale)。

- **最低充分夹具档**：隔离 Docker `lean`（内置 MySQL、PostgreSQL、SQLite 已认证样本源，零外部云依赖），开启控制面 MCP 与 WebUI 管理台，并确保前置 `P1-26`（`REQ-030-047`）已合入基线镜像。

## 2. 数据与身份夹具

| 夹具 ID | 适用用例 | 构造 / 复用内容 | 清理要求 |
| --- | --- | --- | --- |
| `FIX-ADPP-WIDE-TABLE` | `ADPP-01`–`ADPP-04`, `ADPP-06`, `ADPP-08`, `ADPP-10` | 在 MySQL／PostgreSQL／SQLite 样本库建宽表 `wide_orders_profile`（≥ 300 行），包含：业务主键列（唯一非空）、普通度量/维度列（被指标与 Row Policy 引用，测 B1 门禁）、全空列 `empty_col`、单值常量列 `const_flag`、冗余技术列 `raw_etl_batch_id` / `is_deleted`、以及含 2KB 长文本的 `long_memo` 列（测 512B 截断）；另建 0 行空表 `empty_orders_profile`（测空态） | 跑次结束还原样本库与 `<contentRoot>/exposure/` 临时台账 |
| `FIX-ADPP-SLOW-ENGINE` | `ADPP-05` | 在测试连接或受控视图中构造可控延迟查询（触发 >5000ms 预览超时与并发占槽），用于验证硬超时中止与 `429 PROFILING_BUSY` | 跑次结束移除测试视图并释放槽位 |
| `FIX-ADPP-ACTORS` | `ADPP-04`, `ADPP-07` | 4 类测试凭据：① 数据治理身份（持连接 A `OpsGrant`）；② 系统运维-only 身份（无数据治理职责包）；③ 普通问数方 Explorer（持宽表查数权限，无控制面权限）；④ 无连接 B `OpsGrant` 的治理身份 | 跑次结束还原 `access.yaml` 与测试 Token |
| `FIX-ADPP-UNSUPPORTED` | `ADPP-02` | 配置未纳入首版 6 类探查引擎的连接桩（或未认证 Hive 连接），验证显式返回 `501 PROFILING_ENGINE_UNSUPPORTED` | 跑次结束移除测试连接配置 |

## 3. 前台浏览器与取证要求

- 桌面视口固定 `1920×1080`、`dpr=1`、`Asia/Shanghai`，Chrome `headless:false` 真实前台窗口。
- 浏览器导航/交互就绪计时与同窗口 API 耗时分列登记，完整覆盖 `/catalog/:conn/:schema/:table`（`E1`–`E9`）与 `/connections/enabled-tables`（`E10`–`E18`）。

## 4. 可重复构造宽表

在仓库根目录运行 `node scripts/uat/req0199/fixture.mjs sqlite` 输出建表和插入 SQL。MySQL、PostgreSQL 分别使用 `mysql` 和 `postgres`。只将 SQL 交给专属隔离空库，保留中文字符集。脚本不连接数据库，不删除同名表。每次从空库构造，结束移除专属测试连接并按套件恢复，保留 Compose 卷。

- 运行 `node --test scripts/uat/req0199/fixture.test.mjs` 复核 SQLite 内存夹具。此测试只证明造数结果，不能替代三引擎联验。
- 全表真值为 6,000 笔订单，60 个客户，两区各半，金额最小 10、最大 60,000，技术批次 10 种。长文本 2,048 字节，另有六列中文各 3,072 字节。即使单格截至 512 字节，100 行仍会触发 256 KiB 上限。核对字节数和 UTF-8 完整性，不能把全表真值当作任意样本统计。
- 在治理配置中将 `order_amount` 绑定度量、`region` 绑定行策略、`customer_id` 绑定关联，先发布再验证 B1。两张表的物理列相同，空表用于对照。每次验证读取实际采样行数，建议不得直接修改线上配置。

### 2026-12-27 造数核验

基线 `f99c68b7d`。在 SQLite 内存库、MySQL 8.4 会话临时表及 PostgreSQL 16 Alpine 隔离临时库执行，三者均得到下列结果。MySQL 仅将建表语句改为会话 TEMPORARY，PostgreSQL 使用无端口的专属 Compose 项目和 tmpfs。首次 PostgreSQL 启动缺专用凭据文件，未执行 SQL。配置隔离凭据目录后新建并通过，已 down。

| 检查 | SQLite | MySQL | PostgreSQL |
|---|---:|---:|---:|
| 行数／订单数／客户数 | 6000 / 6000 / 60 | 6000 / 6000 / 60 | 6000 / 6000 / 60 |
| 空列非空数／常量基数／批次基数／删除标记基数 | 0 / 1 / 10 / 2 | 0 / 1 / 10 / 2 | 0 / 1 / 10 / 2 |
| 金额最小／最大 | 10 / 60000 | 10 / 60000 | 10 / 60000 |
| ASCII／中文样本字节数 | 2048 / 3072 | 2048 / 3072 | 2048 / 3072 |
| 空表行数 | 0 | 0 | 0 |

造数核验单独使用全表聚合比对测试真值，产品预览与画像仍须遵守有界读取限制。未向产品注入权限、引用或采样配置。本记录只用于复核夹具，未执行 ADPP 功能验收。
