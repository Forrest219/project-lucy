# Hive 分区明细全量取数实施计划

| 元数据 | 内容 |
|---|---|
| 文档类型 | 实施 Plan |
| 版本 | v1.0 |
| 状态 | S5｜开发授权已获得。HPT-01–08 功能验收已收口（2026-12-10）。 |
| 授权边界 | 委托人已授权实施、UAT 和 S5 收口。目标版本为 v0.41.0 |
| 配对 Spec | [功能合同](../specs/lucy-20261210-hive-partition-complete-detail-retrieval-spec.md) |
| 验收 | [UAT-SUITE-HIVE-PARTITION-UPGRADE](../qa/uat/suites/hive-partition-upgrade/suite.md) |
| 双合同推进 | [S5 与 0.41 合并计划](../releases/v0.41.0-scope.md#hive-s5-merge-plan) |

## 目标

纯 MCP 调用方通过 `lucy_fetch_detail` 一次发起取全，逐批收到完整明细，读尽后 `complete=true`，失败停在最后一笔已提交批次。

## 开工前置

本计划分两段，后一段没有开发授权不得开始。

1. **只读 Spike（不改产品代码）。** 在现有 Doris→Hive 上对客户表格式和 `detail_dt` 做读前、读后核验。允许的稳定手段只有：连接能绑定并在后续读中复核的版本，或隔离且可核验的冻结分区。分区名、最大主键、行数或手工标记不算通过。把形态、手段和「支持／不支持」写回 Spec 支持形态附录。零种支持是合法结论。
2. **开发授权。** 仅在附录已有结论之后另发。REQ-0236 同形验证确认首批明细入口可用。夹具档 `lean`，复用 Docker 卷，只补宽行、组合键、视图变更的小表。

## 下一步计划（仅支持形态取证）

1. 用隔离 Docker 的 `detail_dt` 与 FDE 提供的脱敏表元数据，记录 Doris 版本、Hive 表格式及分区元数据、是否有可直接绑定的版本标识、唯一排序依据。现场资料不足的形态保持待验证。
2. 对每种形态记录读前版本、固定过滤下两批有序结果、读后版本和 Doris 真值。若有可绑定版本，用同一标识重复读取并证明内容稳定。变化反例使用隔离的预制版本或夹具，核对读取是否继续固定旧视图，或是否能明确拒绝续取。现场表只读。
3. 把支持范围、可核验手段、反例和证据链接回填到 Spec 附录。暂未证明的形态不纳入支持。零支持时记录结论并提交范围裁定；仍无运行时代码。原 `lucy_query` 预览可用性取证可复用 REQ-0236，同期升级按 0.41 的既定范围推进。

## OrbStack 取证结论

Doris `2.0.14` 已在 OrbStack 验证可读普通 Hive 的 HDFS 快照只读导出。专用 Catalog 使用无写权限的 HDFS 读身份。活动分区增加 500 行后，固定视图的计数和两批内容摘要均保持一致。直接指向 `.snapshot` 的外表被 Doris 跳过，列为负例。 [支持形态附录](../specs/lucy-20261210-hive-partition-complete-detail-retrieval-spec.md#支持形态附录) · [OrbStack 取证](../reviews/2026-12-10-req0237-hive-support-shape-spike.md#orbstack-固定读视图夹具)

本机取证为 HPT 提供同一固定视图及活动变化对照。将已发布来源绑定到可核验的固定分区和读身份，再执行取全流程验收。现场来源仍须独立核验。现有 `lucy_query` 已独立对账 20,000 行和 20,500 行。 [逐页对账](../qa/uat/suites/hive-partition-upgrade/runs/2026-12-10-orbstack-fixture-recheck/report.md)

### 真实来源到位后的验收入口

- 接收已有真实普通 Hive 分区的脱敏表标识、分区标识、表格式、连接版本，以及数据所有方可核验的固定读视图标识。沿用 Doris `2.0.14` 的连接方式。
- 先用同一连接确认固定视图可读，以已证唯一的排序键连续读两批。读前、读后核对视图标识，以 Doris 独立有序查询校验批边界。用已有版本或已有冻结凭据核对底层分区变化时的读取结果。
- OrbStack 仅在受支持的所需服务或数据缺失时用 `lucy-scale-init` 补齐。超出 Doris `2.0.14` 支持范围的插件不列入 UAT，也不初始化对应数据。按支持形态附录核验现场来源。 [共享夹具](../qa/uat/suites/hive-partition-upgrade/fixtures.md)

## 实施顺序

1. **回填附录。** 完成开工前置第 1 段。不新增运行时模块。附录结论不改变工具名、回执、状态机、谓词和预算上限；实测只允许把预算调低。
2. **登记工具。** 在 `webui/server/proxy/mcp-proxy.ts` 的工具清单增加 `lucy_fetch_detail`，走与 `lucy_query` 相同的数据面分类和权限，避免 `tool_unclassified`。`lucy_query` 的 schema 与实现路径不改。先引用同条件 RCD-F09，再核对 `tools/list` 差异只有这一项，并用旧客户端调用原查询。
3. **实现续取与状态。** 先写失败测试：组合键后继、可空键拒绝、跨分区局部键、相同位置重复、响应丢失、重启、越权和并发汇合。再落地不透明 token、Spec 中的展开谓词、原子提交和当前批重放。状态放在独立 SQLite（WAL）。`webui/server/proxy/row-cap-disclosure.ts` 的行数概念可复用；已有 `batchHint` 保持原样。
4. **宽行与恢复。** 缩批从同一位置执行完整过滤与投影。单行超过 8 MiB、会话数超过 2、空闲超过 15 分钟，按 Spec 的 `incompleteReason` 结束。更新 `webui/config/data-qa-instructions.md`：只有 `complete=true` 表示读尽；`unsupported` 时改走 `lucy_query` 预览。
5. **真实验收。** 附录至少一种「支持」后，执行 HPT-01–08。按委托人裁定，完整 UAT-MIP 归 0.41 发布门禁。附录为零支持时只跑 SC-04／SC-06 的拒绝与预览臂，其余 HPT 保持 BLOCKED。

## 固定视图运行配置

`LUCY_FROZEN_DETAIL_CONFIG` 指向实例的只读 JSON 文件。每条来源登记已发布的 Lucy 连接和来源、用于读取分区位置的 HiveServer2 连接、Doris Catalog 绑定的 HMS URI、HDFS 地址、读身份和受信任的 WebHDFS NameNode／DataNode 地址。每个分区登记冻结导出位置、原命名快照位置和 Parquet 文件 SHA-256。运行时以 Doris Catalog、HMS 分区位置、HDFS 文件清单与读身份权限交叉复核这份配置。源文件保存在实例配置目录，凭据沿用已登记连接的私有文件引用。

当前适配范围为普通 Hive 外部 Parquet、单分区列，以及已发布的物理字段明细。资格校验按已绑定的分区范围检查全部排序键，结果随固定视图版本失效。计算字段、定制来源 SQL 和无法证明完整性或授权范围的查询返回 `unsupported`，用户仍可预览。

## 验收

在 `webui/` 运行 `npx vitest run server/__tests__/mcp-proxy-row-cap.test.ts server/__tests__/row-cap-disclosure.test.ts server/__tests__/partition-guard.test.ts` 验既有路径。取全断言按 Spec SC-01–08 补在新模块旁。真实结果由测试台跑次记录。

## 完成定义

附录已有结论。支持的形态在大结果、宽行、组合键和恢复下完整交付。零支持时取全稳定返回 `unsupported`，预览与授权负例仍然通过。普通预览不被新工具改变。独立 MIP 与跑次同批可定位。

## 浏览器验证

不适用：取全由纯 MCP 客户端消费，交互合同豁免见配对 Spec。

## 风险

附录若得出零种支持，客户侧「取全」不会在本条出现；这不回退协议。分页状态随并发增长，上限按 Spec 执行，不在实现时放宽。发布、授权变化和读取期间的数据修改必须覆盖。谓词与 `ORDER BY` 的比较规则不一致时按漏行缺陷处理，不得用放宽 NULL 或 collation 绕过。

## 0.41 黄金题集增量实施（2026-12-10）

委托人授权增量 Spec、实现和 OrbStack 验收。复用已有固定读视图 HDFS 夹具，扩展七表的分区、宽度、NULL、重复值和规模形态。先锁定候选镜像及源码摘要，对 API-04／05／07／13／19／20 通过纯 MCP 完整续取，与同一固定视图 Doris 真值逐分区逐行对账。验证空结果列结构、权限收窄、重放和不支持视图的原预览。与 REQ-0124 共用黄金回归结果，保留 HPT-01–08。不得将历史客户计数冒充本地夹具取证。

2026-12-10 增量复测发现 `authorization_changed` 先前被审计为 `ok`；补齐依据业务回执分类及权限收窄／未授权连接的纯 MCP 与审计对照。
