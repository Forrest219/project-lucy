# 17 来源语义准备清单

本页表格为首轮17源effective投影快照；物理对账14known／3unknown和implementation-receipt保留当时值。续轮当前物理合同15known／2unknown，七源管理API与候选适用性以[当前语义回执](../../../../../reviews/evidence/2026-12-12-h42-round2-semantic/README.md)为准；六源全列grain不能归因为用户手工误配，旧grain候选不能直接覆盖原字段。统一复验状态见[续轮交接](../../../../../reviews/2026-12-12-h42-optimization-round2.md)。

本页是本批新的一手只读语义投影和历史候选的审阅索引，不是完整管理导出、业务确认或发布证明。现场管理版本0.41.0，发布权威unavailable/release_missing，执行状态unknown；本轮17个来源可读不代表已发布可执行。未查业务行、未应用/重索引现场，统一0.42镜像升级及真实消费仍NOT RUN。

全文投影与最小候选仅在Git忽略的私有inbox，目录0700/文件0600；正式索引仅身份、计数、hash和待确认项。详见[source-review-checklist.json](source-review-checklist.json)。

| 精确来源 | 物理表 | 列/粒度字段/指标数 | 表卡 | 候选及下一步 |
|---|---|---:|---|---|
| admin_vip-1/tj_app_vip_ac | admin_vip.tj_app_vip_ac | 37/1/3 | 未匹配 | 缺精确表卡，先认领与补物理/业务依据 |
| doris-main/dm_uid_info_i_d | dm.dm_uid_info_i_d | 15/2/29 | TBL-009 | 保留基线，补依据和业务复核 |
| finance/ods_hsap_cust_rec_headers | finforai.ods_hsap_cust_rec_headers | 63/1/0 | 未匹配 | 缺精确表卡，先认领与补物理/业务依据 |
| hive-1/dm_user_register_retain_d | dm.dm_user_register_retain_d | 8/4/1 | TBL-012 | 保留基线，补依据和业务复核 |
| hive-1/ods_ad_contract_daily_income | ods.ods_ad_contract_daily_income | 35/2/5 | TBL-031 | 已有未应用候选；新旧投影一致；待完整导出/业务确认 |
| hive-1/ods_ocpx_register | ods.ods_ocpx_register | 35/4/1 | TBL-023 | 保留基线，补依据和业务复核 |
| hive-1/ods_ocpx_statistics | ods.ods_ocpx_statistics | 36/3/1 | TBL-019 | 保留基线，补依据和业务复核 |
| hive-1/rpt_app_basic_1d_d | rpt.rpt_app_basic_1d_d | 16/2/3 | TBL-016 | 保留基线，补依据和业务复核 |
| hive-1/rpt_feed_ad_video_stock | rpt.rpt_feed_ad_video_stock | 16/16/0 | TBL-003 | 已有未应用候选；新旧投影一致；待完整导出/业务确认 |
| hive-jd/app_ad_feed_ad_word_cloud_i_d | app.app_ad_feed_ad_word_cloud_i_d | 8/8/0 | TBL-026 | 已有未应用候选；新旧投影一致；待完整导出/业务确认 |
| hive-jd/app_ad_inner_page_stock_i_d | app.app_ad_inner_page_stock_i_d | 16/16/0 | TBL-002 | 已有未应用候选；新旧投影一致；待完整导出/业务确认 |
| hive-jd/app_user_tail_behavior_i_d | app.app_user_tail_behavior_i_d | 15/15/0 | TBL-139 | 已有未应用候选；新旧投影一致；待完整导出/业务确认 |
| hive-jd/app_user_tail_dau_new_i_d | app.app_user_tail_dau_new_i_d | 9/9/0 | TBL-001 | 已有未应用候选；新旧投影一致；待完整导出/业务确认 |
| hive-jd/app_user_tail_retain_i_d | app.app_user_tail_retain_i_d | 11/11/0 | TBL-140 | 已有未应用候选；新旧投影一致；待完整导出/业务确认 |
| hive-jd/sdm_ad_all_user_roi_rven_i_d | sdm.sdm_ad_all_user_roi_rven_i_d | 19/19/0 | TBL-040 | 保留基线，补依据和业务复核 |
| marketingapi/ad_report | jipaas_poc.ad_report | 93/93/0 | 未匹配 | 缺精确表卡，先认领与补物理/业务依据 |
| tblu/qm_dau_weather_month | tblu.qm_dau_weather_month | 5/2/1 | 未匹配 | 缺精确表卡，先认领与补物理/业务依据 |

业务粒度允许NULL，不把全列grain或非唯一性直接判非法。七份旧候选仅用于待审的最小差异，不能将MCP投影当完整管理配置覆盖。13个已有表卡复用原登记Owner，业务复核人未知仍待指定；四个精确来源缺表卡不借同连接其他表。所有Owner确认、正式发布读回与原身份对账都保持待办。

已用新校验器project模式对照UAT线提供的物理manifest：[physical-comparison.json](physical-comparison.json)。17份投影均无静态错误；14来源与已提供物理材料对照，3来源仍unknown。没有完整业务确认、发布或执行证明，因此这不是17表语义合规／可运行通过。七份历史候选Before与当前投影一致，但仍需当前完整管理导出后只采用获确认的差异。
