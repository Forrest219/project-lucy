# 现场报告「Hive 分区明细与行数上限」交叉验证记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | 现场报告「Hive 分区明细与行数上限」交叉验证记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-09 |
| 撰写人 | Claude（Cursor Agent） |
| 委托人 | xingchen |
| 基于材料 | 用户侧取证报告 `20-现场故障与取证/20261209-Hive分区明细与行数上限/`（README、功能复盘分析报告、`evidence/`）；本机隔离 lab 实测；`v0.40.0` 与当前 `lucy-v0.41` 代码对照 |
| 适用范围 | 为 `REQ-0212`／`REQ-0216`／`REQ-0217` 补充证据，并作为 `REQ-0221`／`REQ-0222` 的来源。**登记 ≠ 开发授权；≠ 功能合同收口；≠ 可上线** |
| 输出位置 | `docs/reviews/2026-12-09-hive-partition-detail-field-investigation.md` |

## 1. 结论摘要

1. 客户报告 Q4（行数上限是全局而非每分区）在 lab 复现成立（E6、E8，证据等级：单次实验摘要）；Q3（带度量、单分区 `limit=1000`）为现场转述，lab 已跑的矩阵只发送 `dimensions` 且期望值未按交互档钳制，不足以独立证明，列为待复验。
2. 客户报告 Q2（无度量明细报 `field_exposure_unavailable`）的**症状**在 lab 复现；**成因**未在客户现场确认。
3. 客户的 Lucy 版本 `v0.40.0`、单进程，为**现场转述**，未获原始证据。lab 镜像 `gitSha 6d4df3de`（`gitDirty=true`，构建时工作区含未提交改动，内容未核对）。`git diff v0.40.0 6d4df3de` 在明细规划与发布权威相关的 8 个文件（`publish-authority.ts`、`detail-grain.ts`、`mcp-proxy.ts`、`field-exposure.ts`、`query-limit-policy.ts`、`answer-verifiability.ts`、`semantic-assets.ts`、`semantic-execution-settle.ts`）上无差异。此后 `HEAD` 已前进（`0c642a36` 等，`v0.40.0..HEAD` 在 `webui/server` 共 19 个文件，含 `mcp-proxy.ts`），不适用本条等价结论。源码比较只证明**提交**在这 8 个文件上与 `v0.40.0` 无差异；`6d4df3de-dirty` 标记表示构建时工作区有未提交改动，镜像内这 8 个文件是否与提交一致**未独立核验**，故镜像等价仅为推定，其余差异的影响未核对。
4. 本次共识别 2 个需新开的产品缺口（`REQ-0221`、`REQ-0222`）与 3 处并入已有条目的补充（`REQ-0212`、`REQ-0216`、`REQ-0217`）。

## 2. 客户验收问题对照

| 验收问题 | 客户结果 | lab 结果 | 判定 |
|---|---|---|---|
| Q1 能连通并看到 Hive 连接 | 通过 | 不适用 | 不验证 |
| Q2 无度量行级明细 | 失败，`field_exposure_unavailable` | 发布颗粒度后明细与 Doris 逐行一致；人为令基线所指发布的 `semanticExecutionStatus` 未确认后，报错文案与客户完全一致（42 ms、无 SQL、同源聚合正常） | 症状复现；成因待客户状态值 |
| Q3 带度量、`limit=1000` | 精确 1000 行 | 与 Doris 一致 | 成立 |
| Q4 是否每分区 1000 | 不是，全局 1000 | 交互身份超 1000 截到 1000（`content` 与 `structuredContent` 无显式提示，仅 `sql` 字段隐含 `LIMIT 1000`，显式披露在 `_meta.lucy`）；集成身份 1001／5000／10000 全部透传；`ORDER BY` 加全局上限使多分区查询只取先排序的分区（该条为客户报告结论，lab 以同形 SQL 佐证） | 成立；属产品设计，非缺陷 |
| Q5 管理端回看流水 | 通过 | 未测 | 不影响结论 |

## 3. 机制：为什么所有来源的明细会同时被拒

明细行查询要求「发布基线所指的那次发布」整条证据链满足：恢复已关闭、激活已确认、服务代次与执行代次一致且开放、无执行门禁；其中「语义执行已确认」只在该发布触及语义层时必需（未触及且字段缺失时允许），手工 reindex 记录与普通发布记录要求的字段并不完全相同。任一环不满足，`readPublishAuthority` 返回 `unavailable`，明细规划返回 `field_exposure_unavailable`（`detail_reason=definition_or_generation_unavailable`）。聚合查询不依赖这条证明，因此「所有连接明细失败、度量查询正常」与客户现象吻合。

具体不满足原因有十几种（如 `recovery_open`、`activation_unconfirmed`、`serving_generation_mismatch`、`execution_view_unconfirmed`、`execution_gate_armed`、`covered_input_mismatch`），现行响应不区分，现场无从判断。

## 4. 实验记录（隔离 lab，Doris 2.0.14 外部 Catalog，单进程）

| 编号 | 操作 | 结果 |
|---|---|---|
| E1 | 重传 Manifest（改表描述）并 reload，不 reindex | 明细仍成功，未复现 |
| E2 | 在 `ktx.yaml` 末尾追加注释行（事后已删除） | 明细仍成功，未复现 |
| E3 | 新增另一连接 | 创建被 409 拒绝，未走到后续查询，不能算排除 |
| E4 | 重启 Lucy 容器后连续 3 次明细 | 仍成功，未复现 |
| E5 | 人为令基线所指发布的 `semanticExecutionStatus` 为未确认（该字段本无记录，写入 `pending`，不在代码枚举内，被当作非 `confirmed`） | **复现** `field_exposure_unavailable`；聚合查询正常。该状态为人为构造，不等于客户现场的真实成因 |
| E5-修复 | `POST /api/semantic-assets/reindex` | 明细立即恢复，基线从第 4 代推进到第 5 代 |
| E6 | 游标分批：`order_by id asc` 加 `id > 上一批最后值`，`limit=1000` | 5000 行分区 5 页取完，5000 行 5000 个不同 `id`，无重复无遗漏 |
| E7 | 不带分区谓词的明细与聚合（mysql 类型连接通向 Doris 外部 Catalog） | 全部通过，26500 行全表可达，无分区守卫。只证明现有路径可成交，不证明硬拦截有净收益 |
| E8 | 交互身份 `limit=5000`（严格复核，`gitSha 6d4df3de`） | SQL 为 `LIMIT 1000`；`content` 与 `structuredContent` 检索不到截断相关词，仅 `sql` 字段隐含可见 `LIMIT 1000`；显式披露在 `_meta.lucy.guardrails.effectiveLimit` 与 `_meta.lucy.result.truncated=true`。首次检查方法不严谨，已按此重做；原始响应未入库，仅留存检索结论，复核须在同镜像重跑 |

## 5. 未解事项

1. **客户现场真实成因**：需客户只读核对并回报：`.ktx-ui/publish-workbench/baseline.json` 的 `releaseId`；`.ktx-ui/semantic-asset-releases.json` 中与之 `id` 相同的记录的 `recoveryRequired`、`activationStatus`、`semanticExecutionStatus`；`.ktx-ui/field-exposure/serving-generation.json` 的 `generationId`、`admissionMode` 与是否与 `upstreamExecutionGenerationId` 一致；执行门禁状态。三项发布记录字段不足以排除服务代次、输入覆盖与执行门禁，须一并核对。
2. **lab 内一次未能解释的回退**：reindex 恢复后数分钟，某条记录的 `semanticExecutionStatus` 被写成 `pending`。该值不在代码定义的枚举内，仓库内无任何写入点，写入方未查出。再次 reindex 后连续轮询 90 秒以上稳定。属取证遗留，不是产品缺陷结论。
3. **报告案例 82**：`hive-1` 带度量与分段查询返回 `KTX upstream unavailable (-32003)`，为单次串行调用，与 `REQ-0216` 记录的并发探针场景不同，未在 lab 复现。
4. **`REQ-0212` 的触发场景**（新来源从未索引）本次未测。
5. **工作区并行改动**：`lucy-doris-sim` 镜像构建时 `gitDirty=true`；其间有其他人或 Agent 在同一工作区改动文件，镜像内容与 `6d4df3de` 提交的差异未核对。
6. **`REQ-0217` 撞号**：工作区另有未跟踪的 `REQ-0217-agent-guidance-interaction-contract.md` 同占该编号，非本记录所造，需总账维护者清号；本记录引用 `REQ-0217` 均指 [Kerberos 复现栈](../backlog/entries/REQ-0217-selectdb-hive-kerberos-repro-stack.md)。

## 6. 登记去向

| 缺口 | 去向 |
|---|---|
| 明细拒绝原因码不透明（`lucy_explain_query` 与执行共用同一规划器，返回 `allowed:true` 加 `detailPlanning.available:false`，同样只有笼统的 `detail_reason`，顶层 `allowed:true` 易被误读）；`runtime-status` 不含发布权威判定 | 并入 `REQ-0212`（拒绝语义不放宽）；`runtime-status` 公共载体归属待 `REQ-0209` 裁定 |
| 客户 `-32003` 单次串行 | 并入 `REQ-0216` |
| 分区数据夹具与对照脚本；支持矩阵登记「Doris 外部 Catalog 读 Hive」组合 | 并入 `REQ-0217` |
| 行数围栏披露只在 `_meta`；缺分批取数指引 | 新开 `REQ-0221` |
| 外部 Catalog 上的 Hive 分区表无分区元数据与披露（承接 2026-11-26 Spike；守卫拒绝属二期） | 新开 `REQ-0222` |

委托人 2026-12-09 裁定：「发布状态未确认」类拒绝**维持 `REQ-0183`／`REQ-0212` 契约，不自动恢复**，只改善诊断与指引。

## 7. 复现资产（临时，非交付件）

lab 为本机隔离栈（`lucy-doris-sim`，Doris 2.0.14、Hive 4.0.0、单节点 HDFS Parquet 外部表四分区 500／1000／5000／20000 行）。脚本与数据位于 `inbox/doris-lab/`，进程结束后可删除；固化入库归 `REQ-0217`。令牌与凭据文件权限 0600，不入库、不打印。

## 8. 第二次现场回报交叉验证（2026-12-09 16:11 回传）

材料：用户侧 `20261209-Hive分区明细与行数上限/`（含 `evidence/forensics-claude-code-20261209/` A1–A6 只读取证）与 `20261209-发布与field_exposure时间线/`（含 6 个 `evidence/*.json` 与 sha256）。以下「核对」指我对照源码与 lab 实验的结果。

| 编号 | 现场事实（证据等级） | 核对与含义 |
|---|---|---|
| F1 | 现网 `gitSha=c74a61a6…`、`lucyVersion=0.40.0`、`bundledKtxVersion=0.16.0`（管理端 `GET /api/health`，现场复现） | `git describe --contains c74a61a6` 为 `v0.40.0^0`，即 **v0.40.0 标签提交本身**，无 dirty 标记；`git diff --stat v0.40.0 c74a61a6 -- webui/server` 无差异。**客户版本已钉死，不再是转述** |
| F2 | 最近 8 条发布均 `published／confirmed／recoveryRequired=false`；**无 `semanticExecutionStatus` 字段**（API 原样返回；`projectPublicRelease` 不删该字段，核对 `publishHistoryLabels.ts:269`）。注意：时间线材料里是「字段摘录」，原始响应未归档 | `publish-authority.ts:594-597`：发布记录**触及 `semantic-layer/` 而 `semanticExecutionStatus` 缺失**，判 `execution_view_unconfirmed`（外部同为 `field_exposure_unavailable`）。这 8 条是 7 条 `hive-jd`（12-08 09:47–09:52Z，操作者 `mjlucy`，`webui_publish`）与 1 条 `lucy-ops`（12-09 04:20Z，`local-admin`）；是否触及 `semantic-layer/` 取决于 `files[].targetPath`，**材料里没有该列，未证** |
| F3 | 7 个连接的 7 张表，无度量明细 `explain` 全部 `available:false／definition_or_generation_unavailable`；同一表 4 次 explain 跨 6 分钟结果不变，`retryable:true`，`next_step` 为 `diagnose_source`（读源＋再 explain） | 状态稳定，不是瞬时竞态；`next_step` 的两步调用不会改变结果，是**无效建议**；`retryable:true` 与「须管理员恢复或重建索引」矛盾 |
| F4 | 时间线：最后一次成功无度量明细约 12-07 14:41（北京）；12-08 09:47–09:52Z 七次 `hive-jd` 发布（**早于升级启动**）；11:30:45Z 进程启动（含 13 连接全量 catalog reload，`11:30:53Z`），此后 0 次重启；首次 `field_exposure_unavailable` 在 12:02:52Z；12-09 04:20Z 一次 `lucy-ops` 发布（同一进程生命周期内） | 「重启后 32 分钟」**不能解读为延迟触发**：材料未显示 11:30–12:02 之间有无度量尝试，32 分钟很可能只是升级后第一次尝试的时刻。升级前后哪个动作造成拒绝，见 §9 G3–G6（F5 已撤回） |
| F5 | ~~04:20Z 发布缺该字段 ⇒ 0.40.0 发布后结算可能被吞~~ **已撤回，见 §9**：这些记录是 Schema Manifest 上传，该路径本来就不写 `semanticExecutionStatus`，也不推进基线 | — |
| F6 | 7 张表的发布颗粒度：2 张单列（`finance` 的 `rec_header_id`、`admin_vip-1` 的 `id`），5 张复合（hive-1 四列、doris-main 两列、tblu 两列、hive-jd 九列且含 `dau`／`new_dau`／`start_pv` 三个度量列、marketingapi 十余列）；`primary 相关行` 均为空，即**没有声明 Manifest `pk`** | 对 REQ-0221：游标提示只给「Manifest 声明的单列 `pk`」时，这 7 张表**无一满足**；放宽到单列治理颗粒度也只有 2/7 |
| F7 | `lucy_catalog` 返回体中 `partitionStatus`／`partitionKeys` 出现次数为 0；`hive-jd` 的 `read_source` 描述含「PARTITIONED BY dt string…399 天」 | 印证 REQ-0222 前提：现网 `hive-1`／`hive-jd` 是 mysql 类型连接，不走 Hive 直连的分区三态；分区信息只存在于人写的描述里 |
| F8 | `hive-1.dm_user_register_retain_d` 带度量查询两次独立串行调用都在约 120 秒后返回 `-32003 upstream_unavailable`（15:37 与 15:57，A4 为 120683 ms） | REQ-0216 的第二次、且耗时贴近 120 秒，**指向超时而非并发**；仍无上游日志，不定因。该表过滤列 `stat_date` 是否即分区键未证（`read_source` 只有「日期分区」描述，没有分区键声明） |
| F9 | 两分区同查 `limit=1000/2000`：全局 1000、全部落在先排序的分区；默认 100；`generatedSql` 末尾 `LIMIT 1000` | 印证 Q4，且是 **现场复现**（此前仅 lab 与转述） |

### E9 lab 实验：与现场表现同构的机制复现

在 lab 中把基线所指的 `idx_` 记录改造成「`files` 含 `semantic-layer/…` 目标、`semanticExecutionStatus` 缺失」（备份后进行，已恢复）：

| 步骤 | 结果 |
|---|---|
| 基线原状（`files=[]`、无该字段） | 无度量明细成功 |
| 加 `files`（触及语义层）、无该字段 | 同一错误：`field_exposure_unavailable … Access denied`，33 ms，未生成 SQL |
| 同上，`semanticExecutionStatus=confirmed` | 明细成功 |
| 恢复备份 | 成功 |

结论：**「发布记录列表全绿＋无度量明细全拒」可以由「基线所指发布触及语义层且缺执行层确认」单独产生**，并且这是读取正常记录的结果，不需要写入非法枚举值。这也解释了此前 E5 为何要人为写 `pending`：lab 的基线是不触及语义层的 `idx_` 记录，天然不受该检查约束。E5 的「写入 `pending`」是我构造的绕行，不再作为机制证据，改以 E9 为准。

### 仍未证实

- 基线所指发布记录的原文（`id`、`files[].targetPath`、有无 `semanticExecutionStatus`）、`serving-generation.json` 与 `baseline.json`（管理端 API 能否读到未确认）；
- 升级前版本号与升级时是否做过 reindex；
- 04:20Z 发布是否推进了基线；
- 非破坏性的区分办法：读该发布记录原文；破坏性（需客户授权）的验证办法：`POST /api/semantic-assets/reindex` 或 `POST /api/semantic-assets/releases/:id/retry-semantic-execution`，恢复即证实属于发布权威链。

## 9. 第三次回传：releases 原文与容器文件（2026-12-09 17:00）

材料：`20261209-releases与ktx-ui文件取证/`。`releases?limit=20` 原文已取得；容器内 `.ktx-ui` 四个文件**未取到**（无法进入客户容器，不是「不存在」）。

| 编号 | 事实 | 核对与含义 |
|---|---|---|
| G1 | 原文中 `semanticExecutionStatus` **键整体缺失**（全文 0 次出现），不是客户报告所写的「键存在、值为 `null`」 | 以原文为准。对判定无影响：判定条件是「字段 `undefined`」，缺键与 `null` 同样触发 |
| G2 | 20 条记录全是 `webui_publish`、`published／confirmed`，`files` 全为 `semantic-layer/<连接>/_schema/*.yaml`（Schema Manifest）；`total=100`，其余 80 条未取得；无 `webui_manual_reindex` 记录出现在这 20 条里 | 这 20 条是 **Manifest 上传**。`catalog-assets.ts` 的上传路径（约 1169–1340 行）只开批、写文件、更新 `activationStatus`，**从不调用 `settleSemanticExecution`，也不推进基线**。lab（v0.41 代码）里同类记录同样没有该字段，且上传后明细不受影响（E1） |
| G3 | **更正 F5**：04:20Z 这条没有该字段是路径设计使然，不是 0.40.0 结算失败。早先「结算异常被吞」的推断没有依据，撤回；`REQ-0212` 条目里关于这点的措辞同步修订 | 这 20 条**不是基线所指的发布**，所以这次取证并没有拿到「基线所指记录」 |
| G4 | 升级前版本 `0.30.0`（`f5f2eb95`，11-30 监测），现网 `0.40.0`；`publish-authority.ts` 首次提交于 12-03（`85950f44`），`git tag --contains` 只含 `v0.40.0`，`v0.30.0` 中不存在该文件 | **新增关键线索**：客户是从没有发布权威链的版本一步升到带该链的版本。0.30.0 留下的基线没有 0.40.0 要求的 attempt 状态、服务代际文件与执行层确认证据；`readPublishAuthority` 对这种基线可能在 `attempt_missing`、`serving_view_missing` 或 `execution_view_unconfirmed` 等任一环节拒绝。**具体是哪一环无法从现有材料判定**，lab E9 只证明了其中一种 |
| G5 | 现状 explain 仍 `field_exposure_unavailable／definition_or_generation_unavailable`，`next_step` 仍指向恢复或已确认的语义重建索引 | 与此前一致，未自愈 |
| G6 | 升级当天无名为 `webui_manual_reindex` 的发布记录（仅就取回的 20 条而言） | 与「升级后未做 reindex」一致，**不是证明**：另 80 条未取，且升级单据未见 |

据此，机制假设排序调整为：

1. **首要**：0.30.0 遗留基线在 0.40.0 的发布权威链上不成立（升级未做 reindex／迁移），故全连接无度量明细 fail-closed，而带度量聚合不经此路径。与 G4、G6、F3 一致；E9 复现了其中「执行层确认缺失」一环，其他环节未在 lab 复现。
2. 之前的「发布列表全绿而问数拒绝」仍成立，但**并非 0.40.0 发布缺陷**。

最小判别动作：取回 `releases?limit=100` 全量，找最近一条**不是 Manifest 上传**的记录（工作台发布或 `webui_manual_reindex`）与其 `files` 和字段；再取 `baseline.json`、`serving-generation.json`。拿不到容器文件时，直接做 `POST /api/semantic-assets/reindex`，用「恢复与否」作判别；它会新建 `idx_` 基线。

## 10. 第四次回传：逐表探查（2026-12-09 17:19）

材料：`20261209-逐表探查/`（汇总.md、`cards/` 7 张事实卡、`evidence/`）。覆盖 7 个连接各 1 张表；另 5 个连接（`adstrm-ro`、`fc-oa`、`addb-ro`、`fcd-ro`、`mcs-ro`）在该令牌的 `lucy_catalog` 中无来源表，`lucy-ops` 亦无来源，**未探查，不是「已确认正常」**。

| 编号 | 事实 | 核对与含义 |
|---|---|---|
| H1 | 7 张表无度量明细 `explain` 全部 `field_exposure_unavailable／definition_or_generation_unavailable`；同一表间隔 ≥60 秒复测不变；`detail_reason` 集合只有这一个值 | **全局性失败，在可见范围内无例外**。连接类型含 `mysql` 与 `doris`，近期有无 Manifest 上传（`hive-jd` 96 条，其余 0 条）都不影响结果：连接是否被改过 Manifest 与是否被拒无关 |
| H2 | 同一批表的带度量聚合：6 张成功（1.5–4.7 秒），`hive-jd` 一张失败：`errCode = 2, detailMessage = Timeout`，33 秒，`isError` | 再次印证「聚合不走明细门」。`hive-jd` 的失败是上游 Doris 报文透传，与 `hive-1` 的 `-32003`（约 120 秒）形态不同；15:59 同表带分组聚合曾在 4.9 秒成功。**外部 Hive 表聚合时快时慢，属上游问题**，记入 REQ-0216/0222 证据，不定因 |
| H3 | 成功的聚合响应均带 `answer_verifiability`，但**没有一个出现 `rowCap`** | 与现网 v0.40.0 无该字段一致，是 REQ-0221 的基线，不是新发现 |
| H4 | 全部 100 条发布记录均为 `webui_publish`，**没有一条 `webui_manual_reindex`**；90 条在 12-08、`mjlucy`；最老一条 `12-03 17:41:40Z`；所有记录均**无 `reindex` 对象、无 `semanticExecutionStatus`** | 见下 |
| H5 | 最近一条「非纯 Manifest」的发布是 `rel_20261203_174235_777_423bd077`（`mjlucy`，12-03，`files` 含 `_schema/idm.yaml` 与 `semanticSource` `idm_mk_consumption_marketing_a_d.yaml`），同样无 `reindex`、无执行层状态；另一条同类是 `rel_20261203_174140_075_c507d73d` | 这是仅有的两条含源文件的记录，**也是基线最可能的候选**，但基线指向谁仍未证 |
| H6 | `releases` 接口 `total=100` | 这是**显示上限**：`readSemanticAssetReleases` 先 `slice(0, 100)`；落盘的追加也只保留最近 100 条，被保护的只有「仍在幂等保留期的发布」，**基线所指发布不受保护**。恰好 100 条说明历史已被截断过：12-03 之前的记录接口看不到 |

### H4–H6 对机制判断的影响（更正与细化 §9）

`readPublishAuthority` 对基线所指发布的检查是串行的：发布记录须存在（否则 `release_missing`）→ `status=published` 且 `reindex.ok===true`（否则 `release_unpublished`）→ rel_ 类要求终态与激活证据 → `serving-generation.json` 绑定该发布（否则 `serving_view_missing` 等）→ 触及语义层则须 `semanticExecutionStatus=confirmed`（否则 `execution_view_unconfirmed`）。客户现网**可见的 100 条里没有任何一条能通过第二步和最后一步**；而 `publish-authority.ts` 12-03 才引入，旧版本（若 `0.30.0`）既不会写 `serving-generation.json`，也未必写 `reindex` 对象。因此「0.30.0 遗留基线在 0.40.0 下不成立」仍是首要假设，但**拒绝发生在哪一环不可判**（`release_missing`／`release_unpublished`／`serving_view_missing`／`execution_view_unconfirmed` 任一）。E9 只复现了最后一环。

由此新增一个**可由源码证实**的独立风险：Manifest 上传每次追加一条 `webui_publish` 记录（客户 12-08 一天 92 条），而发布记录只保留最近 100 条且不保护基线所指发布。连续上传足够多次而不做 reindex 或工作台发布，会把基线所指记录挤出文件，使 `readPublishAuthority` 判 `release_missing`，全部来源无度量明细 fail-closed。这在客户上是否发生未证，但阈值已经逼近（96 条）。

### F6 更正（影响 REQ-0221 的 OQ-7）

事实卡的「是否声明 pk」是按描述文字匹配得到的，不可靠：`hive-jd` 的描述写的是「未声明主键」却被判 True；`admin_vip-1`、`marketingapi` 的 True 来自「PRIMARY KEY (id)」「自增主键」字样。`lucy_read_source` 返回里**没有结构化的 `pk` 键**，所以 F6 里「无一声明 Manifest `pk`」**不成立，应改为「经 MCP 无法观察」**。能确认的只有颗粒度形态：7 张表中单列 3 张（`finance` 的 `rec_header_id`、`admin_vip-1` 的 `id`、`marketingapi` 的 `id`，后者描述为代理键、业务唯一键另有 `uk_biz_dim`）、复合 4 张（`hive-1` 4 列、`hive-jd` 9 列且含 3 个度量列、`doris-main` 2 列、`tblu` 2 列）。要判断 D4 对该客户是否可用，须读他们的 Manifest 文件。

## 11. 第五次回传：界面截图（2026-12-09 17:46）与 E10 复现

材料：`20261209-界面截图/`（工作台、发布记录近 30 天 5 页、版本页、连接概览）。第 3 项（记录详情）、第 4 项的启动时间、第 6 项（确认抽屉）**未取到**：前两项界面没有对应入口，第 6 项按红线跳过。

| 编号 | 事实（截图） | 核对与含义 |
|---|---|---|
| I1 | 发布工作台「待发布变更」**23 个文件**：语义资产 4（全部「新增」：`addb-ro` 两个、`hive-jd` 的 `idm_mk_channel_new_user_consumpt…`、`idm_mk_consumption_marketing_a_d`）、Schema Manifest 17（多数「新增」，另有两个「已修改」：`doris-main/_schema/ad.yaml` +1490/−1488、`hive-jd/_schema/app.yaml` +8286/−8236）；涉及 58 张表 | 待发布 = 磁盘与**基线**之差。`hive-jd/idm_mk_*` 这两个源文件正是 12-03 那两条发布记录写入的文件，现在仍是「新增」，说明基线里**没有**它们，即**基线早于 12-03 那两次写入** |
| I2 | 版本页：产品 `0.40.0`、提交 `c74a61a6d2cd`、KTX `0.16.0`；发布记录近 30 天共 100 条，与接口 `total=100` 一致 | 版本印证 F1 |
| I3 | 发布记录里 12-08 17:47–17:52 `mjlucy`×`hive-jd`、12-09 12:20 `local-admin`×`lucy-ops`：重建索引「未执行」，问数面「未核验」（灰色中性标签）；近 30 天窗口内没有任何手动重建索引记录 | 与接口原文一致。纠正 §8：界面**有**一个灰色「问数面未核验」标签，不是「全绿无提示」，但它不指向任何可操作的修复 |
| I4 | 连接概览：13 个连接、35 个 Schema、**均已有 Manifest**；MCP 目录里无来源的 5 个连接（`adstrm-ro`、`fc-oa`、`addb-ro`、`fcd-ro`、`mcs-ro`）在页面上都存在，其中前 4 个的 `_schema/*.yaml` 正是工作台里的「新增」项 | 4/5 的相关性可见，**因果未证**（`mcs-ro` 的待发布项被截断没看到） |

### 推断：基线所指发布最可能已被保留上限挤出

1. 发布记录里 12-03 17:41Z 起的 100 条**没有任何一条**带 `reindex` 对象；一次推进基线的发布或手动重建索引必然留下带 `reindex` 的记录。
2. 12-03 之后没有基线推进（I1 的「新增」佐证，I3 的「未执行」佐证）。所以基线最后一次推进发生在**保留窗口之前**。
3. 发布记录文件只保留最近 100 条，保护集只有「仍在幂等保留期的发布」（`appendReleaseRecord`：`combined.slice(-100)` 加上 `listLiveIdempotencyReleaseIds`）；`readPublishAuthority` 用的是**整个**记录文件（`readAllSemanticAssetReleaseRecords`），查不到基线所指发布判 `release_missing`。
4. 因此 `release_missing` 升为**首要候选**，旧链不成立（§9）降为次选；两者落在同一处：**基线所指发布在可见记录里不存在或不满足要求**。仍无 `baseline.json` 原文，不能定论。
5. 此推断与时间线相容：旧版本没有发布权威门，基线所指记录被 12-08 的约 90 次 Manifest 上传挤出也不影响问数；升级到 `0.40.0` 后门生效，全部来源无度量明细 fail-closed。

### E10（lab）：删掉基线所指的发布记录

在 lab 中备份记录文件后，从中删去 `baseline.json` 所指的发布记录，不改其他文件：

| 步骤 | 结果 |
|---|---|
| 原状 | 无度量明细 explain `available:true` |
| 删去基线所指记录 | `available:false`、`denyReason=field_exposure_unavailable`、`detail_reason=definition_or_generation_unavailable`、`retryable:true`，与现场逐字相同 |
| 恢复备份 | `available:true` |

结论：「基线所指发布记录不在」与现场表现不可区分；与 E9 一起说明现场表现至少有两条互相独立的、可单独造成它的路径。lab 容器内遗留 `/tmp/e10.js`（无害，下次重建容器即清）。

### 由此对 reindex 与规格的影响

- reindex 会让磁盘现状成为新基线，**23 个待发布文件一并被纳入**（含两个体量很大的 Manifest 改动）。执行前应由客户确认这些内容该上线。
- 本机同版本系统（xingchen 的 `10.69.95.109:8276`）点「同步索引并生效」时出现「影响范围未完整解析」阻断，原因之一可能是基线内容快照缺失；客户若也存在这个状态，工作台入口会被阻断，只剩「全量重建索引」可用。
- REQ-0212 候选范围新增三项：（a）发布记录保留应保护基线所指发布；（b）Manifest 上传的批量追加不应挤出基线记录；（c）`release_missing` 等原因应在管理侧可见。

## 12. P8 系统性探查：无度量源在 KTX 下的真实行为（2026-12-09 18:40，lab）

**起因**：委托人担心「当前 KTX 对度量要求很高，没有度量可能拉不了明细或无法问询」。在隔离 lab（`lucy-doris-sim-lucy-1`，镜像为 P8 修复**之前**的 `project-lucy:demo`，只有 Manifest、没有任何独立源文件、没有度量的 `detail_dt`）逐项实测。

| # | 实测 | 结果 | 结论 |
|---|---|---|---|
| 1 | 无度量源的明细：`dimensions=[id,city]`＋`limit` | 成功，22 列，Lucy 注入 `_lucy_detail_count` | **KTX 的非空度量要求被技术度量满足，明细不依赖业务度量** |
| 2 | 无度量源的聚合：`sum(detail_dt.amount)`、`{expr:"count(detail_dt.id)"}` | 成功 | 临时聚合表达式可用，不需要预定义度量 |
| 3 | `count(*)`、`detail_dt.row_count`、`row_count(detail_dt)` | 均失败；`count(*)` 的修复提示是 `row_count(source)`，而该度量在无度量源上不存在 | **提示是死路**，应改为推荐 `count(source.列)`。归 REQ-0212 P4／Agent 引导，不在 REQ-0225 |
| 4 | 导入只有 `grain`＋表达式列、**没有度量**的独立源文件 | 校验通过、可写入 | KTX 不要求源必须有度量 |
| 5 | 导入后点「同步索引」（工作台同一接口） | 成功，但随后**明细被拒** `field_exposure_unavailable`，聚合仍正常 | **P8 在真实容器复现**：记录 `idx_…` 触及 `semantic-layer/`、无 `semanticExecutionStatus` → 权威判 `execution_view_unconfirmed` |
| 6 | 执行层重载（`/api/admin/mcp-runtime/reload`） | 成功，明细仍被拒 | 重载治不了：问题在证据链，不在 KTX |
| 7 | 再点一次「同步索引」（此时待发布为空） | 记录 `files=[]`，**明细恢复** | **v0.40.0 级代码上的现行绕行**：连点两次，第二次待发布为空 |

**对客户今晚／明早 reindex 的含义**：只要第一次 reindex 带走的待发布文件含 `semantic-layer/` 路径（现场 23 项待发布含 Manifest 与独立源文件），第一次 reindex 之后明细仍会被拒；**须再做一次待发布为空的同步索引**才恢复。这不是 KTX 缺度量，是 P8（手动 reindex 缺执行层状态）。修复镜像到位后一次即可。

**结论分层**

1. KTX 无度量**不是**明细／问询的阻断因素（#1、#2、#4）。
2. 真正的系统性风险是**证据链对「触及语义层但无度量变更」的记录一律判未确认**，且只有正式发布路径写了 `confirmed`，手动 reindex 路径漏了（已修，P8）。
3. 放大器（未改，登记）：证据链第 8 步是**发布级全局**判定，而执行层拦截（第 9 步）已是逐源。一次含「仅写在 Manifest 的度量」的 reindex 会让该发布 `failed`（REQ-0148 SC-07 本意），并连带使**所有源**的明细被拒，直到下一次基线推进；绕行同 #7。是否收窄为逐源，属证据链语义变更，须另案裁定。
4. 含纯描述变更的 reindex 会触发真实执行层重载（排空≤20 s、窗口≤60 s，窗内 503 `EXECUTION_RUNTIME_RELOADING`），选低并发时段的依据不变。
5. **未证实、未取证**：overlay `columns` 里带 `expr` 的计算列在 KTX 里不可查（本次写法下重载后也不可见），疑为写法或能力边界，非 stale；不据此下结论。

## 13. 行数度量注入（A）与计数提示（B）的真实客户端预验（2026-12-09 18:55，lab）

真实客户端：仓库 `ksxc` 适配器（隔离 home，仅挂 Lucy MCP），连接 Doris 外部 Catalog 上的 Hive 分区表 `repro_part.detail_dt`（`dt` 分区，4 个分区共 26,500 行）。镜像为 P8 修复**之前**的 `project-lucy:demo`。原始输出在 `inbox/doris-lab/lucy-prep/runs/ab-rowcount/`（临时，非交付件）。

| 状态 | 问题 | 工具调用／失败 | 耗时 | 结果 |
|---|---|---|---|---|
| S0 无度量 | 全表行数 | 12／6 | 47 s | 正确（26,500），多做 7 步自我验证 |
| S0 | 按 dt 分区计数 | 8／5 | 34 s | 正确 |
| S0 | dt=2026-12-06 行数 | 5／2 | 16 s | 正确（500） |
| S1 声明 `row_count`＝`count(1)`（只写 grain＋measures） | 全表行数 | 5／1 | 12 s | 正确 |
| S1 | 按 dt 分区计数 | 5／1 | 17 s | 正确 |
| S1 | dt=2026-12-06 行数 | 4／1 | 13 s | 正确 |
| S1 | dt=2026-12-06 前 5 行明细 | 3／0 | 13 s | 正确（明细路径不受度量影响） |
| S2 技能形态（全部物理列＋grain＋`row_count`，描述含分区提示） | 全表行数／dt 行数 | 5／1、4／1 | 15 s、14 s | 正确；回答主动提示「分区表请带 dt」 |

**结论**

- A 通：声明 `row_count` 后失败调用从 2–6 次降到固定 1 次，耗时约减半到三分之二；明细不受影响；技能形态（全列＋度量）同样通过。S0 里 Agent 把 `row_count(detail_dt)`、`count(source)`、`count(detail_dt.*)` 全试了一遍，是 B 要消除的死路（Lucy 提示 `row_count(source)` 在无该度量时不可用）。
- 声明了度量后每题仍固定失败 1 次：Agent 照 `lucy_read_source` 的未限定名写 `row_count`，被要求带来源前缀。这是 B 的第二个改进点（读源输出或提示直接给 `source.row_count`）。
- B **未测**：尚无代码，只取得「现状死路」的真实客户端证据，以及 Agent 最终采用的有效形态 `count(source.列)`。
- **未测**：大分区表上无分区条件的 `count(1)` 全表扫描代价（lab 最大分区 2 万行）；存量源批量加度量的重载与读回耗时；Manifest-only 表需新建独立源文件的成本。

## 14. REQ-0232 B 真实性测试：新镜像上的真实客户端（2026-12-09 21:25，lab）

**环境**：lab 栈 `lucy-doris-sim` 的 `lucy` 容器换成本次构建的 `project-lucy:req0232-lab`（`sha256:2130f9f1…`，冷构建约 10 分钟、仅改指令一行的暖重建 66 秒；日志 `inbox/doris-lab/lucy-prep/runs/req0232-build/`）。`/data/lucy` 原卷保留，端口 55178／57882 不变。**不覆盖共享标签 `project-lucy:demo`。** 构建用的工作区含其他会话未提交的改动（`BUILD_REVISION` 为 `…-dirty`），本测试只证明 B 及 P8 在该镜像上行为，不代表某个提交的可发布状态。真实客户端同 §13：`ksxc` + Doris 外部 Catalog 上的 Hive 分区表 `repro_part.detail_dt`（26,500 行）。

**前后对比（同三问：全表行数／按 dt 分区计数／dt=2026-12-06 行数）**

| 状态 | 版本 | 调用数 | 失败数 | 耗时 |
|---|---|---|---|---|
| S0 无度量 | 旧镜像（§13） | 12／8／5 | 6／5／2 | 47／34／16 s |
| S0 无度量 | 新镜像（B 第一版：提示可执行） | 4／5／5 | 1／1／1 | 19／17／24 s |
| S0 无度量 | 新镜像终版 | 4／4／4 | 1／1／1 | 21／20／16 s |
| S1 声明 `row_count` | 新镜像（B 第一版） | 3（仅 Q1） | 0 | 14 s |
| S1 声明 `row_count` | 新镜像终版（含数据问答指引一句） | 4／3／3 | 1／0／0 | 21／14／20 s |

**逐项结论**

- **B1 提示可执行（通过）**：S0 下 Agent 第一次仍写 `count(*)`（被拒 1 次），拿到提示后下一步直接用 `count(detail_dt.id)`，不再尝试 `row_count(detail_dt)`、`count(source)`、`count(detail_dt.*)`，也没有额外自我验证。直调 MCP：请求里恰有一个来源前缀（`detail_dt.dt`）时，提示里的示例填成 `count(detail_dt.<列>)` 与 `detail_dt.row_count`。
- **B2 无前缀名称的拒绝（通过）**：直调 `measures:["row_count"]`，拒绝文本追加「字段与度量须带来源前缀，写成「来源.名称」，例如 detail_dt.<列> 或 detail_dt.<度量名>。」；真实客户端 S1 Q1 里 Agent 先写 `row_count` 被拒，下一步即 `detail_dt.row_count`。
- **B3 数据问答指引（通过，运行时生效位置须注意）**：运行时 `initialize` 指令来自 `mcp-proxy.ts` 的 `staticCoreRuleLines` 代码镜像，不是直接读 `webui/config/data-qa-instructions.md`（该容器 `/api/health` 的 `dataQaInstructions.source` 为 `missing`）；两处都补了同一句，容器内 `initialize` 能查到新句。S1 终版 3 问中 2 问第一步就写 `detail_dt.row_count`。
- **P8／P1 真实容器复核（通过）**：在新容器里两次「放入含度量的源文件 → 一次 reindex」后，`GET /api/semantic-assets/publish-authority` 为 `proven`，随后查询一步成功，不再需要第二次 reindex。`>100` 条 release 保留的真实容器长跑未测（仅进程内测试覆盖）。
- **A 通过技能做成（门禁）**：`lucy-semantic-author` 新增「默认行数度量」约定，`lint-semantic-yaml.py` 对缺 `row_count` 的独立源报错、有同名列时放行；技能产物形态已在 §13 S2 真实客户端验证。

**未测／边界**：大分区表无分区条件 `count(1)` 的扫描代价；存量源批量补度量的重载与读回耗时；Manifest-only 表需完整独立源文件；Agent 是否首次就写 `count(*)` 取决于模型，本测试每次仍出现 1 次，提示的作用是把它收敛成「失败 1 次→下一步成功」而非零失败；S0 最小失败数不再下降。
