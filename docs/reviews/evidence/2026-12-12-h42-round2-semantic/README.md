# 七源当前语义管理 API 取材回执

本轮使用已有合法管理账号，仅登录并 GET 七个指定来源；并发上限 2，单请求超时 15 秒。7/7 HTTP 200，取得七份响应、七份 `rawYaml` 与七份请求回执，110 列。未查询业务行、未读取全 Catalog、未写客户配置或数据、未 scan/reindex。正式材料只有元数据；原响应、YAML、历史材料与七份最小待审计划均在被 Git 忽略的私有目录，目录 0700、文件 0600。源级哈希和边界见 [source-coverage.json](source-coverage.json)，文件计数、权限及清单哈希见 [receipt.json](receipt.json)。

**这仍不是完整管理配置导出。** 当前 API 提供单表 schema 条目与部分 overlay 的合成面，不能用于覆盖整个原文件。已用本地 Git object 核对管理端此前公布的构建 `7ac49f8afc90381a61e4646ebb56d41ec56d22d1`：`readSource` / `tableYaml` 保留 manifest 的 grain，并按 overlay 的 grain/measures/segments 合成；`rawYaml` 明确剥离列级 pk/nullable。model 另含 nullable 界面信息，但不代替实际 DDL。共享顶层、原注释/格式、其他表、overlay 的其他属性、原文件 hash 与 overlay 文件是否存在仍未覆盖；也未建立此前 MCP 与该管理构建是同一运行制品的证明。

| 表卡 | 来源 | 当前 API 与旧 MCP effective | 私有最小候选及处理 |
|---|---|---|---|
| TBL-031 | hive-1/ods/ods_ad_contract_daily_income | YAML 解析结构一致 | 仅 status 描述的两个叶子差异；已给 manifest 路径与列名选择锚点，仍待业务 Owner 确认及原文件 hash |
| TBL-003 | hive-1/rpt/rpt_feed_ad_video_stock | API 合成面未见 grain；旧 effective 含 grain | 仅保留未确认 grain 候选，无直接覆盖依据 |
| TBL-026 | hive-jd/app/app_ad_feed_ad_word_cloud_i_d | 同上 | 同上 |
| TBL-002 | hive-jd/app/app_ad_inner_page_stock_i_d | 同上 | 同上 |
| TBL-139 | hive-jd/app/app_user_tail_behavior_i_d | 同上 | 同上 |
| TBL-001 | hive-jd/app/app_user_tail_dau_new_i_d | 同上 | 同上 |
| TBL-140 | hive-jd/app/app_user_tail_retain_i_d | 同上 | 同上 |

七份历史 Before 均与此前 MCP effective 及其投影一致，历史 Before/after-draft 的原字节 hash 也对账一致。六个 API 合成面都未见显式 grain，而旧 MCP effective 含全列 grain；必须区分「API 中观察到的显式字段」「有效运行输出」与「原文件/推导机制未知」。这些证据不能证明用户手配了全列 grain，也不能证明磁盘没有 grain。六份 grain 计划不是原字段替换补丁，不为修复重复丢失或取全拼造唯一键；grain 未确认时允许省略并保留 WARN。普通明细不以新增 row_count 为前提，全部候选均未增加主键、游标或可加性主张。

按作者 Skill `20261212.2` 的 project 模式，只对本次合成 YAML 静态检查：0 error、6 个 grain 未提供 WARN；七源与 v3 物理材料的列名和列序均匹配。物理总盘为 15 known / 2 unknown，native Doris 分区纠正以 v3 的 RANGE(dt) 为准，本七源子集均为 Hive。上述结果不证明完整工程配置合规、业务口径确认、正式发布或真实消费。

下一步只取得拟改原文件及 hash，确认字段来源和业务 Owner 口径，再在获授权后实施最小片段。七份计划直接可应用数为 0，本轮未应用配置；正式发布读回、执行代一致、原问数身份消费及升级后整轮 UAT 都是 NOT RUN，发布门槛不变。
