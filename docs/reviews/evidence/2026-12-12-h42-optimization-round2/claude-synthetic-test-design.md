# Claude Code 合成 SQL 测试设计协助

本次只提供独立虚构SQL题，不包含私有源码、客户表名、配置或凭据；关闭工具与MCP。CLI实际配置的后端为 MiniMax-M3.1-Flash，未声称由Anthropic模型审阅私有代码。输出是设计建议，不是测试执行或运行证明；结构Agent审阅后只采用了有用的注释/默认值/类型与约束反例。

**判定口径**：`P`=解析成功；`M`=与基准结构不一致；`BLOCKED`=失败关闭。除注明外，结构均按列序输出，格式为“序号/原生类型/可空性”；`YES/NO/UNKNOWN` 分别表示明确可空、明确非空、缺少证据。

| # | 具体 SQL 片段 | 预期 | 测试意图 |
|---|---|---|---|
| 1 | `CREATE TABLE demo.events (id BIGINT NOT NULL, note VARCHAR(32) NULL, amount DECIMAL(10,2));` | `P`：`1/BIGINT/NO, 2/VARCHAR(32)/YES, 3/DECIMAL(10,2)/UNKNOWN` | 基准结构；验证顺序及可空性三态 |
| 2 | ``CREATE TABLE `demo`.`events` (`id` BIGINT NOT NULL, `note` VARCHAR(32) NULL);`` | `P`，列名为 `id,note`，不带引号 | 验证反引号引用及大小写字面处理 |
| 3 | `CREATE TABLE demo.events (id BIGINT NOT NULL, note VARCHAR(64) NULL DEFAULT 'a,b(c)');` | `P`；`note=VARCHAR(64)`，无多余列 | 验证默认值中的逗号、括号不破坏分词 |
| 4 | `CREATE TABLE demo.events (id BIGINT NOT NULL, /* ,)( */ note VARCHAR(32) NULL, amount DECIMAL(10,2) NULL);` | `P`，恰有 3 列 | 验证块注释及注释内标点被忽略 |
| 5 | `CREATE TABLE demo.events (id BIGINT NOT NULL, note VARCHAR(32) NULL, amount DECIMAL(10,3) NULL);` | 与 #1 比较为 `M` | 严格保留 DECIMAL precision=10、scale=3，禁止等价格式化 |
| 6 | `CREATE TABLE demo.events (id BIGINT NOT NULL, amount DECIMAL NULL);` | `BLOCKED`：缺少 DECIMAL 精度/比例，无法严格比较 | 对不完整类型元数据失败关闭 |
| 7 | `CREATE TABLE demo.events (id BIGINT NOT NULL, note VARCHAR(64) NULL);` | 与 #1 比较为 `M` | VARCHAR 长度 32/64 必须不同 |
| 8 | `CREATE TABLE demo.events (id BIGINT NOT NULL, note VARCHAR NULL);` | `BLOCKED`：缺少 VARCHAR 长度 | 禁止把未知长度当作默认长度 |
| 9 | `CREATE TABLE demo.events (id INT(11) NOT NULL);`；对照 `id INT NOT NULL` | 两者均为原生 `INT`，比较相等 | 显示宽度是展示属性，不改变原生类型 |
| 10 | `CREATE TABLE demo.events (id INT UNSIGNED NOT NULL);`；对照有符号 `INT` | `M`：unsigned 与 signed 类型不同 | 验证无符号属性未被抹除 |
| 11 | `id BIGINT NOT NULL, note VARCHAR(32) NULL, amount DECIMAL(10,2)` | 可空性依次 `NO/YES/UNKNOWN` | 区分明确证据与未知，禁止擅自推断 |
| 12 | `CREATE TABLE demo.events (note VARCHAR(32) NULL, id BIGINT NOT NULL, amount DECIMAL(10,2) NULL);` | 与 #1 比较为 `M`，即使按列名匹配也不行 | 严格验证 ordinal 和整体列序 |
| 13 | `... PRIMARY KEY (id)` 与 `... DUPLICATE KEY (id)` | 两者分别 `P`，相互比较为 `M` | PRIMARY KEY 与 DUPLICATE KEY 不得混同 |
| 14 | `CREATE TABLE demo.events (id BIGINT NOT NULL, note VARCHAR(32) NULL, amount DECIMAL(10,2) NULL) PARTITIONED BY (dt STRING);` | `P`；普通列为 `id,note,amount`，分区键为 `dt` | 验证 Hive 分区键与普通列分离及顺序 |
| 15 | `... PARTITIONED BY (dt + 1)` | `BLOCKED`：不支持的分区表达式 | 禁止把表达式猜作普通分区列 |
| 16 | `CREATE TABLE demo.events (id BIGINT NOT NULL CHECK (id > 0));` | `BLOCKED`：存在未支持的 CHECK 约束语法 | 未知语法必须失败关闭，不能静默忽略 |
| 17 | 来源仅为 archive 的 `CREATE TABLE demo.events (id BIGINT NOT NULL, note VARCHAR(32) NULL, amount DECIMAL(10,2) NULL);` | `BLOCKED`：历史 DDL 不能证明本地当前结构 | 必须取得当前 `SHOW CREATE TABLE`；若当前 DDL 不同则报差异 |
| 18 | `... PARTITIONED BY (dt STRING)` 与 `... PARTITIONED BY (dt VARCHAR(10))` | 两者分别 `P`，相互比较为 `M` | 分区键名称、类型及必要参数也必须一致 |

**只读真实验证建议（均未执行）**

1. 对现有 `demo.events` 执行 `SHOW CREATE TABLE demo.events;` 与 `DESCRIBE demo.events;`，交叉核对列序、类型、可空性和分区列。
2. 只读查询 `information_schema.columns`，核对 ordinal、长度、precision/scale 及 nullable，并与解析结果比较。
3. 将保存的历史 DDL 与当前 `SHOW CREATE TABLE` 结果比较；历史版本只用于发现漂移，绝不作为当前结构证明。
