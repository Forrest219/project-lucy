# REQ-0268 原生 MySQL 的 finance 与 marketingapi 实查取证

| 项目 | 登记 |
|---|---|
| 排期 | [v0.43.0](../../releases/v0.43.0-scope.md) ，建议 P1 |
| 阶段 | S0｜补验占位，尚未授权修改运行代码 |
| 依据 | 2026-12-14 委托人决定，见 [APR-042-002、003](../../releases/v0.42.0-hezhou-regression-checklist.md#apr-042-002)。两项不阻断 0.42，原实查 FAIL 和结构 BLOCKED 保留 |
| 现行跟进 | 2026-12-16 委托人批准暂缓跟进。阶段仍为 S0。本条不是归档，也不是验收通过 |

## 修复和验收

1. finance 的 finforai.ods_hsap_cust_rec_headers 需核实配置与凭据端点。marketingapi 的 jipaas_poc.ad_report 需确认可达性及日期类型。按[原生 MySQL 取证](../../reviews/evidence/2026-12-12-h42-round2-physical/native-mysql-attempt.json)分别补齐授权来源的列序、类型、可空性及约束，不用推断列替代。
2. 在隔离 Docker 夹具中使用核实的结构与合成数据。用可信 TLS 从冷连接开始，分别按[冻结原请求](../../qa/uat/suites/hive-partition-upgrade/v0.42-original-incident-inputs.json)执行 explain 和合法纯 MCP 查询。保留首次结果，按列头、类型、NULL、重复次数与独立 SELECT 校验。访问受限身份应拒绝，合法身份仍可完成查询。
3. 对应[测试台](../../qa/uat/INDEX.md#v042-hive-hezhou-release-verification) RG42-20，逐连接留存原失败、修复及重测证据。若确认普通 MySQL 合并了重复行，关联 [REQ-0267](REQ-0267-mysql-detail-duplicate-preservation.md)。

## 来源分层

2026-12-09 客户侧微信截图记录的原诉求是 Hive／Doris 经 Lucy 取明细，以及行数上限。截图未写出发言人姓名。同日内部复现由委托人发起。既有事故登记将该日列为客户复盘起点。

finance 的 `finforai.ods_hsap_cust_rec_headers` 与 marketingapi 的 `jipaas_poc.ad_report` 经同日 A3 抽样进入哨兵，并写入冻结原请求。这两张表不是上述原诉求原文点名的对象。2026-12-10 客户侧主诉为 DQC 超时。

2026-12-14 委托人决定这两项不阻断 0.42，转入本条。原实查 FAIL 与结构 BLOCKED 保留。会话记录不能代替本正文。

## 2026-12-16 暂缓跟进

委托人判断 finance／marketingapi 更像内部测试抽样。当日只读探查确认客户 WebUI 连接与结构探测可用。本机未能完成原生 MySQL 精确结构读取。当日未重跑冻结 `lucy_query`，因此不能排除原 FAIL。

委托人批准：暂缓忽略这两项，待能复现再取证；暂时终止跟进。本条阶段仍为 S0。本决定不是归档关闭，不是测试通过，不改写历史 FAIL／BLOCKED，不授权改运行代码。测试台判定维持原文。
