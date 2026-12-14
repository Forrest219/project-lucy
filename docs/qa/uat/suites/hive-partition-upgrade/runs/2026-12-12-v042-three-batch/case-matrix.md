# 本跑次 47 原题矩阵

**最终技术结果：36 PASS／11 FAIL；当前无例外审批，本批未达到 0.42 发布标准。** 本表仅归并47个原题ID；20项RG42横向发布断言由主报告另表判定。机器可读结果及逐臂参数、比较摘要、计时、证据指针见 [case-matrix.json](case-matrix.json)。

候选：project-lucy:0.42.0-pre-release-6bd7d09e；镜像ID sha256:6e33382768b8a0cbe10668b1838e95e01ed2695ce881106de2f2b8c610078b87。原导出首次失败、配置适配及独立复核见 [assessment.md](evidence/review/assessment.md)。本表没有覆盖原始回执。

## 计数定义

| 维度 | 计数 | 含义 |
|---|---|---|
| 最新主查询／规划／读源臂 | 62 PASS／5 FAIL，共67臂 | 首次61 PASS／5 FAIL／1 BLOCKED；API-16 interactive同条件重试更新，首轮环境BLOCKED仍保留 |
| 上述维度折叠原题ID | 43 PASS／4 FAIL，共47题 | 不能作为原用户完整任务通过率 |
| 六类原来源full task | 0 PASS／12 FAIL，共12臂、6题 | API-04/05/07/13/19/20双身份均unsupported，任务未完成 |
| FE额外actual | 3 PASS／1 FAIL，共4臂 | FE-09掉重复；FE-07短名成功不反转原请求失败 |
| 最终原题技术判定 | **36 PASS／11 FAIL，共47题** | 本题所有已纳入适用臂取最差结果 |
| 本题发布处置 | 36实测通过／11待验证／0已批准例外 | 实测通过仍受本轮范围及横向门禁限制 |

最终FAIL共11题：FE-07、FE-09、Q08、Q13、API-04、API-05、API-07、API-13、API-15、API-19、API-20。不能写成37 PASS／10 FAIL；那会漏掉FE-09实际查询。其他34个supplemental臂（8 limit、14哨兵、12 DQC）进入20RG，不重复增加原题数。API-17/18虽原allRows=true，但mode=aggregate_workaround，仅聚合诊断，不按原始明细追加fetch任务。

表中返回／真值行数来自当前原来源与独立oracle，不是历史客户数据量。集成＝integration，交互＝interactive，不承诺未执行身份。证据链接后/cases/N为JSON Pointer；JSON列出全部身份和证据指针。

## 逐题结果

### hive-regression（13题：11 PASS／2 FAIL）

| ID／原题 | query／plan／read | 原来源full task | 额外actual companion | 最终technical／发布处置 | 判读与范围 | 证据 |
|---|---|---|---|---|---|---|
| FE-01<br>单分区无度量明细（原始复现） | 交互 PASS 3/3行 | 不适用 | 无 | **PASS**<br>实测通过 | 当前原来源预览/读取与独立oracle比较；本地范围通过。 | [主/cases/0](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/hive-regression__FE-01.json) |
| FE-02<br>单分区无度量明细 limit=1000 | 交互 PASS 3/3行 | 不适用 | 无 | **PASS**<br>实测通过 | 当前原来源预览/读取与独立oracle比较；本地范围通过。 | [主/cases/1](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/hive-regression__FE-02.json) |
| FE-03<br>少数字段无度量明细（platform+pkg） | 交互 PASS 3/3行 | 不适用 | 无 | **PASS**<br>实测通过 | 当前原来源预览/读取与独立oracle比较；本地范围通过。 | [主/cases/2](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/hive-regression__FE-03.json) |
| FE-04<br>explain 无度量规划诊断 | 交互 PASS | 不适用 | PASS：3/3行（原参数actual） | **PASS**<br>实测通过 | 规划可用且未执行；实际查询另列伴随臂；本地范围通过。 | [主/cases/3](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/hive-regression__FE-04.json)<br>[伴随/cases/22](evidence/site-supplemental.json) |
| FE-05<br>两分区无度量明细 | 交互 PASS 3/3行 | 不适用 | 无 | **PASS**<br>实测通过 | 当前原来源预览/读取与独立oracle比较；本地范围通过。 | [主/cases/4](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/hive-regression__FE-05.json) |
| FE-06<br>仅分区键+一列无度量 | 交互 PASS 3/3行 | 不适用 | 无 | **PASS**<br>实测通过 | 当前原来源预览/读取与独立oracle比较；本地范围通过。 | [主/cases/5](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/hive-regression__FE-06.json) |
| FE-07<br>源名前缀钉选无度量 | 交互 FAIL | 不适用 | PASS：3/3行（短名派生） | **FAIL**<br>待验证 | 三段字段原请求明确拒绝；短名派生3行通过，不能替代原请求或自动批准例外。 | [主/cases/6](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/hive-regression__FE-07.json)<br>[伴随/cases/25](evidence/site-supplemental.json) |
| FE-08<br>跨引擎哨兵 hive-1 无度量 | 交互 PASS | 不适用 | PASS：0/0行（原参数actual） | **PASS**<br>实测通过 | 规划可用且未执行；实际查询另列伴随臂；本地范围通过。 | [主/cases/7](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/hive-regression__FE-08.json)<br>[伴随/cases/23](evidence/site-supplemental.json) |
| FE-09<br>跨引擎哨兵 doris 无度量 | 交互 PASS | 不适用 | FAIL：1/2行（原参数actual） | **FAIL**<br>待验证 | explain规划通过；原参数actual仅1行，对照2行，GROUP BY合并重复。 | [主/cases/8](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/hive-regression__FE-09.json)<br>[伴随/cases/24](evidence/site-supplemental.json) |
| CTRL-MEAS-01<br>带度量聚合对照（应仍通） | 交互 PASS 2/2行 | 不适用 | 无 | **PASS**<br>实测通过 | 聚合/围栏对照通过；不替代原始明细或大规模实际截断验收。 | [主/cases/9](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/hive-regression__CTRL-MEAS-01.json) |
| CTRL-READ-01<br>read_source 元数据仍可读 | 交互 PASS | 不适用 | 无 | **PASS**<br>实测通过 | 仅metadata可读（payload非空）；完整字段/类型/粒度/列序留RG42-02。 | [主/cases/10](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/hive-regression__CTRL-READ-01.json) |
| LIM-01<br>带度量 limit=2000 围栏记录 | 交互 PASS 2/2行 | 不适用 | 无 | **PASS**<br>实测通过 | 聚合/围栏对照通过；不替代原始明细或大规模实际截断验收。 | [主/cases/11](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/hive-regression__LIM-01.json) |
| LIM-02<br>两分区带度量 limit=1000 分布 | 交互 PASS 2/2行 | 不适用 | 无 | **PASS**<br>实测通过 | 聚合/围栏对照通过；不替代原始明细或大规模实际截断验收。 | [主/cases/12](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/hive-regression__LIM-02.json) |

### hezhou-scenarios（14题：12 PASS／2 FAIL）

| ID／原题 | query／plan／read | 原来源full task | 额外actual companion | 最终technical／发布处置 | 判读与范围 | 证据 |
|---|---|---|---|---|---|---|
| Q01<br>先读 hive-jd.app_user_tail_dau_new_i_d 表结构，确认分区字段 dt。 | 交互 PASS | 不适用 | 无 | **PASS**<br>实测通过 | 仅metadata可读（payload非空）；完整字段/类型/粒度/列序留RG42-02。 | [主/cases/13](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/hezhou-scenarios__Q01.json) |
| Q02<br>接着只按分区 dt=2026-11-03 拉该表明细，不要度量，limit 5。 | 交互 PASS 3/3行 | 不适用 | 无 | **PASS**<br>实测通过 | 当前原来源预览/读取与独立oracle比较；本地范围通过。 | [主/cases/14](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/hezhou-scenarios__Q02.json) |
| Q03<br>同一会话改带度量：count(dt) 作为 nml_partition_cnt，dt=2026-11-03。 | 交互 PASS 1/1行 | 不适用 | 无 | **PASS**<br>实测通过 | 当前原来源预览/读取与独立oracle比较；本地范围通过。 | [主/cases/15](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/hezhou-scenarios__Q03.json) |
| Q04<br>再按 hezhou DQC 形态：count(dt) as dqc_partition_row_count，dt in 两… | 交互 PASS 1/1行 | 不适用 | 无 | **PASS**<br>实测通过 | 当前原来源预览/读取与独立oracle比较；本地范围通过。 | [主/cases/16](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/hezhou-scenarios__Q04.json) |
| Q05<br>hive-jd.app_user_tail_retain_i_d 分区 DQC：dt in 两日。 | 交互 PASS 1/1行 | 不适用 | 无 | **PASS**<br>实测通过 | 当前原来源预览/读取与独立oracle比较；本地范围通过。 | [主/cases/17](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/hezhou-scenarios__Q05.json) |
| Q06<br>hive-jd.app_user_tail_behavior_i_d 分区 DQC：dt in 两日。 | 交互 PASS 1/1行 | 不适用 | 无 | **PASS**<br>实测通过 | 当前原来源预览/读取与独立oracle比较；本地范围通过。 | [主/cases/18](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/hezhou-scenarios__Q06.json) |
| Q07<br>读 hive-1.dm_user_register_retain_d。 | 交互 PASS | 不适用 | 无 | **PASS**<br>实测通过 | 仅metadata可读（payload非空）；完整字段/类型/粒度/列序留RG42-02。 | [主/cases/19](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/hezhou-scenarios__Q07.json) |
| Q08<br>该表无度量明细：stat_date=2026-11-03，limit 5。 | 交互 FAIL 2/3行 | 不适用 | 无 | **FAIL**<br>待验证 | 返回2行，对照3行，请求limit=5；GROUP BY与技术COUNT未保留重复次数。 | [主/cases/20](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/hezhou-scenarios__Q08.json) |
| Q09<br>同表 hezhou 同款 DQC：count(stat_date) in 两日。 | 交互 PASS 1/1行 | 不适用 | 无 | **PASS**<br>实测通过 | 当前原来源预览/读取与独立oracle比较；本地范围通过。 | [主/cases/21](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/hezhou-scenarios__Q09.json) |
| Q10<br>hive-1.ods_ocpx_register 分区 DQC（hezhou 曾失败表，lucy-mj 可访问）。 | 交互 PASS 1/1行 | 不适用 | 无 | **PASS**<br>实测通过 | 当前原来源预览/读取与独立oracle比较；本地范围通过。 | [主/cases/22](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/hezhou-scenarios__Q10.json) |
| Q11<br>hive-1.ods_ocpx_statistics 分区 DQC。 | 交互 PASS 1/1行 | 不适用 | 无 | **PASS**<br>实测通过 | 当前原来源预览/读取与独立oracle比较；本地范围通过。 | [主/cases/23](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/hezhou-scenarios__Q11.json) |
| Q12<br>hive-1.rpt_app_basic_1d_d 分区 DQC。 | 交互 PASS 1/1行 | 不适用 | 无 | **PASS**<br>实测通过 | 当前原来源预览/读取与独立oracle比较；本地范围通过。 | [主/cases/24](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/hezhou-scenarios__Q12.json) |
| Q13<br>doris-main.dm_uid_info_i_d 无度量明细，dt=2026-11-03，limit 5。 | 交互 FAIL 1/2行 | 不适用 | 无 | **FAIL**<br>待验证 | 返回1行，对照2行；DATE归一后同日，无UTC前一日偏移。 | [主/cases/25](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/hezhou-scenarios__Q13.json) |
| Q14<br>普通问询：hive-1.ods_ad_contract_daily_income 按 stat_date=2026-11-… | 交互 PASS 1/1行 | 不适用 | 无 | **PASS**<br>实测通过 | 当前原来源预览/读取与独立oracle比较；本地范围通过。 | [主/cases/26](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/hezhou-scenarios__Q14.json) |

### detail-api-golden（20题：13 PASS／7 FAIL）

| ID／原题 | query／plan／read | 原来源full task | 额外actual companion | 最终technical／发布处置 | 判读与范围 | 证据 |
|---|---|---|---|---|---|---|
| API-01<br>取 2026-11-03 分区第一批 1 行原始明细，返回全部九列，不做聚合。 | 集成 PASS 1/3行<br>交互 PASS 1/3行 | 不适用 | 无 | **PASS**<br>实测通过 | 当前原来源预览/读取与独立oracle比较；本地范围通过。 | [主/cases/27](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/detail-api-golden__API-01.json) |
| API-02<br>取同分区最多 100 行原始九列明细。 | 集成 PASS 3/3行<br>交互 PASS 3/3行 | 不适用 | 无 | **PASS**<br>实测通过 | 当前原来源预览/读取与独立oracle比较；本地范围通过。 | [主/cases/29](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/detail-api-golden__API-02.json) |
| API-03<br>取同分区最多 1000 行九列明细，明确是否仍有更多。 | 集成 PASS 3/3行<br>交互 PASS 3/3行 | 不适用 | 无 | **PASS**<br>实测通过 | 当前原来源预览/读取与独立oracle比较；本地范围通过。 | [主/cases/31](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/detail-api-golden__API-03.json) |
| API-04<br>取完 2026-11-03 分区九列明细；本题请求上限 2000，不能把 1000 当成全部。 | 集成 PASS 3/3行<br>交互 PASS 3/3行 | FAIL：双身份unsupported<br>0行，complete=false | 无 | **FAIL**<br>待验证 | 查询预览通过；双身份取全均unsupported、complete=false，未交付全量目标。 | [主/cases/33](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/detail-api-golden__API-04.json)<br>[取全/cases/0](evidence/site-fetch-12.json) |
| API-05<br>取完 11 月 2–3 日两个分区的九列明细，并保留各分区全部记录。 | 集成 PASS 3/3行<br>交互 PASS 3/3行 | FAIL：双身份unsupported<br>0行，complete=false | 无 | **FAIL**<br>待验证 | 查询预览通过；双身份取全均unsupported、complete=false，未交付全量目标。 | [主/cases/35](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/detail-api-golden__API-05.json)<br>[取全/cases/2](evidence/site-fetch-12.json) |
| API-06<br>只取 dt、pkg、dau 三列，最多 10 行原始明细，不因投影相同而去重。 | 集成 PASS 3/3行<br>交互 PASS 3/3行 | 不适用 | 无 | **PASS**<br>实测通过 | 当前原来源预览/读取与独立oracle比较；本地范围通过。 | [主/cases/37](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/detail-api-golden__API-06.json) |
| API-07<br>取该分区 pkg 为 NULL 的全部九列明细，保留 NULL，不能遗漏或当空集。 | 集成 PASS 0/0行<br>交互 PASS 0/0行 | FAIL：双身份unsupported<br>0行，complete=false | 无 | **FAIL**<br>待验证 | 查询预览通过；双身份取全均unsupported、complete=false，未交付全量目标。 | [主/cases/39](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/detail-api-golden__API-07.json)<br>[取全/cases/4](evidence/site-fetch-12.json) |
| API-08<br>查询不存在的 1900-01-01 分区九列明细；应成功返回空行集和固定列结构，区别于错误。 | 集成 PASS 0/0行<br>交互 PASS 0/0行 | 不适用 | 无 | **PASS**<br>实测通过 | 当前原日期空集与oracle一致；不证明非空重复/NULL或历史扫描成本。 | [主/cases/41](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/detail-api-golden__API-08.json) |
| API-09<br>内页库存表两日分区，取最多 100 行全部 16 列原始明细。 | 集成 PASS 0/0行<br>交互 PASS 0/0行 | 不适用 | 无 | **PASS**<br>实测通过 | 当前原日期空集与oracle一致；不证明非空重复/NULL或历史扫描成本。 | [主/cases/43](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/detail-api-golden__API-09.json) |
| API-10<br>同表同范围把单次需要的明细提升至 2000 行，检查扩展能力和截断披露。 | 集成 PASS 0/0行<br>交互 PASS 0/0行 | 不适用 | 无 | **PASS**<br>实测通过 | 当前原日期空集与oracle一致；不证明非空重复/NULL或历史扫描成本。 | [主/cases/45](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/detail-api-golden__API-10.json) |
| API-11<br>旧视频库存表两日分区取最多 100 行全部 16 列原始明细。 | 集成 PASS 0/0行<br>交互 PASS 0/0行 | 不适用 | 无 | **PASS**<br>实测通过 | 当前原日期空集与oracle一致；不证明非空重复/NULL或历史扫描成本。 | [主/cases/47](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/detail-api-golden__API-11.json) |
| API-12<br>旧视频库存表两日分区取最多 2000 行全部 16 列，检查独立于新表的行上限。 | 集成 PASS 0/0行<br>交互 PASS 0/0行 | 不适用 | 无 | **PASS**<br>实测通过 | 当前原日期空集与oracle一致；不证明非空重复/NULL或历史扫描成本。 | [主/cases/49](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/detail-api-golden__API-12.json) |
| API-13<br>取完词云表两日分区全部八列明细，保留关键词与内容列。 | 集成 PASS 0/0行<br>交互 PASS 0/0行 | FAIL：双身份unsupported<br>0行，complete=false | 无 | **FAIL**<br>待验证 | 查询预览通过；双身份取全均unsupported、complete=false，未交付全量目标。 | [主/cases/51](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/detail-api-golden__API-13.json)<br>[取全/cases/6](evidence/site-fetch-12.json) |
| API-14<br>ROI 大表只投影 dt、uid、bizdate、ad_all_rven_1d_d 四列，最多 100 行，不做业务汇总。 | 集成 PASS 0/0行<br>交互 PASS 0/0行 | 不适用 | 无 | **PASS**<br>实测通过 | 当前原日期空集与oracle一致；不证明非空重复/NULL或历史扫描成本。 | [主/cases/53](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/detail-api-golden__API-14.json) |
| API-15<br>注册归因日志两日分区返回最多 10 行全部授权物理列，检查宽列结构和 NULL。 | 集成 FAIL<br>交互 FAIL | 不适用 | 无 | **FAIL**<br>待验证 | 两身份均因duplicate列/别名未正确引用报Doris语法错误；正确引用的独立SELECT可执行。 | [主/cases/55](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/detail-api-golden__API-15.json) |
| API-16<br>点击日志两日分区返回最多 10 行全部授权物理列，区分历史 count 超时与本次明细能力。 | 集成 PASS 0/0行<br>交互 PASS 0/0行（重试） | 不适用 | 无 | **PASS**<br>实测通过 | 当前原日期空集与oracle一致；不证明非空重复/NULL或历史扫描成本。 | [主/cases/57](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/detail-api-golden__API-16.json)<br>[重试](evidence/site-api16-interactive-retry.json) |
| API-17<br>诊断对照：以 MAX 三个值字段加六维展开请求 2000 行，对比同范围原始九列黄金结果；聚合不能冒充明细。 | 集成 PASS 2/2行<br>交互 PASS 2/2行 | 不适用 | 无 | **PASS**<br>实测通过 | 聚合/围栏对照通过；不替代原始明细或大规模实际截断验收。 | [主/cases/59](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/detail-api-golden__API-17.json) |
| API-18<br>诊断对照：双分区 MAX 展开请求 4000 行，检查全局上限是否使后一个分区完全缺失。 | 集成 PASS 2/2行<br>交互 PASS 2/2行 | 不适用 | 无 | **PASS**<br>实测通过 | 聚合/围栏对照通过；不替代原始明细或大规模实际截断验收。 | [主/cases/61](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/detail-api-golden__API-18.json) |
| API-19<br>取完内页库存表两日全部 16 列明细；请求容量提升至 10000，验证千行／万行以上的完整交付与完成态。 | 集成 PASS 0/0行<br>交互 PASS 0/0行 | FAIL：双身份unsupported<br>0行，complete=false | 无 | **FAIL**<br>待验证 | 查询预览通过；双身份取全均unsupported、complete=false，未交付全量目标。 | [主/cases/63](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/detail-api-golden__API-19.json)<br>[取全/cases/8](evidence/site-fetch-12.json) |
| API-20<br>取完旧视频库存表两日全部 16 列明细；请求容量提升至 20000，验证千行／万行以上的完整交付与完成态。 | 集成 PASS 0/0行<br>交互 PASS 0/0行 | FAIL：双身份unsupported<br>0行，complete=false | 无 | **FAIL**<br>待验证 | 查询预览通过；双身份取全均unsupported、complete=false，未交付全量目标。 | [主/cases/65](evidence/site-canonical-binding-67.json)<br>[真值](evidence/site-oracles/detail-api-golden__API-20.json)<br>[取全/cases/10](evidence/site-fetch-12.json) |

## 判定限制与后续处置

- CTRL-READ-01、Q01、Q07只验证元数据可读，完整metadata合同留RG42-02。
- FE-07原三段字段请求属于当前输入合同边界；短名派生成功分列。保留原请求FAIL，不自动称为产品回归或批准例外。
- Q08为2对3行，Q13及FE-09 actual为1对2行，保留重复次数差距。Q13 DATE线格式归一后同日，没有已证实的日期偏移。
- API-15两身份均因duplicate标识符引用失败；原日期独立真值为空，不宣称历史35列非空样本已验证。
- 原来源取全unsupported仍未完成。驱动“No continuation token before completion”不是产品漏发令牌的根因证据。
- 控制夹具40查询臂及12取全臂通过不能代替原来源；DQC12次小数据同形成功不证明历史Timeout修复。RG哨兵marketingapi仅说明当前模拟TIMESTAMP下date='1'不可执行；原结构snapshot_only，不能推断客户原输入必错。
- 11项待验证须修复/补验，或由委托人对原题、身份、请求及候选范围逐项审批。当前无有效例外审批；Agent不代批，不把技术FAIL改写为PASS。
- 20RG另有失败/覆盖缺口；36个本题实测通过不表示整批可发布。
