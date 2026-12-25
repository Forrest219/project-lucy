# REQ-0222：Doris／SelectDB 外部 Catalog 上 Hive 分区表的分区元数据与分区谓词披露（守卫分期）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0222` |
| 类型 | `需求` |
| 优先级 | `P1`（不入既有核心分母） |
| 阶段 | `S5`（开立 Spec 后以 Spec 头部「阶段」格为唯一事实源；2026-12-10 scoped 核心收口） |
| 目标版本 | v0.41.0（原列车非核心跟踪）。本次 D10 修复未排新版 |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。进入开发前须完成：Spec／Plan 评审 → 终稿确权 → 委托人另发开发授权。委托人 2026-12-09 授权起草 Spec／Plan／UAT 套件；**2026-12-09 委托人明示「授权使用 KSCC 完成 221、222 的开发」**（KSCC 实施，Cursor 负责拆解、评审与验收）；仅限一期，二期 `require` 不在授权内。**二期（`require` 拒绝）不在本条授权与出口范围** |

## 2026-12-25 · P1 修复跟踪（D10／PGD-F06）

有表权限的纯 MCP 问数方在 `warn` 下仍能从目录看到被收回的分区键名、类型和位置。[专项复验](../../qa/uat/suites/doris-external-hive-partition-guard-fup/runs/2026-12-25-codex-pgd-f06.md)覆盖缓存开关、三入口和授权恢复，24 次违规披露。查询拒绝已生效，合法路径可用。事故范围限定为目录元数据。

沿用本需求和一期 SC-06。原核心 S5、PASS WITH FINDINGS 与 FUP FAIL 分列保留。委托人本次授权登记、补写 [Spec](../../specs/lucy-20261209-doris-external-hive-partition-guard-spec.md)／[Plan](../../plans/lucy-20261209-doris-external-hive-partition-guard-plan.md)、[验收矩阵](../../qa/uat/suites/doris-external-hive-partition-guard-fup/d10-acceptance.md)、归档证据及 [Kimi CLI 独立评审和监督复核](../../reviews/2026-12-25-req0222-d10-kimi-review.md)。首次补件为草案，续批修订为终稿候选。原一期授权不扩展到本批，未安排版本或上线。

2026-12-25 续批授权优化 D10 三个设计阻断并委托 Kimi CLI 独立终审。补入现有权限模型对照、撤权顺序模型和容量取证，见[设计验证](../../reviews/2026-12-25-req0222-d10-design-evidence.md)与[终审记录](../../reviews/2026-12-25-req0222-d10-kimi-review.md)。不改变核心、外延判定或运行范围。

**2026-12-25 正式确权**。委托人明示确权 D10／PGD-F06 修复终稿，仅冻结补件设计（S2），未授权实施（无新增 S3）。原 REQ-0222 核心保持 S5／PASS WITH FINDINGS，外延保持 FUP FAIL。修后 D10-01–12 全部 NOT RUN。见[确权记录](../../reviews/2026-12-25-req0222-d10-kimi-review.md)。

**2026-12-25 开发授权**。委托人明示「授权开发」。D10 补件开发授权已获得，补件进入 S3。原一期授权不扩展到本批；二期 `require` 仍不在范围。候选基线为合入 PR #232 后的 `c1a52f36`。核心阶段仍为 S5，FUP 仍为 FAIL，修后 D10-01–12 仍为 NOT RUN。接入前先做受影响场景的 A 基线、写入口盘点和隔离验证。见[授权记录](../../reviews/2026-12-25-req0222-d10-kimi-review.md)。

**2026-12-25 UAT 口径修正**。委托人要求按当前主干 UAT 要求修正 D10 验收。FUP 登记 `mip linked`。功能用 `lean` 纯 MCP。性能只跑受影响场景的 MIP PR 档，不把 nightly、release、`SOAK`、`LONG_FOLLOW` 或全局规模档列为开工或功能收口前置。核心仍为 S5，FUP 仍为 FAIL，修后 D10-01–12 仍为 NOT RUN。见[验收矩阵](../../qa/uat/suites/doris-external-hive-partition-guard-fup/d10-acceptance.md)。

## 来源与背景

- 提出日期 / 来源：2026-12-09，[现场报告交叉验证记录](../../reviews/2026-12-09-hive-partition-detail-field-investigation.md) E7；承接 [2026-11-26 外部目录分区边界 Spike 证据评审](../../reviews/2026-11-26-external-catalog-partition-bound-spike-evidence-review.md)。
- 现状：Lucy 的 Hive 直连类型（[REQ-0197](REQ-0197-hive-connection-verified-full-loop.md) 与 `webui/server/hive/`）对分区表有分区三态与谓词判定，`unknown` 不当作无分区。但客户现场的 `hive-1`／`hive-jd` 是 **mysql 类型连接通向 Doris／SelectDB 外部 Catalog**（`dialect: mysql`，两段表名），不走 Hive 直连路径，没有这层判定。
- 实测（lab，Doris 2.0.14，四分区 26500 行，`gitSha 6d4df3de`）：不带分区谓词的明细和聚合都直接通过，Lucy 不知道该表是分区表，也不披露。11 月 Spike 已证：外部表的分区键只能靠 `SHOW CREATE TABLE`（`DESC` 不足），而该语句**不在** `catalog-show.ts` 白名单内——这是新需求；同一 Spike 评审结论是「不足以支撑 Go／No-Go，不建议现在立项硬门禁」，H1（痛点占比）、H2（剪枝行为，且客户 Doris 与客户 HMS 组合在 thrift 层有差异）、H4（软约束有效率）仍未取证。lab 的 E7 只证明现有路径可成交，**不能**证明硬拦截有净收益。
- 风险：真实 Hive 大表上不带分区谓词的查询可能触发全分区扫描，拖慢 Doris 与其他用户。lab 数据量小，危害程度未量化。
- 第一性原理关联：**主路径可用性优先**。合法的全分区查询不得被变成无逃生不可用，因此拒绝类约束不在一期，二期须先证据后裁定，并带同令牌同模式的纯 MCP 逃生。

## 期望方向（非实现承诺）

- **一期（本条范围）**：读取表结构时通过新增白名单的只读 `SHOW CREATE TABLE` 识别分区键，沿用 Hive 直连同款三态，经现有保存发布链进入 Manifest；连接级模式 `off`（缺省，存量与新建均是）与 `warn`（只披露，不拒绝）；披露放在已有的 `answer_verifiability` 块内（可选字段 `partitionScan`）。采集与披露启用分离，采集结果不等于启用。
- **二期（不在本条出口）**：`require` 拒绝，须 H1／H2／H4 证据、大体量与高分区基数夹具上的量化、委托人 Go 裁定，并补「同令牌同模式不改变原查询语义的纯 MCP 逃生」后另行修订 Spec。

## 非目标与边界

- 不改变 Hive 直连类型（REQ-0197）的既有行为；不修改 Doris 与 KTX；不做逐查询的扫描代价估算；不改 ACL、行策略与字段暴露；一期不拒绝任何请求。
- 不把本条写成「Doris 外部 Catalog 组合已 `verified`」，组合的支持边界登记候选归属 [REQ-0217](REQ-0217-selectdb-hive-kerberos-repro-stack.md)（其补充增量尚待委托人裁定）。
- 11 月 Spike 的 H1／H2／H4 现场取证不由本条承接。

## 2026-12-09 第二次现场回报补充

- 现场印证：客户 `lucy_catalog` 返回体中 `partitionStatus`／`partitionKeys` 出现 0 次，`hive-jd` 的分区信息只存在于人写的 `read_source` 描述（「PARTITIONED BY dt string」），说明其 `hive-1`／`hive-jd` 是 mysql 类型连接而非 Hive 直连，本条前提成立；`hive-1` 的 `read_source` 只有「日期分区」描述而无分区键声明。
- 本条范围、阶段划分与非目标不变。证据见 [交叉验证记录 §8](../../reviews/2026-12-09-hive-partition-detail-field-investigation.md) F7。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 关联需求：[REQ-0197](REQ-0197-hive-connection-verified-full-loop.md) · [REQ-0217](REQ-0217-selectdb-hive-kerberos-repro-stack.md) · [REQ-0208](REQ-0208-mcp-workload-source-isolation.md)
- 配对 Spec / Plan：[Spec](../../specs/lucy-20261209-doris-external-hive-partition-guard-spec.md) · [Plan](../../plans/lucy-20261209-doris-external-hive-partition-guard-plan.md) · [UAT 核心](../../qa/uat/suites/doris-external-hive-partition-guard/suite.md) · [UAT FUP](../../qa/uat/suites/doris-external-hive-partition-guard-fup/suite.md)

## 2026-12-11 0.41 增量回归发现

OrbStack 最终候选：同一来源通过目录上传并同步索引新增 `partition_keys` 后，连接模式为 `warn` 的合法查询仍不显示 `partitionScan`；重启后同样请求正确显示 `unfiltered`／`filtered`／`unknown`。疑似分区披露使用了旧权限来源快照。需让请求级披露读取同一生效发布代的分区证据，避免重启依赖；证据不可证明时按合同降为 `unknown`，不得把合法查询变成拒绝。关联 REQ-0124／REQ-0237 的 HPT-06 回归。

实现补充：分区提示改用已验证发布代的 Manifest，隐藏列同时检查字段暴露台账及语义 overlay。具体镜像与回归证据以测试台跑次为准；原功能状态行不因局部回归自动变更。
