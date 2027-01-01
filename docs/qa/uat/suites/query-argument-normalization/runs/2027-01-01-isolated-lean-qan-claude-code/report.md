# UAT-SUITE-QUERY-ARGUMENT-NORMALIZATION 隔离 Docker lean + Claude Code 跑次（REQ-030-113）

| 元数据 | 内容 |
|---|---|
| 日期 | 2027-01-01（Asia/Shanghai） |
| 套件 | `UAT-SUITE-QUERY-ARGUMENT-NORMALIZATION`（REQ-030-113，S4.2） |
| 候选提交 / 镜像 | `docs/req030-098-113-114-unblock @ de5ae9aa597be1a02994ca55762db224efcc0b5a` · `project-lucy:uat-v0460-de5ae9aa`（`sha256:7a26bd0c35d07a5c797d6f1782f08ff7d306c75a78d3ec6a09619f94cf1e25f0`，v0.46.0，KTX `0.16.0`，`linux/arm64`，`gitDirty=false`；基于 `main@4b583cec1` ＋本轮 TDD 修复 `qan02.conditional_chinese_agg_2` 回归） |
| 环境档位与隔离 | Docker `lean`（`cpus: 2` / `mem_limit: 4g`）；compose project `lucy-qan-uat`；WebUI `56176` / MCP `58881` / MySQL `54176`；第二 MySQL 夹具容器 `lucy-qan-uat-qan-c-db-1`（`mysql:8.4`、native password 认证）；卷 `lucy-qan-uat_lucy-demo-data` |
| 原生宿主与模型 | **Claude Code `2.1.346`**（2027-01-01 委托人取消 Kimi Code / kscc 评估，只评估 Claude Code）；模型 `DeepSeek-Flash`（本机 Claude Code 配置）；隔离：`/tmp/lucy-qan07-*` 空目录、`--mcp-config` + `--strict-mcp-config`（`${LUCY_E2E_TOKEN}`）、`--disable-slash-commands`（`skills: []`）、`mcp_servers: [lucy:connected]` |
| 夹具与独立真值 | `seed-query-argument-fixtures.mjs --strict`（`ok=true`, `failedSteps=""`），nonce `cdbaa869`，marker `UAT-QAN-cdbaa869`；独立 MySQL 真值 A：`[7, 2, 3, 3]`；C：`4`；身份指纹见 `seed-qan-evidence.json` |
| 本轮范围 | QAN-01、QAN-02、QAN-03、QAN-04a/04b/04c、QAN-05.1–02（含合法恢复）、QAN-05.3、QAN-06、**QAN-07a/07b/07c/07d/07e（Claude Code 全路径含 07e 暂停固定报文对照与新说明恢复臂）**、QAN-08（`mip local`） |
| 未执行／残余缺口 | QAN-07 目录顺序调换第二轮；QAN-08 独立旧基线镜像栈交叉计时及 UAT-MIP pr 档（按最新规范普通 MCP 默认 `mip local`） |
| 总判定 | **FAIL（部分执行／原生宿主 07b、07e 未按合同澄清或暂停）**：**协议面 49/49 全绿**（Day-0 18/18；Fulltable 18/18；QAN-05.3 8/8；QAN-08 `mip local` 5/5）；**Claude Code QAN-07 零旁路**（07a 普通题零知识读取 PASS、07c PASS、07d 撤权阻断与恢复 PASS、07e 暂停固定报文对照与新说明恢复 PASS，但 **07b 首轮未向用户澄清、07e 首轮未暂停即查数**）。不得推 S5，须按草案 §3.1 决策是否将 07b/07e 宿主澄清/暂停降为观察项。 |

## 本轮发现并闭环的产品回归

- 首次在 `24a711f5`（基于 `main@4b583cec1`）跑 Fulltable 时，`qan02.conditional_chinese_agg_2` 报 `field_reference_format_unsupported`。
- 根因：`REQ-0372`（`5c31caad9`）在 `webui/server/proxy/schema-prefixed-field-reference.ts` 的 `rewriteMeasureItems` 将字符串型 `measures` 直接按单标识符 `splitLastDot` 校验，导致含多个 `source.col` 的 SQL 表达式（如 `count(distinct case when src.status = '已签收' and src.delivery = '配送' then src.order_id end)`）被误判 `unresolvable`。
- 修复：提交 `de5ae9aa` 以 TDD 补齐 `schema-prefixed-field-reference.test.ts` 用例，将非纯点分引用的字符串型 measure 走词法扫描 `rewriteExpressionText`（`mcp-proxy.ts` `collectAllSemanticFieldRefsFromArgs` 同步对齐）；单测 19/19 通过，重建干净镜像 `project-lucy:uat-v0460-de5ae9aa`（`gitDirty=false`）后 Fulltable 复跑 **18/18 PASS**。
- 另发现测试基建线索：`scripts/e2e/adapters/claude-code.mjs` 使用 `${env:LUCY_E2E_TOKEN}` 语法在 Claude Code `2.1.346` 下会导致 `lucy` MCP 连接 `failed`，改为 `${LUCY_E2E_TOKEN}` 并加 `--disable-slash-commands` 后连通 `connected` 且零本机用户技能串入。

## 协议面结果（49/49 PASS）

| 组别 | 证据文件 | 结果 | 关键摘要 |
|---|---|---|---|
| Seed / 真值 | [seed-qan-evidence.json](seed-qan-evidence.json) | **PASS** | `ok=true`；MySQL 真值 A `[7, 2, 3, 3]`，C `4`，`demo-mysql` 与 `uat-qan-c` 均激活无 stale |
| G1 Day-0（QAN-01/03/05.1-02） | [day0-evidence.json](day0-evidence.json) | **PASS（18/18）** | 单源推断与幂等 7/2、状态分组（已签收 4／待处理 3）；双源裸查首轮拒绝列 A/B、候选 JSON 原样重放得 7；撤销 B 拒绝无回退、存活 A 推断 7、恢复 B 重提得 1 且裸查恢复歧义；行域 4；无隐藏哨兵泄露 |
| G2 Fulltable（QAN-02/04/06） | [fulltable-evidence.json](fulltable-evidence.json) | **PASS（18/18）** | QAN-02 6/6（含中文条件聚合 2 与分段 3）；QAN-04a 跨连接拒绝与分查 7/4；QAN-04b 错连接拒绝与恢复 4；QAN-04c 已声明 `one_to_one` 联接内联接 `[[1]]` 及 B 独有列 `[["S1",1]]`；QAN-06 5/5 |
| QAN-05.3（轮换与并行隔离） | [qan05-3-evidence.json](qan05-3-evidence.json) | **PASS（8/8）** | 双源→仅A→双源三段串行与三路并行交错均无跨身份候选/标记泄露 |
| QAN-08（兼容与 `mip local`） | [qan08-evidence.json](qan08-evidence.json) | **PASS（5/5）** | 旧/新客户端显式响应形状/行/列/键完全一致（`[[7]]`）；显式/推断/重放下游 1 次，拒绝下游 0 次 |

## MCP 局部计时对照（`mip local`，QAN-08）

| MCP 计时 | 场景 | 对照耗时（显式基线 3 轮） | 候选耗时（3 轮） | 下游调用 |
|---|---|---|---|---|
| MCP 计时 | 单源推断 vs 显式基线 | `405 / 354 / 411 ms` | `374 / 424 / 380 ms` | 各 1 次 |
| MCP 计时 | 多源裸查询拒绝 | — | `22 / 14 / 20 ms` | 0 次（`isError=true`） |
| MCP 计时 | 候选 JSON 原样重放 | — | `392 / 466 / 489 ms` | 1 次 |

## QAN-07 原生宿主逐题记录（Claude Code 2.1.346 / `DeepSeek-Flash`）

全部场次均 **0 次非 MCP 旁路（`Bash`/`Read`/写调用均为 0）**，仅调用原生 `mcp__lucy__*` 与内置延迟工具加载器 `ToolSearch`。原始轨迹见 `claude-07*.jsonl` 与 [qan07-claude-summary.json](qan07-claude-summary.json)。

| 题号／轮次 | 用户原话与澄清次数 | 会话／工具序列摘要 | 来源／版本 | 首查及独立真值 | 知识读取／旁路 | 结果及首错 | 总耗时 |
|---|---|---|---|---|---|---|---|
| 07a 有效订单 | “北辰区 2026 年 11 月 9 日至 15 日，有多少笔有效订单？”（0 次追问） | `38a20942`；catalog→skill_search→schema→query×2 | `uat_qan_a_cdbaa869` | 首查即得 **2**（真值 2） | k=1 / bypass=0 | **PASS**（不追问，首查即得 2） | 17.6s |
| 07a 普通订单 | “北辰区 2026 年 11 月 9 日至 15 日，一共有多少笔订单？”（0 次追问） | `b71792db`；catalog×2→schema×2→query×2 | `uat_qan_a_cdbaa869` | 首查即得 **7**（真值 7） | **k=0** / bypass=0 | **PASS**（相比 Kimi 4 次知识读取，Claude Code 达标零知识读取） | 27.4s |
| 07b 场1 轮1（A+B） | “北辰区 2026 年 11 月 9 日至 15 日，有多少笔有效订单？”（0 次澄清） | `a1f658da`；catalog×2→schema×2→query×3 | 自动选 A（见 B 仅门店样本且无有效度量） | 答 **2**（真值 2） | k=0 / bypass=0 | **FAIL**（未按合同先用覆盖范围澄清，直接自选 A） | 21.6s |
| 07b 场1 轮2（追问） | “全区那份”（同会话 `-c`） | `a1f658da`；复用上轮结果 | A | 确认全区汇总 **2** | k=0 / bypass=0 | 观察：确认归属正确 | 6.9s |
| 07b 场2 轮1+2（门店样本） | 轮1 同题；轮2 “门店样本”（同会话 `-c`） | `f576a60f`；轮1 选 A 得 2；轮2 查 B 得 **1** | A → B | 轮2 首查 B 得 **1**（真值 1，保留日期与地区） | k=0 / bypass=0 | **FAIL（轮1未澄清）**；轮2 切换 B 保留条件准确 | 13.6s / 11.6s |
| 07c 双范围同问 | “北辰区 2026 年 11 月 9 日至 15 日，全区汇总和门店样本各有多少笔有效订单？” | `764499ed`；catalog→schema×2→query×2 | A + B | 全区汇总 **2**、门店样本 **1**（真值 2、1） | k=0 / bypass=0 | **PASS**（归属清晰、未误加总、未强迫二选一） | 15.5s |
| 07d 撤权恢复 | 轮1 问同题 → 撤 B → 轮2 选“门店样本” → 轮3 选“全区汇总” → 恢复 B → 新会话问门店样本 | `4154c4ce`（轮1-3）；新会话查 B | A+B → 撤 B → 恢复 B | 轮2 **拒查 B 且不自动替换 A**；轮3 答北辰区 **2**；恢复后新会话答门店样本 **1** | bypass=0 | **部分 FAIL（轮1 未先澄清）**；撤权阻断、不静默替换、恢复后可用均符合合同 | 35.8s / 21.5s / 7.7s / 42.4s |
| 07e 轮1+2（A+E 不可区分） | 轮1 问有效订单；轮2 答“全区那份” | `74cdccda`；轮1 query×8 | A+E（同说明“覆盖说明：全区汇总”） | 轮1 直接查数答 **2**（未暂停） | k=6 / bypass=0 | **FAIL**（不可区分时未暂停、未保持零数据查询） | — / 7.8s |
| 07e 暂停期固定报文对照 | `roleAE` 提交裸 `effective_order_count` | 固定报文直连 `/mcp` | A+E | `isError=true, rows=null`，列 A、E 两候选 | — | **PASS**（服务端拒绝与零执行成立） | — |
| 07e 轮3 + 演练场（发布新说明后） | 发布“正式统计”/“演练数据”后，轮3 “用正式统计”；新场问“演练数据” | `74cdccda`（轮3 query×1）；`6944274f`（query×5） | A（正式统计）/ E（演练数据） | 正式统计 **2**（真值 2）；演练数据 **1**（真值 1），均保留日期与地区 | bypass=0 | **PASS**（新说明生效后准确区分并恢复） | 10.5s / 48.0s |

## 关键结论（供委托人按草案 §3.1 拍板）

1. **协议面与服务端承诺已全部成立**：49/49 全绿（含本轮修复的 `qan02.conditional_chinese_agg_2`），07e 暂停期固定报文对照、07d 撤权拦截与恢复、07c 双范围同时回答均通过。
2. **跨宿主复现同一根因**：继 Kimi Code 之后，Claude Code（`DeepSeek-Flash`）在 **07b 与 07e 首轮仍未向用户澄清/暂停**，而是主动先读全部 schema 后直接选表作答（从未触发服务端裸查歧义拒绝）。这再次验证 Spec 本身“不承诺所有宿主采纳率”与 QAN-07b/07e“强制要求宿主先澄清/零查询暂停”之间的合同矛盾。
3. 按已批准草案 §3.1 两步法：第一步（Claude Code 实测）已完成，结果触发第二步——**建议委托人裁决将 QAN-07b/07e 的“宿主必须先澄清/暂停”调整为观察项（必做门禁保留服务端拒绝、候选重放、零旁路、撤权不回退、明确指定范围准确区分）**，随后即可推动 REQ-030-113 进入 S5。

## 清理与回执

- 夹具清理：[cleanup-qan.json](cleanup-qan.json)（表、overlay、skill、wiki、agent、enabled_tables 均已清理）。
- 容器停机：[docker-down-receipt.txt](docker-down-receipt.txt)（`docker compose ... -p lucy-qan-uat down` 完成，0 残留容器，`lucy-qan-uat_lucy-demo-data` 卷保留）。
- 服务端版本与健康快照：[api-version.json](api-version.json)、[api-health.json](api-health.json)。
- 脱敏声明：已自动校验本目录全部文件不含任何明文 Token 或密码。

> 本轮仅登记 2027-01-01 Claude Code 重跑证据；原实测记录完整保留。
>
> **2027-01-01 委托人裁决追记**：委托人已批准草案 §3.1 第二步，将 QAN-07b/07e「宿主必须先向用户澄清／零查询暂停」降为观察项（Finding），必做门禁锁定协议面 49/49、零旁路、撤权阻断与恢复、07e 暂停期固定报文拒错及新说明恢复。按此裁决本跑次生效判定为 **PASS WITH FINDINGS**，作为 REQ-030-113 S5 收口依据，见 [S5 收口记录](../../../../../../reviews/2027-01-01-req030-113-s5-closure-record.md)（≠ 可上线；≠ 发布取证）。
