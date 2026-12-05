# 夹具 — 宽角色行级策略页查看范围

数据包在 [data/](data/)。2026-12-05 已生成，尚未装入正在运行的 demo。装入不是跑次，INDEX 仍是 NOT RUN。

| 代号 | 身份 | 要求 |
|---|---|---|
| 宽角色 | `uat_rpds_wide` | `demo-mysql` / `uat_rpds`，显式表 `rpds_t_00001`–`rpds_t_00186`，共 186 张，`row_access: all`，零行级策略。引用它的 Agent 是 `uat_rpds_agent_1`–`uat_rpds_agent_4`，无 Token。Agent 数只记录，不是硬门禁 |
| 搜索键 | `rpds_t_00007` | 宽角色里只出现一次 |
| Hive 臂 | `uat_rpds_wide_hive` | 同上 186 个表名，连接 `uat-rpds-hive`，schema `uat_rpds`。连接未在 Lucy 注册，或表数不足：RPDS-04 BLOCKED。不得用 MySQL 宽角色或新鲜度表代替 |
| 小角色 | `uat_rpds_small` | `rpds_t_00001`、`rpds_t_00002`。RPDS-03 点开 `rpds_t_00001`，搜索框留空 |
| 说明文字角色 | `uat_rpds_note` | 同样两张表，零行级策略。只改说明文字 |
| 目录绑定角色 | `uat_rpds_catalog_bound` | `source_scope: catalog_bound`，连接 `demo-mysql` |
| 别名表 | `uat_rpds_alias` | 授权名 `uat_rpds.rpds_alias_phys`，运行时表名 `rpds_alias_src`。未命中请求用 `not_in_role` |
| 问数身份 | 现有 demo Agent | 查 `demo-mysql` / `dataforai.superstore_orders`。不查空的 `uat_rpds` 表。Token 不写入跑次，也不写进数据包 |

文件：

| 文件 | 内容 |
|---|---|
| [data/access-roles.yaml](data/access-roles.yaml) | 六个角色和四个 Agent。合并进现有 `roles` / `users`，不替换 `demo_readonly` |
| [data/mysql.sql](data/mysql.sql) | 库 `uat_rpds`：186 张宽表加 `rpds_alias_phys` |
| [data/hive.sql](data/hive.sql) | 同上 186 张宽表的 Hive DDL。不含别名表 |
| [data/enabled-tables.txt](data/enabled-tables.txt) | 187 个物理表名，供 `demo-mysql` 的 `enabled_tables` 追加 |
| [data/semantic/demo-mysql/_schema/uat_rpds.yaml](data/semantic/demo-mysql/_schema/uat_rpds.yaml) | MySQL 源清单。别名源的 `table` 是 `uat_rpds.rpds_alias_phys` |
| [data/semantic/uat-rpds-hive/_schema/uat_rpds.yaml](data/semantic/uat-rpds-hive/_schema/uat_rpds.yaml) | Hive 宽表源清单 |
| [data/manifest.json](data/manifest.json) | 计数和身份。`wideNameCount` 为 186 |

重新生成：`node scripts/uat/build-row-policy-display-scope-fixtures.mjs`。该命令只写这个目录。

装入放到重建之后。重建前不要把这包写进正在运行的 demo。Hive 连接 `uat-rpds-hive` 尚未创建；只准备了 DDL 和角色片段。
