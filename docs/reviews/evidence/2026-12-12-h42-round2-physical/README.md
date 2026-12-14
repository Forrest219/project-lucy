# 第二轮物理补证（只读）

2026-12-12，承接分区明细优化授权。推荐输入为 [physical-supplement-v2.json](physical-supplement-v2.json)：每个连接／schema／来源仅一项优选记录。先前采集记录保留，不覆盖；本目录没有客户凭据、业务行或完整原始 DDL。

| 精确来源 | 新材料 | 可使用的结论／边界 |
|---|---|---|
| admin_vip-1/admin_vip.tj_app_vip_ac | WIP 结构库明确标注“用户提供原文”的历史完整 DDL，37 列、InnoDB、PRIMARY KEY(id) | 可补原来的 snapshot-only 类型缺口；id 为 int(11)／自增。不是当前现场验证，引用的更上游原始路径在现有 WIP 清单不可见，已披露 |
| tblu/tblu.qm_dau_weather_month | 同类历史完整 DDL，5 列、InnoDB、未声明主键 | 与旧已知五列的类型／NULL／序完全一致；不编造唯一键。不是当前现场验证 |
| hive-1/ods.ods_ad_contract_daily_income | 一次当前 Doris HTTP SHOW CREATE，35 列 | LazySimpleSerDe；字段与 serialization 分隔为 U+0001，行分隔为 LF。历史用户 DDL 的行分隔为空串，不能混写 |
| doris-main/dm.dm_uid_info_i_d | 一次当前 Doris HTTP SHOW CREATE，15 列 | OLAP、DUPLICATE KEY(dt,uid)、HASH(uid)／2 buckets、单副本配置。明确保留重复；不能用历史语义反推草稿代替 |
| finance/finforai.ods_hsap_cust_rec_headers | 当前连接端点与现有 MySQL 账号材料不匹配 | 未连接、不猜凭据，精确类型仍 unknown |
| marketingapi/jipaas_poc.ad_report | 当前连接端点匹配；一次 8 秒受控原生 MySQL 元数据尝试失败 | OperationalError；没有重试。此次未捕获 numeric 错误码，不能事后断言为超时或认证错误，精确类型仍 unknown |

当前 text／native 两项的 DDL SHA、列原始类型、序、NULL 与上轮当前结构材料一致。admin 新历史结构可使总体已知输入从 14 增至 15；其中“历史输入已知”不等于当前现场或本地运行结构已验。

text 没有显式 `serialization.null.format`。Apache Hive 3.1.3 的版本化实现缺省使用 `\N`，见 [LazySerDeParameters](https://raw.githubusercontent.com/apache/hive/rel/release-3.1.3/serde/src/java/org/apache/hadoop/hive/serde2/lazy/LazySerDeParameters.java) 76–78 行。此项只作上游实现参考；客户实际 jar 版本与本地 reader 尚未绑定，因此 `effectiveDefaultVerified=false`，需要在所选本地栈核 artifact／默认行为并独立读回 NULL、空串及字面量 NULL，才能解除序列化资格缺口。

## 只读动作及结果

- 当前 Doris：明确限定上述 text／native 两张表，各一次 SHOW CREATE、各 8 秒超时；均成功，无业务行读取。
- 管理端：已有合法账号登录后，只读 GET `/api/connections` 匹配 13 项当前配置；未记录原始连接配置、Cookie、密码或令牌。
- 原生 MySQL：只尝试端点严格匹配的 marketingapi 一次；finance／admin_vip／tblu 不匹配，未盲连。回执见 [native-mysql-attempt.json](native-mysql-attempt.json)。未执行 scan／ingest 或任何 DDL／DML。
- 本地补充检索仅 SQL／Markdown，84 个匹配文件无两未知来源的原始 CREATE；表卡／语义没有被当成 native 长度／精度证明，见 [wip-search.json](wip-search.json)。未扫描业务 CSV／ORC。

私有 raw DDL 仅留在忽略的 `inbox/20261212-h42-optimization-round2/physical/`，目录 0700、文件 0600，供经统筹审阅的本地造表使用。没有修改 WIP、客户配置或数据，没有启动 Docker，也不改变 0.42 原 47＋20 结果。

## 消费要求

合并时按精确三元组连接／schema／来源裁决；当前只读材料优先，历史输入显式保留 `historical-customer-provided-ddl`。输入 `verified` 只表示这里列出的物理依据完整，不能提升为 localRuntimeVerified。根负责把 supplemental scope 接入 prepare，不能沿用“补充材料一律 current”的旧分支。没有证据的两个来源继续 unknown；text 的 NULL 与 reader 证明、native 本地建表后对账、固定读取资格分别判断。
