# 0.42 候选：Hive／hezhou 三批问题复验

**总判定：FAIL，未满足 0.42 发布标准。当前没有任何未通过项的委托人例外审批。**

本轮按委托人确认的镜像，使用坚果云 `lucy-uat-mj` 维护的本地底座，实际执行纯 MCP、独立数据库对账和隔离进程重启。47 个原题槽位及 20 项横向断言全部登记；不是 47 个独立缺陷。详细结果见 [47 题矩阵](case-matrix.md)、[20 项横向矩阵](cross-check-matrix.md)、[后续 Spec 分解依据](findings.md)及[独立复核](evidence/review/assessment.md)。

| 绑定项 | 本次事实 |
|---|---|
| 执行日期／档位 | 2026-12-12，北京时间；lean＋专用 ORC 边界夹具；复用 named volume |
| 授权 | 委托人确认此镜像、开始验证并记录，另明确无其他迁移会话并授权补齐缺失本地夹具 |
| 镜像标签 | `project-lucy:0.42.0-pre-release-6bd7d09e` |
| 镜像 ID／固定引用摘要 | `sha256:6e33382768b8a0cbe10668b1838e95e01ed2695ce881106de2f2b8c610078b87` |
| 实际运行版本 | Lucy 0.42.0；Git `6bd7d09e505c31261386d3fa42e22458cabb9227`，`gitDirty=true`；KTX 0.16.0；arm64 |
| 入口与身份 | 隔离 API `127.0.0.1:55206`、MCP `127.0.0.1:57921/mcp`；既有 interactive／integration 测试身份，令牌仅在内存使用 |
| 隔离项目 | `lucy-v042-three-batch`；数据 `lucy-orc-uat`；用户 demo 未作为候选，未停止 |
| 原输入 | [47 题冻结文件](../../v0.42-frozen-cases.json)、[原事件输入](../../v0.42-original-incident-inputs.json)；保留原请求、顺序与材料哈希 |
| 最终配置／发布 | 原结构原样导入、无 grain 迁移；本地凭据引用及生成文件尾换行适配；权威 generation 50／proven；18 个总连接项，含 12 个新增现场结构连接 |
| 收口范围 | 未修改产品运行代码，未新建功能 Spec，未批准例外；本次两个 Compose 项目已 down 保卷，宿主参数恢复 |

镜像与挂载证明见[最终运行绑定](evidence/final-runtime-binding.json)；配置、来源哈希与适配回执见[配置绑定](evidence/final-config-binding.json)；逐连接装载和执行状态见[正式只读接口回执](evidence/final-authority-execution.json)。全局权威 proven 只证明发布链；执行成功与失败仍以各来源的实际 MCP 回执为准。

## 结果及计数口径

| 验证层 | 结果 | 能支持的结论 |
|---|---|---|
| 原导出接入后首轮 67 臂 | 32 PASS／35 FAIL | 原凭据引用存在适配问题；首次红证保留 |
| 凭据适配后首轮 67 臂 | 61 PASS／5 FAIL／1 BLOCKED | API-16 独立 oracle 遭本机内存低水位拒绝 |
| API-16 同条件一次重试合并 | **62 PASS／5 FAIL** | 最新查询／规划／读源臂；不覆盖首次 BLOCKED |
| 折叠为 47 个原 ID，仅上述维度 | **43 PASS／4 FAIL** | FE-07、Q08、Q13、API-15 未通过；不是原任务完成率 |
| 合并取全和 FE 实查伴随臂后的 47 槽 | **36 PASS／11 FAIL** | 六道原来源取全未完成，FE-09 实查另失败；PASS 仅限本地样本和实际断言，发布还受横向项约束 |
| 原来源六类取全×双身份 | **12 臂均未完成** | 均明确返回 unsupported／complete=false；不是漏发令牌的已证实缺陷 |
| ORC 控制黄金题×双身份 | **40/40 PASS** | 显式使用 `orc-fixed`；预览与双身份限额有效 |
| ORC 控制六类取全×双身份 | **12/12 PASS** | 全量多重集、重复、NULL、累计及 complete 终态通过，最大 15,254 行 |
| 横向补充 | 35 PASS／3 FAIL，共 38 臂 | 8 limit、14 哨兵、4 FE 伴随臂、12 DQC；不重复算入原 47 槽 |
| 只读负控断言 | 11 PASS／2 BLOCKED | 列权限及额外不支持类型的专用夹具缺失 |
| 横向发布检查 RG42-01–20 | **4 PASS／6 FAIL／10 BLOCKED** | 逐项见横向矩阵；不能放行 |

原始证据：[首轮导出](evidence/site-original-67.json)、[适配后矩阵](evidence/site-canonical-binding-67.json)、[API-16 重试](evidence/site-api16-interactive-retry.json)、[原来源取全](evidence/site-fetch-12.json)、[ORC 40 臂](evidence/boundary-golden-40.json)、[ORC 12 取全臂](evidence/boundary-fetch-12.json)、[38 补充臂](evidence/site-supplemental.json)、[负控复核](evidence/boundary-negatives/assessment.json)。逐题记录含原参数、身份、映射、脱敏响应、SQL、MCP／oracle 计时和多重集对账；无排序的前 N 行按多重集子集判断。

## 仍然影响用户任务的问题

1. **无度量明细仍会合并重复行。** Q08 返回 2 行，独立原始真值 3 行；Q13 返回 1 行，真值 2 行。生成 SQL 走 `GROUP BY`／技术性 `COUNT`，FE-09 的实际查询和 `doris-main` 哨兵也掉行。这会使用户误以为拿到了原始明细。运行镜像函数的默认库接管条件与此现象一致，但没有修改默认库做反事实实验，唯一根因尚未证实。见[分组观察](evidence/site-diagnostics/q08-q13-grouped-observations.json)和[镜像函数绑定](evidence/site-diagnostics/runtime-function-binding.json)。
2. **API-15 的 35 列请求在两身份下仍报保留字语法错误。** 报错指向 `duplicate`；独立正确引用标识符的原始 SELECT 可执行。本地原日期真值为零，证明的是编译失败，不是历史非空大样本取数成功。
3. **原来源六类取全任务没有完成。** API-04／05／07／13／19／20 的普通预览与显式取全分开验证。当前固定读配置只绑定 ORC 控制来源，原 `hive-1`／`hive-jd` 不具对应固定读视图，返回 `incompleteReason=unsupported`。拒绝符合当前边界，原用户取全目标依然未完成。驱动的 “No continuation token before completion” 是通用失败措辞，不据此登记产品令牌丢失缺陷。
4. **FE-07 原请求仍被拒绝。** 三段字段引用明确报 `field_reference_format_unsupported`，短字段建议可以完成。本轮没有将替代请求回填成原请求通过。现有 REQ-0239 格式合同允许此拒绝；发布 checklist 对原任务的差异仍需补齐支持或委托人逐项审批。

Q13 曾出现 DATE 线格式比较差异，已用[专项探针](evidence/site-diagnostics/q13-date-wire-probe.json)确认归一后同日、UTC 日差为 0；**没有日期偏移缺陷的证据**。原 `_schema` grain 原样导入后正式 reindex 成功，也没有证据将其报为本轮 reindex 不兼容缺陷。

## 底座、配置和代表性差距

材料入口为 `WIP@坚果云/lucy-uat-mj`，结构基线 `BASE-SITE-STRUCTURE-20261211`。13 个来源连接、35 个 schema、3,287 个目录项（3,285 个有结构）与本轮 3,034 个物理对象、8,208 行合成数据不能等同于现场完整恢复。物理 DDL 2,247 项、snapshot_only 787 项，另有 253 个原端不可见／缺失项；历史 R0 哈希链阻塞及 R1 历史状态没有被本轮改写。

| 方面 | 实际情况／影响 |
|---|---|
| 原名 site 与专用边界 | 两套 profile 分列；site 主表仅 3 行，pkg NULL=0，而 ORC 控制主表 1,706 行、pkg NULL=205；原范围不少是空集 |
| ORC 恢复 | 迁移后缺 Catalog／专用 HDFS 目录；复用既有 20 个 ORC 文件补齐，未重生成数据。源 site 两张代表表前后摘要不变；[恢复证据](evidence/fixture-recovery/README.md) |
| 取全真值 | 控制六任务 1706／3411／205／14／8458／15254，双身份全部完成；这组数值不替代 site 原名路径 |
| 原语义 | 12 份原 bySource overlay 校验导出哈希，5 个目标仅继承结构 grain；共选 17 个目标。保留原粒度、未请求度量和说明，未做迁移式“修正” |
| 原凭据导出 | `/fixture-runtime/*-reader` 在原始明细读取器中触发 FORBIDDEN_PATH；复制到测试副本内规范 `*-password` 路径后，生成文件尾 LF 还导致认证失败；配对 SELECT 1 证明去单个尾换行后成功 |
| 适配边界 | 只改隔离副本中的引用和两份本地生成凭据的尾换行，不改原导出、数据库密码、产品代码。大量首轮失败转绿来自这项测试配置适配，不能宣传为产品自动恢复 |
| marketingapi | 原 `date='1'` 在当前模拟 TIMESTAMP 下被独立 MySQL oracle 拒绝（1525）。原资料该表是 snapshot_only、无物理 DDL，不能推断客户原输入必错；原结构适配仍缺证据 |
| 内存 | API-16 首次 oracle 被 Doris MEM_ALLOC_FAILED 低水位拒绝；未改镜像／资源／数据，原样重试 0 行×36 列通过。保留首次阻塞，不据一次重试证明稳定性 |
| 元数据 | 三个 read_source 槽证明可读；驱动非空断言不证明所有字段、物理类型、列序等完整合同。原说明里的历史行数不代表本地 SQL 真值 |

详细凭据证据见[诊断说明](evidence/site-diagnostics/README.md)及[字节配对探针](evidence/site-diagnostics/credential-byte-probe-canonical-names.json)。初版测试适配器遗漏 `-password` 文件名后缀也已保留，属于本轮工具配置错误，没有将该中间态当作产品查询缺陷。

## DQC、围栏与恢复

历史审计 `221380`、`221381`、`207929`、`212700` 各执行三次新会话首笔业务调用，共 12/12 成功，COUNT 与独立真值一致。日期使用冻结 API 同源题捐入值，原历史日期已脱敏；本地范围多为空，扫描成本及负载不代表原 33–39 秒超时现场。**不能认定历史 Timeout 已修复，也不主张 UAT-MIP 通过。** 四臂历史限额×双身份均披露正确、SQL LIMIT 正确；site 两行聚合未触及限额，原名路径的全局跨分区切断仍需非空大样本。

| 历史审计形状 | 三次 MCP 耗时（秒） | 独立数据库耗时范围（毫秒） |
|---|---|---|
| 221380 内页库存 | 1.794／1.475／2.306 | 95.68–216.28 |
| 221381 视频库存 | 7.050／3.847／2.950 | 96.76–116.64 |
| 207929 注册 ODS | 2.893／2.951／3.137 | 98.63–111.98 |
| 212700 点击 ODS | 3.149／3.351／3.232 | 102.48–109.85 |

控制预览证明 interactive 上限 1,000、integration 上限 10,000，clientName 伪装不提权。[40 臂输出载体复核](evidence/rowcap-carrier-review.md)确认 4 个聚合臂三载体一致，其余 36 臂依现合同省略 structuredContent，不把省略本身报错。API-17／18 是聚合诊断，1705／3409 个分组不能代替 1706／3411 条原始明细。

未授权表、行策略、跨身份续取、篡改令牌及两级分区拒绝有效；同环境有合法预览和取全对照。原始篡改负控因只搜英文被驱动记 FAIL，复核同一条明确中文拒绝回执后改判 PASS，原回执未覆盖。列权限与额外不支持类型仍 BLOCKED。实际[隔离 Lucy 重启](evidence/boundary-restart-resume.json)后 ORC／旧 Parquet 各 1,706 行续完且多重集一致；发布／文件变化、权限收窄、响应丢失的完整故障矩阵尚未执行。

本轮[真实 Codex 问数旅程](evidence/agent-natural-journey.json)在读取源后选字段，先预览一行再同会话取完 NULL 子集 205 行；不主张外部 Claude 客户端覆盖，也不以这一条旅程替代原 site 全部 S1／S3 的真实 Agent 体验验收。

## 0.41.1 与本轮的关系

本轮实测候选已按委托人后续确认切换到 **0.42.0 pre-release**，没有重新执行 0.41.1 全矩阵。既有[0.41.1 真实 SelectDB 只读重放](../2026-12-11-0411-real-selectdb-readonly/report.md)为当时路径 FAIL／逐值 BLOCKED，网络和来源装载约束不能证明版本逻辑全坏或全好；既有[0.41.1 本地补丁跑次](../2026-12-11-patch-0411/report.md)只支持其限定范围。因此不能回答“三批在 0.41.1 全部修复”；本轮反而在已确认的 0.42 候选上证实仍有残余差距。

## 收口及发布处置

[清理回执](evidence/teardown.json)：两个本轮项目 down 均退出 0，无本轮残留容器；11 个核对卷均保留；`vm.max_map_count` 从会话值恢复为原 262144；用户 demo `/api/health` 200。见[清理说明](teardown.md)。运行前后的失败、恢复与重试均保留，凭据字面值检查未命中，详见[密钥检查](evidence/secret-scan.json)。

本报告按[0.42 checklist](../../../../../../releases/v0.42.0-hezhou-regression-checklist.md)逐项登记技术结果与发布处置。没有自动豁免数据差距、合法拒绝或缺测项；后续需修复／补验，或由委托人对明确项批准例外。后续修复所用镜像、配置或数据发生变化时，须重验受影响证据。此轮只提供可审阅的分解依据，不自动创建或授权新功能 Spec。

文档检查：release-ledger、e2e-ledger、uat-verdict、terminology 通过（uat-verdict 有 37 条存量告警），本任务路径 `git diff --check` 通过。共享工作树的全仓检查另有他会话未落齐的 REQ-0251／0252／0253 主 Spec 引用和旧 Spec 行尾空格，故全仓 spec-docs／diff 检查未通过；未修改这些无关文档。检查详情见[evidence/document-validation.json](evidence/document-validation.json)。这些文档检查不改变本轮功能 UAT 的 FAIL。
