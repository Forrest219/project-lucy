# UAT 工程线交叉复核终稿

日期：2026-12-12。复核者：产品线 Agent（Codex）。这是 [初审](uat-cross-review.md) 的独立只读后续复核；初审记录保持原样。逐段核对最终代码、负例、准备说明与工程回执，并执行少量内存协议反例。未重跑产品 134 项或 UAT 工程整套测试，未连接 Docker／数据库／网络，未升级镜像，未改其他 Agent 文件或历史基线。

**结论：本次 UCR-01–07 工程代码问题全部关闭，无剩余阻塞代码发现；运行环境与资格缺口仍明确 BLOCKED／NOT VERIFIED。** 最终 UAT 工程回执为 **20/20 PASS**，其七个代码文件 SHA 与本次读取值一致。20 项为实施 Agent 执行结果，本复核没有重复整套运行；少量内存反例为独立执行结果。工程 CR 通过不代表预检全通过、UAT PASS 或 0.42 达到发布标准，原 47＋20 的历史 FAIL 未覆盖、未豁免。

| ID | 复核结果 | 最终实现 | 负例／证据 |
|---|---|---|---|
| UCR-01 | RESOLVED | Numeric loopback API/MCP URLs are bound to this exact selected container Config application ports and NetworkSettings published ports before HTTP or credential reads. Localhost/DNS, wrong address family, TLS proxy, mismatched port and unpublished port are blocked. | Candidate A/B API and MCP port mismatch, localhost, IPv6-vs-IPv4 mismatch, TLS and absent bindings are asserted in engineering.test.mjs. |
| UCR-02 | RESOLVED | Frozen 17 exact connection/source/physical identities and four fixed-source identities, uniqueness, column/partition identifier allowlist, partition token/type/count budgets and owned-path containment are validated before output or PyArrow load. Frozen physical identity and validated column names make generated SQL identifiers safe within this profile. | Forged connection/source, duplicate source, traversal/absolute partition paths and unsafe partition keys fail validate-only without creating output. Plan checks and generation path calls were independently read. |
| UCR-03 | RESOLVED | Denial recursively scans all structured, text-JSON and nested fact carriers plus complete flags; selecting one empty carrier no longer masks another. | Independent in-memory original hidden rows counterexample now returns FAIL; test also covers hidden complete and nested carrier facts. |
| UCR-04 | RESOLVED_BY_BLOCKING_LOSSY_TRANSPORT | DECIMAL/NUMERIC/NUMBER Number input is rejected and comparison returns BLOCKED with lossless_decimal_transport_required; exact decimal comparison requires lossless string or BigInt. Safe integer and physical floating-point inputs retain separately documented type rules; this is not a claim that all JavaScript Number values are lossless decimal transport. | Independent JSON.parse(9007199254740991.1) reproduction now BLOCKED; lossless string 9007199254740991.1 vs 9007199254740991 is FAIL. Tests include decimal precision differences, unsafe/nonfinite values, NULL/empty/literal NULL and duplicate multiplicity. |
| UCR-05 | RESOLVED_BY_FAIL_CLOSED | Input contractKnown is separate from localRuntimeVerified. Both collector paths explicitly set localRuntimeVerified=false and localStructureStatus=NOT_COLLECTED; exact-target-structures requires true local proof. No remote/historical verified string is promoted to local runtime proof. | Remote/historical verified contract with localRuntimeVerified=false remains BLOCKED. Actual local DDL/type/order/partition collection is deliberately not implemented and must be completed before preflight can fully pass. |
| UCR-06 | RESOLVED | Terminal guard precedes incomplete mutation. Completed tasks only accept known identical replay. Follow-up found batchRowCount absent from the fingerprint; the final minimal revision now includes it. Incomplete terminal tasks reject further pages. | Independent complete-to-incomplete probe rejects without changing terminal state. Changed completed replay batchRowCount=999 now rejects; identical replay remains accepted and row count remains one. Dedicated test added; final receipt is 20/20. |
| UCR-07 | RESOLVED | Compose path must normalize and resolve inside actual deploy/compose as an existing regular file. Lexical escape and symlink components are rejected. Planner remains DRY_RUN_ONLY and never executes mutation commands. | Existing outside YAML via deploy/compose/../../outside.yml and symlink YAML are negative tests. Asset containment and hash validation, explicit owned project, no apply/execute and no volume deletion were independently read. |

UCR-06 复核过程另发现“行不变但 batchRowCount 被改”的重放仍被接受，已交实施 Agent 最小修复。最终 fingerprint 包含 batchRowCount；本复核再次内存确认错误 999 被拒绝，一致重放可用，行数及终态不变。该修复后工程回执从 19 项增为最终 20 项，不以初审 13 项或中间 19 项代替终稿。

仍需下一阶段完成的能力：

- **本地逐源结构采集未实现**：collect 恒记 localRuntimeVerified=false，故 exact-target-structures 必然 BLOCKED。下一轮须真实比较所选本地栈的 DDL／类型／列序／分区，不能手改布尔值放行。
- **三项 DDL unknown**：admin_vip-1/tj_app_vip_ac、finance/ods_hsap_cust_rec_headers、marketingapi/ad_report。保持 unknown，未补齐前不生成猜测结构。
- **物化资格**：text Serde／字段与行分隔符／NULL 编码、doris-main 与 tblu native DDL／键约束、四固定读视图的 SHA／HMS LOCATION／读者权限和独立 multiset 尚未证明。四来源六取全任务的资格与产品 raw-detail 路由 UT 分开。
- **统一验收未运行**：新候选镜像升级、发布／执行证明、17 源本地预检、原 47＋20、Skill 实际消费以及 DQC 扫描成本／资源窗口／冷暖缓存／并发仍待后续。35,880 条离线合成数据不证明历史 Timeout 已修复。

DECIMAL／NUMERIC／NUMBER 精确比较要求无损字符串或 BigInt，Number 输入诚实 BLOCKED；整数与物理浮点数按各自已知类型规则处理，不能将该实现描述成所有 Number 都具备无损十进制资格。NULL、空串、字面量 NULL 及重复行次数保留区别。

最终工程回执：[engineering-receipt.json](../2026-12-12-three-track-environment/engineering-receipt.json)。机器可读复核：[uat-cross-review-followup.json](uat-cross-review-followup.json)。以下为最终读取文件 SHA（不是运行 UAT 取证）：

| 文件 | SHA-256 |
|---|---|
| `scripts/uat/hezhou-042/README.md` | `de945b8b8b4d9abaed5e44a32727c4db66a994700a7708480392b4f4dd065bab` |
| `scripts/uat/hezhou-042/engineering.test.mjs` | `0fbe7956533ec81cf51d0d845f70471c2882c06760bdedf13ea263f50f30ebdf` |
| `scripts/uat/hezhou-042/generate-fixtures.py` | `cccf67651545e3c5ad8c1b426268134ee68d8664d0d086689c21ec6fbcc94ad4` |
| `scripts/uat/hezhou-042/materialize-plan.mjs` | `044ca3ad4f1ad1d3e73a0d10a2990c8477e9c9143dc1649205870dae6291297c` |
| `scripts/uat/hezhou-042/preflight.mjs` | `3b3f34bc87d1bbb6d48e1e3c1282fd97b88f96b8ab507cea675be8b847266273` |
| `scripts/uat/hezhou-042/prepare.mjs` | `7cfc837da1657ea2d267c311f000062164ef2ce36baebee20d861c0d97b02876` |
| `scripts/uat/hezhou-042/protocol.mjs` | `7c12144c429a6d79164ecc9809eb3f0cf3ab78bfa6042c8f181576ffdc01f97b` |
| `docs/reviews/evidence/2026-12-12-three-track-environment/engineering-receipt.json` | `9593b9cf064c287ed63908d069cb3bac0a21b54a1486648b0098087b375eb7f2` |
| `docs/qa/uat/suites/hive-partition-upgrade/three-track-environment.md` | `b1bd77310ebde338fbe109ec9295f4643c9cf778c409f99e561845a5f5c4d509` |
