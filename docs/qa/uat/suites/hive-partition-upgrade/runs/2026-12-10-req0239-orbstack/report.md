# REQ-0239｜OrbStack 无度量明细格式止血验收

| 项目 | 结果 |
|---|---|
| 套件 | UAT-SUITE-HIVE-PARTITION-UPGRADE，FQ-01–07 |
| 判定 | **PASS**，38/38 条纯 MCP 断言通过。另验证重复逻辑源名的目录拒绝及旧客户端解析 |
| 环境 | 2026-12-10，OrbStack Docker lean，Doris 2.0.14、Hive 4 HMS、HDFS Parquet 和小型 Doris 哨兵表 |
| 候选 | `sha256:eff4b4d2fd5d5c4a97a7dd0998334b2de7daa3ddc69fd1a8a394cc9808d9ed8b`。以已验 0.41 镜像为底，装入 `cec7fc97` 对应版本端点及独立 REQ-0239 改动。运行版本标识为 dirty。 [源码基线](evidence/source-base.txt) · [候选文件 SHA-256](evidence/source-sha256.txt) · [进程和策略状态](evidence/health.json) |
| 边界 | 已有两条 Doris 彩排身份的配置选择器存在缺项。它们未用于本跑次，候选的验收身份均未降级。未接入客户现场。 |

修复前的 OrbStack `3445b52b` 候选在已证明的发布世代 54 上复现 FE-07 的 query 与 explain 误报，短名对照返回 50 行。 [基线](evidence/fe07-before-fix.json)

## 逐题对账与回执

| 用例 | MCP 通过数 | 实测 |
|---|---:|---|
| FQ-01 短名主路径 | 2/2 | 短名明细返回 50 行，全部在同日 Doris 直查结果中。Explain 规划可用、`plan_only`、`executed=false`。 |
| FQ-02 原始三段式 | 3/3 | 原 query 和 explain 均返回 `field_reference_format_unsupported`，含 `asker/fix_input/not_started/not_executed`。追踪号分别为 `trace_0442ccf9-4d7a-4e3f-889a-b11758d6e0d4` 和 `trace_ecb78984-6c7b-4169-9aa1-db8b7cf9280a`。去掉 schema 前缀重试返回 50 行。 |
| FQ-03 同名授权 | 5/5 | 同一连接内两个 schema 的物理表同名，用唯一语义别名绑定。各单授权身份分别返回 Doris 哨兵行 101/102 与 201/202。互访及无权对照均遭现行 ACL 拒绝，回执无改写建议、无执行 SQL。 |
| FQ-04 多授权与跨范围 | 5/5 | 双授权身份在另一连接用同一逻辑短名命中 201/202。错误 schema、物理名误作语义别名及引用跨范围均未改指。合法的唯一别名提供短名重试提示。额外尝试在同一连接登记重复逻辑源名，目录返回 `DUPLICATE_SOURCE_NAME`，因此可用同连接对照采用唯一语义别名。 [目录拒绝](evidence/FQ-04-duplicate-source-name.json) |
| FQ-05 混合字段及行列约束 | 12/12 | 维度、结构化过滤、字符串过滤、排序及排序别名的长名均有格式回执。短名组合返回 101，冲突引用拒绝且不建议自动改写。过滤值里的点号未被当作字段引用。行策略只返回 101，隐藏字段的短名与长名均拒绝，可见列对照正常。 |
| FQ-06 错误分类和恢复 | 5/5 | 格式修正、ACL 拒绝、`row_identity_unproven` 与发布失配分别落到各自回执。受控撤去最新发布记录后，发布失配返回治理接手，追踪号为 `trace_f2449a50-9b7c-4c8c-8eba-e97048b6f925`。还原发布记录后原短名请求与 Doris 对账一致。 [失配](evidence/FQ-06-publish-red.json) · [恢复](evidence/FQ-06-publish-restored.json) |
| FQ-07 旧客户端 | 6/6 | 短名聚合计数 1,300，明细 50 行，读源和 explain 均可用。LIM-01/02 各返回 1,000 行，均在独立分组真值集合中。旧主路径及 Doris 解析器读到同样的行值，格式错误保留旧信封。 [旧解析器与围栏对账](evidence/FQ-07-legacy-and-cap-oracle.json) |

[38 次 MCP 回执、请求 ID、耗时及同次审计](evidence/fq-receipts.json) · [验收身份的授权范围](evidence/fixture-permissions.json)。所有受控格式与权限拒绝均无执行 SQL。候选容器内 TypeScript 类型检查通过。

本地功能合同验收已完成。长期三段式执行方案仍在需求池。现场发布门禁沿用现有判定。[临时凭据](evidence/cleanup.json)已撤销，隔离 Compose 已关闭并保留测试卷。原始回执及对账脚本保存在本机 `inbox/req0239-orbstack/`。
