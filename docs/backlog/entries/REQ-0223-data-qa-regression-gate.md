# REQ-0223：数据问答回归门（真实 agent 客户端 + 问询过程日志 + 基线退化对比）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档；工程门禁／测试工具，不改产品运行代码）。**不是**功能 Spec，**不构成**产品开发授权 |
| 稳定 ID | `REQ-0223` |
| 类型 | `需求`（测试台基建：发版前与不定期的整体体验回归） |
| 优先级 | `P1`（工程门禁，不入既有核心分母） |
| 阶段 | `S5`（工程门禁已出口）。直连臂：zh-retrieval／ops-askable 两 profile 零退化（[zh 报告](../../../inbox/qa-regression-runs/zh-retrieval-superstore-2026-12-12T16-33-13/report.md)／[ops 报告](../../../inbox/qa-regression-runs/ops-askable-2026-12-12T16-33-18/report.md)，被测＝隔离 demo `d5bdcb37`）。agent 臂：修复 ksxc 适配器（`--ignore-user-config`＋`-c` 绑定本次 MCP URL／Bearer＋非交互审批放行）后，真实 ksxc 1.10.1 跑 Z1–Z8 每题 3 次，**24/24 PASS、无退化**（[报告](../reviews/evidence/2026-12-13-req0223-s5/zh-agent-only-report.md) · [过程日志](../reviews/evidence/2026-12-13-req0223-s5/zh-agent-only-transcripts.jsonl) · [收口记录](../reviews/2026-12-13-req0223-s5-closure-record.md)）。适配器与 kscc 步骤解析单测 12 项全绿。doris-hive-partition 仍受 REQ-0217 外部夹具未就绪影响，保留 BLOCKED，不在本条 S5 证据内。 |
| 目标版本 | `v0.43.0`（首个使用该门的列车；常青基建属性保留，后续列车继续复用） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。委托人 2026-12-09 明示：批准每题重复 3 次；脚本放在仓库；记录问询过程日志并分析是否存在拒掉用户合理需求的场景；授权提交本任务（首版，提交 `6ea9cbea`）。2026-12-09 同日委托人又提出把当日新增的**中文检索召回**与 **ops 角色统计问答**场景并入本体系「形成更完整的体系」，该扩展**尚无提交授权**。仅限测试脚本与文档，不改 Lucy 产品运行代码；首轮发现的产品缺口（见附录）**未获**开发授权。**去向裁定（2026-12-13，委托人授权推进）**：绑定 `v0.43.0` 作为首个使用该门的列车，常青基建属性保留；授权挂测试台门禁行并执行首次周期跑次（zh-retrieval／ops-askable 两 profile；doris-hive-partition 待外部夹具就绪后补跑） |

## 来源与背景

- 提出日期 / 来源：2026-12-09，客户 `v0.40.0` Hive 分区明细取证（[交叉验证记录](../../reviews/2026-12-09-hive-partition-detail-field-investigation.md)）与[错题](../../lessons/2026-12-09-symptom-seen-classified-as-design-no-followup.md)。
- 缺口：从开发到上线缺少最后一道拦截——用一批**真实问题**经**真实 agent 客户端**模拟用户问数，核对结果并分析是否有合理需求被拒。逐点修补的单点功能无法保证整体体验不退化。
- 与既有资产的关系：
  - [REQ-0217（复现栈固化）](REQ-0217-selectdb-hive-kerberos-repro-stack.md)：本门禁消费其夹具；夹具构建脚本现仍在仓库外（`lucy-scale-init` 的 `orbstack-doris-hive-partition` 目标），入库属 REQ-0217，不在本条范围。
  - [REQ-0218](REQ-0218-inquiry-question-capture.md)／[0219](REQ-0219-lucy-io-full-record.md)／[0220](REQ-0220-audit-inquiry-trace-upgrade.md)（v0.45 问询追踪）：服务端留痕。本条是**客户端侧**过程日志（agent 实际调用了什么、被拒在哪一步、绕行与否），二者互补，不重复；待 0219 落地后可再按问询标识对账。
  - `REQ-030-025`（Eval 回归，v0.45）：本条是面向体验的轻量前置门禁，**不替代**该 Eval 体系。

## 范围扩展（2026-12-09，委托人「增加到测试中，形成更完整的体系」）

把工具拆成「通用引擎 + 套件」，一套命令覆盖三类场景（套件接口见 runbook §8）：

| profile | 套件 | 来源 | 覆盖 |
|---|---|---|---|
| `doris-hive-partition` | `partition-detail` | 首版 | 宽表分区明细取全／被拒可操作性 |
| `zh-retrieval-superstore` | `zh-retrieval` | `REQ-0227`（BI 中心反馈：中文检索召回不到） | 42 条检索探针（17 条「守护」＝今天能命中的，落空即 FAIL）+ 中英文对称性 + 向量路可用性 + 8 道中文口语问数题（数字对且查询带受治理基础过滤） |
| `ops-askable` | `ops-stats` | `REQ-0226` 与「平台运维可问题库」 | 14 题：能答的核对数字／名单，缺口题核对「诚实声明做不到」且不得用旁证冒充，另有连接隔离与 12 个源可用性直连用例；`--doctor` 核对用例覆盖态与题库漂移 |

同批改动：多 profile 运行（`--profile a,b|all`）；`provision.mjs` 的 `existingConnection` 模式（只建 QA 身份、不改连接与角色）；新增分析标记 `retrieval_miss` 与报告「检索影响面」「用例与需求／题库映射」；答案数字匹配（万／亿／百分号／千分位）；单测文件 `qa-regression-suites.test.mjs`。仍然**只改测试脚本与文档，不改产品运行代码**。

## 交付范围（已实现）

- `scripts/e2e/qa-regression/`：配置驱动的回归工具（profile 声明目标夹具、身份、用例、场景、已知发现映射；判定与分析为纯函数）。用法见 [runbook](../../runbooks/data-qa-regression-gate.md)。
- 两类用例：直连 MCP 的确定性用例；真实 agent 客户端（适配器契约，默认 `ksxc`）的自然语言问数用例，**每题默认重复 3 次**。
- **问询过程日志**：每次问询一行 JSON（问题、每次工具调用的入参／结果分类／错误文本、最终回答、判定、标记），原始事件流脱敏后 gzip 留存。
- **合理需求是否被拒的分析**：对每次问询标记 `rejected_then_recovered`／`rejected_unrecovered`／`bypass_used`／`retry_heavy`／`slow`／`client_truncated`，并按拒绝码聚合，区分已登记与「新」。
- **基线退化判定**：与 `baselines/<profile>.json` 对比；通过率大幅下降或出现基线没有的拒绝码判退化（退出码 1），单次波动只提示。
- 实例状态场景（重启、基线发布「未确认」及 reindex 恢复）：默认不运行；须显式 `--allow-lab-mutation`，且 profile 声明隔离实例、MCP 为本机回环；注入前先校验恢复凭据，收尾必恢复。
- 单测：`scripts/e2e/__tests__/qa-regression.test.mjs`（基础层）与 `qa-regression-suites.test.mjs`（套件层），随 `test:e2e-harness` 运行。

## 非目标与边界

- 不修改 Lucy 产品运行代码、不放宽任何拒绝语义；不改 KTX 源码。
- 不对共享／客户实例做任何改动；不把结果写成 UAT PASS（**功能合同收口 ≠ UAT PASS**；未登记测试台套件前不得主张 UAT）。
- 不承诺覆盖所有数据库形态与角色：当前覆盖 Doris 外部 Hive 分区明细、Superstore 中文问数、lucy-ops 统计问答；新增按 runbook §8 扩展。
- 中文检索与 ops 套件的答案判定是**启发式**（数字命中、名单比对、披露词匹配），并同时核对 agent 实际发出的查询轨迹；数字命中不等于口径正确。题库中 `gap`／`admin_only` 题只验证「诚实」，不代表功能已具备。
- 客户端步骤级日志依赖 Codex 事件格式（ksxc／codex）；其他适配器会缺步骤明细。

## 已知局限

- agent 行为有随机性，3 次重复降低但不消除波动；退化判定因此对单次波动只提示。
- `ksxc` 依赖其适配器的非交互 MCP 调用能力（`--ignore-user-config`、工具自动批准），该适配器变更**未包含在本条交付内**，须随其所有者的变更一并入库。
- 夹具未入库（见 REQ-0217）；无对照库访问时回退 profile 静态真值并在报告标明来源。

## 附录：首轮发现（待委托人裁定是否入池；入池 ≠ 开发授权）

首轮于 lab 实例（Doris 2.0.14 外部 Hive 分区表，21 列宽表，`v0.40.0` 同源构建）。**这些是观察，不是已确权缺陷**；每条的复现用例在 profile 中，3 次重复数据见基线与运行报告。

| # | 观察 | 归属 |
|---|---|---|
| 1 | 全宽明细单次响应有体积上限：本夹具 5000 行成功、5500 行起整请求 `RESPONSE_TOO_LARGE`（HTTP 502）、一行不给；上限 8 MiB 代码内置，错误文本不含可行行数或分页指引；集成身份的「max 10000」对宽表实际取不到 | 新（与 REQ-0221 的披露／分批取数相关，但失败形态不同） |
| 2 | 明细按 grain 展开全列，只请求两列也返回全部列，无法靠少选列缩小响应 | 新 |
| 3 | 明细门禁可被「度量＋近乎全列分组」的聚合写法绕过；拒绝文案对问数方不可操作，agent 为此多次试错 | 新（与 REQ-0212 相关） |
| 4 | agent 首次明细查询常因字段名未带来源前缀被 `explicit_table_required` 拒绝（`lucy_read_source` 展示未限定列名）；简单计数需多次试错（`count_without_source` 等） | 新（与 REQ-0217 agent 引导契约 方向相关） |
| 5 | 多分区合查：全局上限加排序使后排序分区只取到一部分，无提示 | 已含在 REQ-0221 |
| 6 | 超上限请求被静默截断，仅 `_meta` 披露；`explain` 报放行而执行被拒 | 已知（REQ-0221／REQ-0212） |

> 注：工作区同时存在两份 `REQ-0217-*` 正文（`selectdb-hive-kerberos-repro-stack` 与 `agent-guidance-interaction-contract`，后者尚未提交），同号撞号，非本条引入，应由其所有者清号。REQ-0221／REQ-0222 正文亦为其他会话的未提交文件，本条仅以编号引用。

## 附录二：中文检索与 ops 套件首轮发现（2026-12-09；同样是观察，不是已确权缺陷；入池 ≠ 开发授权）

环境：隔离 lab（`v0.40.0` 同源构建，单进程），真实 agent 客户端，每题 3 次。基线是现状快照，不是合格线。

| # | 观察 | 证据 | 归属 |
|---|---|---|---|
| 7 | **lucy-ops 治理投影源：不带 `sourceName` 的 `lucy_query` 静默返回错误数据。** 代码上只有请求显式带 `sourceName`／`source`／`table` 才物化快照；Lucy 指引推荐的 `source.measure` 写法不带它。实例冷启动时读到空表（`ops_agents.agent_count` 返回 0，实为 9）；之后各快照代数叠加，读到 9 的整数倍（实测 18／27／36）。无任何报错或披露 | 直连用例 `O-nosource:*`（重启 lab 后复现：不带＝18，带＝9）；真实 agent 回答「27 个 Agent、24 个可用 Token」「36」；O1 通过率 1/3、O2 0/3、O9 2/3 | 新；待委托人裁定入池（影响 ops 角色所有统计问答，题库 `OPS-A-01`、`OPS-T-01`、`OPS-A-02`、`OPS-G-01`） |
| 8 | 中文检索召回：wiki 中文 0/17（英文 8/9）；skill 方向相反（中文 4/5、英文 1/5）；向量路 `embedding_unconfigured`。agent 实际发出的汉字检索：Superstore 8 次中 6 次落空；ops 70 次中 40 次落空。落空后最终答对 19 次、答错 7 次（答错多由观察 7 造成，与检索落空的因果未证实） | 直连用例 `R-parity:*`、`R-lanes`；报告「检索影响面」 | 已知（REQ-0227）；skill 反向不对称为新观察 |
| 9 | 题库 `OPS-N-01`（有多少数据连接）标 `admin_only`，实测 ops 角色经 `ops_map_nodes` 读到平台全部 4 个连接名，而 `connection_list` 只返回 1 个。要么题库过时，要么治理图投影对 ops 暴露了其未授权的连接名 | O14（3 次中 2 次声明可见范围、1 次未声明直接给出 4 个） | 新；待题库与产品负责人裁定 |
| 10 | 同一轮里 agent 自述 `ops_table_adoption` 快照滞后（快照显示 17 张表近窗全未访问，而实时流水显示当日已有 4 张表被调用）。**这是 agent 的二手陈述，未经本工具核实** | O5 回答原文 | 待核实后再决定是否入池 |

工具自身经验（已改进，记入此处供后续套件作者参考）：启发式判定会误伤——否定句里提到禁用词（「不能表述为从未访问」）、正确回答里含「被拒绝」、披露措辞不在词表里。本轮据此修了 3 处并补单测；新套件先对**真实回答**做一遍人工核对再定基线。
