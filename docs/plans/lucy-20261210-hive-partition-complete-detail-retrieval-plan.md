# Hive 分区明细全量取数实施计划

| 元数据 | 内容 |
|---|---|
| 文档类型 | 实施 Plan |
| 版本 | v1.0 |
| 状态 | S2｜v1.0 终稿已确权（2026-12-10）。不纳入 v0.41.0。支持形态附录回填前不得改产品代码。开发授权未发。≠ 可上线 |
| 授权边界 | 委托人授权修订并定稿。实施与合并待附录回填后另发开发授权 |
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

现有实例与元数据清单已检查，正向支持形态为零。普通 Hive 分区在现有 Doris 连接上可做单页预览，跨批次固定读视图尚无证据。已把证据写回 Spec 附录。委托人裁定继续等待真实来源。待真实普通 Hive 来源提供可核验的固定读视图后，再复核支持形态、列车归属与开发授权。 [支持形态附录](../specs/lucy-20261210-hive-partition-complete-detail-retrieval-spec.md#支持形态附录) · [OrbStack 取证](../reviews/2026-12-10-req0237-hive-support-shape-spike.md)

## 实施顺序

1. **回填附录。** 完成开工前置第 1 段。不新增运行时模块。附录结论不改变工具名、回执、状态机、谓词和预算上限；实测只允许把预算调低。
2. **登记工具。** 在 `webui/server/proxy/mcp-proxy.ts` 的工具清单增加 `lucy_fetch_detail`，走与 `lucy_query` 相同的数据面分类和权限，避免 `tool_unclassified`。`lucy_query` 的 schema 与实现路径不改。先引用同条件 RCD-F09，再核对 `tools/list` 差异只有这一项，并用旧客户端调用原查询。
3. **实现续取与状态。** 先写失败测试：组合键后继、可空键拒绝、跨分区局部键、相同位置重复、响应丢失、重启、越权和并发汇合。再落地不透明 token、Spec 中的展开谓词、原子提交和当前批重放。状态放在独立 SQLite（WAL）。`webui/server/proxy/row-cap-disclosure.ts` 的行数概念可复用；已有 `batchHint` 保持原样。
4. **宽行与恢复。** 缩批从同一位置执行完整过滤与投影。单行超过 8 MiB、会话数超过 2、空闲超过 15 分钟，按 Spec 的 `incompleteReason` 结束。更新 `webui/config/data-qa-instructions.md`：只有 `complete=true` 表示读尽；`unsupported` 时改走 `lucy_query` 预览。
5. **真实验收。** 附录至少一种「支持」后，执行 HPT-01–08，并链接同档 UAT-MIP。附录为零支持时只跑 SC-04／SC-06 的拒绝与预览臂，其余 HPT 保持 BLOCKED。

## 验收

在 `webui/` 运行 `npx vitest run server/__tests__/mcp-proxy-row-cap.test.ts server/__tests__/row-cap-disclosure.test.ts server/__tests__/partition-guard.test.ts` 验既有路径。取全断言按 Spec SC-01–08 补在新模块旁。真实结果由测试台跑次记录。

## 完成定义

附录已有结论。支持的形态在大结果、宽行、组合键和恢复下完整交付。零支持时取全稳定返回 `unsupported`，预览与授权负例仍然通过。普通预览不被新工具改变。独立 MIP 与跑次同批可定位。

## 浏览器验证

不适用：取全由纯 MCP 客户端消费，交互合同豁免见配对 Spec。

## 风险

附录若得出零种支持，客户侧「取全」不会在本条出现；这不回退协议。分页状态随并发增长，上限按 Spec 执行，不在实现时放宽。发布、授权变化和读取期间的数据修改必须覆盖。谓词与 `ORDER BY` 的比较规则不一致时按漏行缺陷处理，不得用放宽 NULL 或 collation 绕过。
