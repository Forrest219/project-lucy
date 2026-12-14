# Native Doris 分区字段补正

推荐当前输入改为 [physical-supplement-v3.json](physical-supplement-v3.json)。v1／v2 和首次校验记录保留原样；其 native `partitionKeys=[]` 来自解析器遗漏，不能再解释成“物理表没有分区”。

结构采集 Agent 独立审阅既有私有原始 SHOW CREATE 后发现 `dm.dm_uid_info_i_d` 使用 `PARTITION BY RANGE(dt)`。此前补证及上轮解析器均只识别 Hive `PARTITIONED BY`，因此两个摘要相同没有证明 native 分区字段正确。这是材料解析问题，未改现场 DDL，也没有新网络查询。

补正结果：

- `partitionKeys=['dt']`；RANGE 分区。
- **411** 个 `PARTITION <name> VALUES` 声明；412 是把一个 `PARTITION BY` 也计入的关键词总数。
- 声明中出现的日期边界跨度为 2025-10-29 至 2026-12-14，只是 DDL 边界，不是业务数据截止证明。
- 保留 `DUPLICATE KEY(dt,uid)`，不将排序键当成主键或唯一约束；动态分区 13 项属性单独记录。
- 列类型、NULL、列序和 DDL SHA 没有变化。真实 runtime 分区清单尚未另外查询。

Doris 的 VALUES 区间可以使用半开边界 `[ ... )`，不能以普通括号平衡算法截取整个分区定义段。修正后的提取使用实际 SHOW CREATE 后续顶层 DISTRIBUTED／PROPERTIES 边界，声明数量再与完整原始 DDL 独立计数一致。

四个固定读取目标均是 Hive ORC，此次 native 补正不改变其来源／文件／分区。后续 native 本地建表必须使用本补正及独立物理读回，不可沿用无分区的历史语义反推草稿。
