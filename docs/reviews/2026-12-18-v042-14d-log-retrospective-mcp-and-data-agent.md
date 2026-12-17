# Lucy v0.42.0 客户侧 14 天运行日志复盘：MCP 与 Data Agent 能力缺口及下阶段 Spec 推导

| 项目 | 内容 |
|---|---|
| 文档类型 / 版本 | 运行日志复盘与产品能力诊断 / v1.0，2026-12-18 |
| 分析基线 | 客户侧运行版本 `Lucy 0.42.0`（提交 `516be9f889ce`，随包 KTX `0.16.0`）；仓库对照基线 `main @ 2a68d43c`（`VERSION=0.43.0`，含 `v0.44.0` 范围单 v0.7） |
| 数据窗口 | 2026-12-04 09:44:37 ~ 2026-12-17 23:55:30（Asia/Shanghai，近 14 天） |
| 样本规模 | 83,287 条调用流水（`ok=62,320`，`error=16,873`，`denied=4,094`）、9,707 条问询记录（用户原始问询 408，系统推断问询 9,299）、24 个活跃调用主体（含未鉴权空主体） |
| 证据等级 | 客户侧全量审计导出聚合统计（现场采样）＋ 主干 `v0.43.0`/`v0.44.0` 文档差集核对 |
| 脱敏说明 | 本文已脱敏所有客户真实账号、IP、站点域名及具体业务查询原文，仅保留客户端类型、工具名、错误码、连接类别与聚合统计指标 |
| 授权边界 | 本文仅作为产品能力复盘与下一迭代 Spec 起草输入，**不构成开发授权、范围单变更或线上发布承诺**；任何新 Spec 须按 `docs/governance/DEVELOPMENT.md` 独立入需求池并走终稿确权流程 |

---

## 1. 核心结论与大盘去噪

仅看大盘聚合指标会严重高估真实交互体验：全量 `lucy_query` 表面成功率为 **93.2%**（43,237 / 46,397），但其中 **78.9%**（36,603 次）来自固定定时监控脚本（`data-monitor` / `ad-monitor`，成功率 99.5%）。将定时监控剥离后，**真实交互式 MCP 用户与定制 Data Agent 的体验存在显著能力缺口**：

| 调用群组 | 总调用数 | 全量成功率 | 业务工具成功率（剔除 GET/DELETE/POST/HEAD） | `lucy_query` 单次成功率 | 含查数问询失败率（至少错 1 次） | 失败问询最终未恢复占比 |
|---|---:|---:|---:|---:|---:|---:|
| **A. 通用 MCP 客户端**（Codex / Claude Code / Cursor / WorkBuddy / OpenClaw 等） | 23,974 | **44.4%** | **71.3%** | **56.4%** (2,082/3,693) | **60.6%** (393/649) | **51.9%** (204/393) |
| **B. 定制/业务 Data Agent**（`lucy-codex-fused` / `lucy-lite` / `ua-ad-warehouse` / `adflow-lucy` / `data-kitchen-qa` 等） | 16,547 | 88.1% | 88.0% | **79.3%** (4,513/5,690) | **37.8%** (676/1,790) | **84.6%** (572/676) |
| **C. 定时监控脚本**（`data-monitor` / `ad-monitor`） | 36,725 | 99.4% | 99.4% | 99.5% (36,417/36,603) | 5.7% (173/3,048) | 98.3% (170/173) |
| **D. 未鉴权 / 空主体** | 2,815 | 0.0% | 0.0% | 0.0% (0/1) | — | — |
| **E. 其他探针 / 回归脚本** | 3,226 | 18.2% | 68.9% | 54.9% (225/410) | 68.9% (91/132) | 81.3% (74/91) |

核心发现归纳为三句话：
1. **传输协议层把部分主流 MCP 客户端直接挡在门外**：`GET` 协议调用 16,336 次几乎 **100% 失败**（仅 1 次成功），导致 **OpenClaw 0% 业务可用**、**WorkBuddy Connector 100% 失败**、**原生 Codex 87.5% 流量浪费在断连重连噪声**、**Cursor 被迫自建私有 `stdio` 桥接**。
2. **工具契约与语义层对异构 LLM 极不友好**：通用 MCP 客户端单次 `lucy_query` 成功率仅 **56.4%**（Claude Code 仅 **46.7%**，92.3% 的问询遭遇查数报错，平均单问询试错 9.65 次），`field_exposure_unavailable`（433 次）、参数 Schema 零宽容与报错缺少自愈提示是主因。
3. **上下文体积、长尾延迟与知识召回拖垮复杂分析**：`lucy_catalog` P90 载荷高达 **327.7 KB**（Max **898.6 KB**），`lucy_query` 触发 **1,205 次截断**（含 738 次单行截断），财务与 Hive 慢查询 P90 达 **38–75 秒**（WorkBuddy 场景 P90 达 **221.4 秒**），`lucy_skill_search` **88.7%** 返回空结果（读转化仅 3.7%）。

---

## 2. 五大主流目标 Agent 工具专项体检

按产品明确的主流支持清单（**Claude Code、Cursor、Codex、WorkBuddy、OpenClaw**），逐一拆解 14 天真实表现：

| 主流 Agent 工具 | 活跃主体数 | 总调用数 | 协议层占比 (`GET`/`DELETE`/`POST`) | 业务工具成功率 | `lucy_query` 单次成功率 | 查数问询失败率 | 失败后未恢复占比 | `lucy_query` 截断率（占 ok） | `lucy_query` P50 / P90 / Max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| **Claude Code** | 8 | 3,543 | 14.4% (509 GET 全挂) | 63.5% | **46.7%** (878/1,882) | **92.3%** (180/195) | 27.2% | 20.2% (177) | 3.1s / 22.1s / 60.4s |
| **Cursor** (`stdio-bridge`) | 2 | 734 | 0.0%（私有桥接绕过） | 77.4% | **61.9%** (249/402) | **58.8%** (40/68) | **82.5%** | 17.7% (44) | 2.1s / 35.9s / 54.9s |
| **Codex（原生 MCP）** | 10 | 17,073 | **87.5%** (14,934 次) | 78.4% | **66.4%** (810/1,219) | **56.4%** (158/280) | **69.6%** | 20.7% (168) | 7.4s / 36.4s / 406.2s |
| *对照：Codex 定制封装 (`lucy-codex-fused`)* | 1 | 7,134 | 0.0% | 96.3% | **77.2%** (711/921) | 41.0% (93/227) | 41.9% | 6.0% (43) | 2.0s / 11.1s / 120.5s |
| **WorkBuddy**（Connector + CLI） | 5 | 415 | **77.1%** (320 GET 全挂) | 49.5% | **32.1%** (18/56) | **60.0%** (12/20) | **91.7%** | 11.1% (2) | **34.4s / 221.4s / 466.7s** |
| **OpenClaw** (`openclaw-bundle-mcp`) | 2 | 1,339 | **100.0%** (1,324 GET + 15 DEL) | — (0 次) | **0%** (0 次) | — | — | — | — |

### 2.1 逐工具症结画像

1. **OpenClaw（P0 阻断：0% 业务可用）**
   - 7 个活跃日内发起 1,339 次调用，**0 个成功 Session、0 次业务工具调用**；1,324 次 `GET` 中 1,322 次死在 `subscription_closed_before_finish`，2 次 `upstream_status=404`。
   - 同期日志出现 `mcporter (via mcp-remote 0.18.3)`（576 次，290 次 `GET` 全挂）与 `mcp-remote-fallback-test`（306 次 `GET` 全挂），表明外部已尝试通过 `mcp-remote` 降级绕行，但仍被服务端 `GET` SSE 流异常中断拦截。

2. **WorkBuddy（P0 接入阻断 + P1 财务慢查询超时）**
   - `WorkBuddy Connector` 发起 319 次调用，**100% 失败**（301 次 `GET subscription_closed_before_finish` + 16 次 `404` + 2 次 `subscription_upstream_unavailable`），未能进入任何业务工具。
   - 通过 CLI/HTTP 绕行的 56 次 `lucy_query` 成功率仅 **32.1%**；主要查询财务分析库视图，耗时 **P50 34.4s、P90 221.4s、Max 466.7s**，6 次触发 `absolute_execution_deadline`，失败后 **91.7%** 直接终止。

3. **Codex（P0 协议噪音 + P1 查数截断与延迟）**
   - 原生 `codex-mcp-client` 是客户侧使用最广的交互式客户端（10 个主体），但 **87.5%**（14,934/17,073）流量消耗在 `GET`（8,796 次，100% 失败：8,094 次 `subscription_closed_before_finish` + 688 次 `404`）和 `DELETE`（6,137 次）上。
   - 查数端 Top 失败原因为 `field_exposure_unavailable`（83 次）、`Timeout`/`Cancelled`（67 次）、`detail_true_rows_unavailable`（18 次）、`ambiguous_field`（17 次）、`count_without_source`（13 次），且 20.7% 的成功查询被截断。
   - **对照结论**：绕开 MCP 协议并加入前置检索的 `lucy-codex-fused` 将查数成功率从 66.4% 提升至 **77.2%**、P90 延迟从 36.4s 降至 **11.1s**、问询未恢复率从 69.6% 降至 **41.9%**，证明“传输层稳定 + 服务端自动上下文/参数辅助”对原生 Codex 具有极高体验杠杆。

4. **Claude Code（P0 工具契约摩擦最重）**
   - 真实业务调用最活跃（3,034 次），但 `lucy_query` 单次成功率仅 **46.7%**（1,882 次），**92.3%** 的查数问询至少失败 1 次，**74.9%** 遭遇 ≥2 次连续失败，平均每问询调用 **9.65 次 `lucy_query`**。
   - 高频撞墙点高度集中：`filters_field_required`（135 次）、`field_exposure_unavailable`（107 次）、`ambiguous_field`（99 次）、`explicit_table_required:<empty>`（88 次）、`count_without_source`（41 次）、`filters_op_unsupported`（36 次）。Claude 自身反思能力把最终未恢复率压低到 27.2%，但付出了极高的轮次、耗时与 Token 代价。

5. **Cursor（P1 缺官方适配 + 语义暴露与超时）**
   - 几乎全部流量来自私有 `cursor-lucy-stdio-bridge`（733/734 次），说明官方原生 MCP 接入未在 Cursor 侧跑通，用户被迫自维护 `stdio` 桥接脚本。
   - 虽然绕过了 `GET` 断连风暴，但 `lucy_query` 成功率仅 **61.9%**，且失败后 **82.5% 未能恢复**；主因高度集中于 **`field_exposure_unavailable`（68 次，占其查数报错的 44%）** 与 `Timeout`/`Cancelled`（45 次），P90 耗时达 35.9s。

---

## 3. 六大产品能力缺口详证

### 缺口 1（P0）：MCP Streamable HTTP / SSE 传输层异常与协议噪声污染审计
- **量化证据**：
  - 全量 `GET` 16,336 次：**1 次 ok，13,688 次 error，2,647 次 denied**（失败率 99.99%）。
  - 细分：`subscription_closed_before_finish` **11,310 次**、`route_not_found` **2,520 次**、`upstream_status=404` **2,347 次**、`EXECUTION_RUNTIME_RELOADING` **118 次**、`subscription_upstream_unavailable` **26 次**。
  - 时间爆发特征：12 月 11 日起持续高发（12-11: 2,032；12-12: 1,269；12-13: 548；12-14: 2,162；12-15: **5,028**；12-16: 2,267；12-17: 3,029）。
  - `opencode` 客户端 126 次 `POST` 100% 命中 `missing_bearer`（鉴权头传递方式不兼容）。
  - 9,299 条系统推断问询中，**3,659 条（39.4%）工具调用数为 0**，全部是 `GET`/`DELETE` 协议断连产生的审计噪声。
- **根因定位**：Streamable HTTP `GET` 订阅通道在反代/服务端空闲超时或执行层重载时异常断流（而非按 MCP 协议返回明确 `405` 或实现无损重连/心跳保活），且缺少覆盖五大客户端的传输层自动化回归门禁。

### 缺口 2（P0）：`lucy_query` 参数契约零宽容与报错缺乏“一次自愈”闭环
- **量化证据**：
  - `client_schema_failure` **501 次** + `validation_failed` **572 次** + 策略侧参数拦截（`measures_expr_forbidden_on_scoped` **88 次**、`explicit_table_required:<empty>` **186 次**、`source_ambiguity_gate` **42 次**、`raw_query_forbidden` **18 次**）。
  - 高频具体模式：
    - 过滤器结构与操作符不兼容：`filters_field_required`（135 次）、`filters_op_unsupported`（83 次）、`filters_values_required`（12 次）；
    - 缺连接参数：`lucy_read_source:connection_required`（50 次）、`lucy_query:connection_required`（25 次 + 上游 10 次）、`lucy_certified_route:connection_required`（11 次）；
    - 语义限定与聚合语法反直觉：`ambiguous_field`（290 次，单表查询仍被跨表同名字段/别名拦截）、`count_without_source`（92 次）与 `Measure expr 'count(id)'/'max(price)' does not reference any source`（104+ 次）；
    - 明细与行级权限冲突：`measures_expr_forbidden_on_scoped`（88 次）、`detail_true_rows_unavailable`（31 次）、`row_policy_requires_wrapped_tool`（17 次）。
- **根因定位**：工具输入 Schema 假设调用方严格遵守 Lucy 私有 DSL，未在代理层做安全参数归一化；错误信封未统一返回“候选字段 / 合法操作符 / 可直接复用的修正示例”。

### 缺口 3（P0）：`field_exposure_unavailable` 跨连接持续高发
- **量化证据**：
  - 全周期命中 `field_exposure_unavailable` 共 **433 次**（12-08 至 12-17 连续 10 天发生，12-14 单日峰值 115 次）。
  - 并非单库孤立问题，横跨 **10 个数据连接**：Hive 仓 A（158 次）、Hive 仓 B（91 次）、Doris 主库（50 次）、业务只读库 A（40 次）、报表库（35 次）、财务库（17 次）、`lucy-ops`（12 次）、营销 API 库（11 次）等。
  - 重创全部三大主力交互式 MCP 工具：Claude Code（113 次）、Codex（76 次）、Cursor（68 次）。
- **根因定位**：字段暴露账本（field exposure）在语义发布/重载或元数据刷新窗口中存在空洞、未就绪或与物理表元数据不一致，且发生时无清晰降级或自愈引导。

### 缺口 4（P1）：上下文载荷膨胀（Context Bloat）与高频静默截断并存
- **量化证据（载荷过大）**：
  - `lucy_catalog`（836 次）：**P50 = 84.9 KB，P90 = 327.7 KB，Max = 898.6 KB**（千表规模下全量吐出，直接挤压 LLM 有效上下文窗口）。
  - `entity_details`（35 次）：P50 = **185.5 KB**（且 54.3% 被拒）。
  - `discover_data`（9 次）：P90 = **407.4 KB**，P50 耗时 **43.4 秒**。
  - `lucy_read_source`（4,507 次）：P90 = **72.5 KB**，Max = **392.5 KB**。
- **量化证据（查询截断与空结果）**：
  - `lucy_query` 共发生 **1,205 次截断**（`response_truncated=true`）：`data-kitchen-qa` 截断率 **99.3%**（399/402）、`adflow-lucy` **89.2%**（223/250）、`codex-mcp-client` **20.7%**、`claude-code` **20.2%**。
  - **异常信号**：1,205 次截断中有 **738 次 `response_row_count = 1`**（字节 P50 = 4.5 KB，P90 = 69.5 KB），其中 `data-kitchen-qa`（399 次）和 `adflow-lucy`（223 次）100% 是单行截断，高度指向宽表大字段字节阈值触发或 `limit=1` 场景下的截断判定失真。
  - 成功查询中 **12.3%（5,299/43,237）返回 0 行**（业务仓库 Agent 达 21%–22%），而分区预检工具 `lucy_freshness` 全周期仅被调用 245 次。

### 缺口 5（P1）：Skill 检索 88.7% 空转，部分暴露工具 100% 不可用
- **量化证据**：
  - `lucy_skill_search` 调用 **2,830 次**（`lucy-codex-fused` 1,964 次、`lucy-lite` 799 次），其中 **2,511 次（88.7%）响应 ≤160 字节（空结果）**，最终触发 `lucy_skill_read` 仅 **104 次（转化率 3.7%）**，且命中全部集中在单一业务域的 7 个 Skill。
  - `wiki_search` 调用 3,215 次，780 次（24.3%）≤200 字节，`wiki_read` 转化率 19.7%（632 次）。
  - 多个已暴露工具 100% 报错，徒增模型误调成本：`lucy_certified_route`（17 次，100% 失败）、`lucy_report_template`（2 次，100% 失败）、`lucy_continue_question`（1 次，100% 失败 `not_exhausted`）。

### 缺口 6（P1/P2）：异构数据源可靠性两极分化 + 问询归因与审计导出断点
- **数据源分化与长尾延迟**：
  - 监控库（99.4%–99.8% 成功）与分析主库落差巨大：营销 API 库成功率仅 **43.4%**（502 次）、财务库 **53.9%**（388 次，**P90 耗时 75.5s，Max 466.7s**）、Hive 主仓 B **67.0%**（3,088 次，**P90 38.2s**）、Hive 主仓 A **72.6%**（3,856 次，P90 16.4s）、Doris 主库 **75.2%**（901 次）。
  - 元数据读取同样过慢：`lucy_read_source` 在 Hive 主仓 B 上 **P50 = 4.4s、P90 = 14.9s、Max = 131.9s**。
  - 上游中断高频：`Timeout` 185 次、`Cancelled` 123 次、`upstream_unavailable:aborted` 54 次、`absolute_execution_deadline` 13 次、`ECONNREFUSED` 10 次。
- **问询归因与可观测性断点**：
  - `lucy_begin_question` 979 次调用中 **717 次（73.2%）被拒绝**（报错 `begin_not_available`，且日志出现 `decision_reason=allowed` 与 `outcome=denied` 矛盾），导致 95.8%（9,299/9,707）的问询缺失真实用户提问原文。
  - 审计证据包导出接口（`/api/admin/audit/export-pack-v2`）本次全部失败（`complete` 返回 `409 integrity_or_relation_failed`；`diagnostic` 返回 `502/503`）；单次 CSV 导出上限 10,000 行且不支持 `offset`；`OPS_EVIDENCE_RUNTIME_NOT_READY` 45 次；`delivery_status` 100% 为 `unknown`，`lucy_platform` 100% 为空。

---

## 4. `v0.42.0` 现场缺口 vs `v0.43.0` / `v0.44.0` 现有规划差集对照

客户现场运行 `v0.42.0`，主干已演进至 `v0.43.0` 且 `v0.44.0` 范围单已挂车 9 份独立 Spec。下表核对**已覆盖项 vs 真实盲区**，避免重复立项：

| 现场缺口 | `v0.43.0` 已合入 `main` | `v0.44.0` 现有范围单（在途） | 差集判定（是否仍为真缺口） |
|---|---|---|---|
| **1. MCP `GET` SSE 断连风暴与五大主流客户端接入兼容**（OpenClaw 0%、WorkBuddy 100% 失败、Codex 87.5% 噪声、Cursor 私有 bridge） | 无专项覆盖 | `REQ-0205` 仅校验工具契约 Profile；`REQ-0283` 仅做 Token 配置下载；**无传输层/SSE/五客户端 CI 专项** | **完全未解（真盲区，P0）** |
| **2. `lucy_query` 参数 Schema 零宽容与歧义/聚合摩擦**（Claude Code 46.7%） | `REQ-0282` 修 `lucy_read_source` 别名；`REQ-0259` 补失败恢复指引 | `REQ-030-113`（参数归一化，S2 在途）；工作区另有 RLS 分析查询形态草稿 | **部分覆盖**：需将 Claude Code/Codex 高频的 `filters_field_required`、`filters_op_unsupported`、`dimensions` 字符串简写、`COUNT(*)` 单表推断并入 `REQ-030-113` 或补增量 Spec，并强验报错自愈闭环 |
| **3. `field_exposure_unavailable` 跨 10 连接持续 433 次高发** | `REQ-0278` 打通行受限源只读元数据投影 | 无专项覆盖 | **基本未解（真盲区，P0）**：`REQ-0278` 仅覆盖行受限源，未根治跨 10 连接普遍出现的暴露账本缺失/失效 |
| **4. 目录/元数据载荷爆炸（328–899 KB）与 `lucy_query` 1,205 次截断（738 次单行截断）** | 无专项覆盖 | `REQ-030-114`（查询结果附带治理口径，注意反而可能增加载荷） | **完全未解（真盲区，P1）**：急需目录分页/搜索瘦身与单行截断根因修复 |
| **5. `lucy_skill_search` 88.7% 空转 + 僵尸工具 100% 报错** | 无专项覆盖 | `REQ-0252`（统一工具注册表，可借机控制暴露面） | **部分覆盖**：可借 `REQ-0252` 隐藏未就绪工具（`certified_route`/`report_template`），但 **Skill 召回率与空转治理完全未解（P1）** |
| **6. 异构数据源慢查询（财务 75s / Hive 38s）与 `lucy_read_source` 15s 延迟** | 无专项覆盖 | 无专项覆盖 | **完全未解（真盲区，P1）** |
| **7. `lucy_begin_question` 73.2% 被拒（`begin_not_available`）与审计证据包导出失败** | `REQ-0218`/`0219`/`0220` 升级问询采集、IO 留痕与时间线 | 无专项覆盖 | **部分覆盖**：需现场验证 `REQ-0218` 是否消除 `begin_not_available` 状态矛盾，并补齐审计导出分页与 409/502 修复（P2） |

---

## 5. 下一迭代（v0.44+ / v0.45）候选 Spec 推导矩阵

基于上述差集，建议将**已规划但未补齐的项**直接回灌到 `v0.44.0` 在途 Spec，并将 **4 个完全未解的高优真盲区** 拆分为独立候选 Spec 草稿（遵循 `docs/governance/DEVELOPMENT.md` 命名与闭口层级规范，具体挂入 `v0.44.x` 还是 `v0.45.0` 由版本列车容量裁定）：

| 编号 | 建议 Spec 文件名（草稿） | 优先级 | 关联已有项 / 关系 | 受影响画像（初判） | 核心能力与变更点 | 核心量化验收目标（推导自现场基线） |
|---|---|---|---|---|---|---|
| **CAND-01** | `lucy-20261218-mcp-transport-and-five-clients-compat-spec.md` | **P0** | 新建独立 Spec（补齐 `REQ-0205` 与 `REQ-0283` 的传输层空白） | 问数方 `↑`、运维方 `↑`、治理方 `＝`、管理层 `＝` | 1. 根治 Streamable HTTP `GET` SSE 断流（`subscription_closed_before_finish`）与 Session `404` / 热重载 `EXECUTION_RUNTIME_RELOADING` 优雅恢复（或按 MCP 规范显式返回 `405` 停止无效轮询）；<br>2. 兼容 `opencode` / `WorkBuddy Connector` / `OpenClaw` / `Cursor` / `Codex` / `Claude Code` 鉴权与握手；<br>3. 提供官方 Cursor/OpenClaw 标准接入配置（消除私有 `stdio-bridge`）；<br>4. 建立 **5 大主流 Agent 自动化协议冒烟矩阵**；<br>5. 审计视图默认折叠纯协议心跳噪声 | - 5 大工具握手＋基础业务调用通过率 **100%**（OpenClaw/WorkBuddy 从 0% → 100%）；<br>- `GET` 异常报错率从 99.99% 降至 **< 1%**；<br>- 0 工具调用的噪声推断问询下降 **≥ 90%** |
| **CAND-02** | `lucy-20261218-field-exposure-resilience-and-self-heal-spec.md` | **P0** | 新建独立 Spec（延续 `REQ-0278` 但覆盖全连接通用场景） | 问数方 `↑`、运维方 `↑`、治理方 `＝`、管理层 `＝` | 1. 定位并修复跨 10 连接持续出现的 `field_exposure_unavailable`（433 次），确保语义发布/重载/冷启动时暴露快照原子切换不留空窗；<br>2. 发生暴露缺失时返回精确根因与可执行修复/降级指引（符合第一性原理“禁止无逃生硬拒绝”）；<br>3. 增加跨连接暴露完整性自检探针 | - 正常已授权表 `field_exposure_unavailable` 误报降至 **0**；<br>- 确属未暴露场景 100% 返回可定位字段与逃生指引 |
| **CAND-03** | *回灌扩充既有 Spec*：`REQ-030-113`（`query-argument-normalization`）＋ `REQ-0259` 复核 | **P0** | 扩充 `v0.44.0` 在途 Spec，不另起平行 Spec | 问数方 `↑`、治理方 `＝`、运维方 `＝`、管理层 `＝` | 1. 在 `REQ-030-113` 参数归一化清单中强制覆盖现场 Top 撞墙项：`filters` 常见操作符映射、`dimensions` 字符串数组归一化、单源上下文 `COUNT(*)` / `count(col)` 自动绑定、单表 `ambiguous_field` 免误伤；<br>2. 所有 `client_schema_failure` / `validation_failed` 统一返回含 1-shot 修正示例的结构化错误信封；<br>3. 借 `REQ-0252` 工具注册表隐藏未就绪的 100% 失败工具（`lucy_certified_route`/`lucy_report_template`） | - Claude Code / Codex / Cursor 模拟题库单次 `lucy_query` 成功率 **≥ 85%**（对比现场 46.7%–66.4%）；<br>- 单问询平均试错次数降至 **≤ 2 次**（对比 Claude Code 9.65 次）；<br>- 失败后一次自愈率 **≥ 80%** |
| **CAND-04** | `lucy-20261218-mcp-context-budget-and-truncation-contract-spec.md` | **P1** | 新建独立 Spec（与 `REQ-030-114` 协同控制总载荷） | 问数方 `↑`、治理方 `＝`、运维方 `＝`、管理层 `＝` | 1. `lucy_catalog` / `lucy_read_source` / `entity_details` 支持关键词过滤、分页与轻量摘要模式，防止千表目录单次返回 300–900 KB 撑爆上下文；<br>2. 修复 `response_row_count = 1` 却标记 `response_truncated=true`（738 次）的判定逻辑，对真实字节截断返回明确被截断列名与列裁剪/分页建议 | - `lucy_catalog` 默认摘要模式 P90 载荷 **≤ 20 KB**（对比现场 327.7 KB）；<br>- 单行查询误截断降至 **0**，真实截断 100% 附带结构化续取/裁剪提示 |
| **CAND-05** | `lucy-20261218-metadata-cache-and-slow-query-guard-spec.md` | **P1** | 新建独立 Spec（补齐 Hive/财务慢查询与元数据延迟） | 问数方 `↑`、运维方 `↑`、治理方 `＝`、管理层 `＝` | 1. 为 `lucy_read_source`（尤其是 Hive/外部目录）建立受语义版本驱逐的元数据热缓存；<br>2. 为财务/大表长尾查询提供超时分级预警、执行进度/降级提示与强制分区/时间范围引导，减少 200–466s 死等与 `absolute_execution_deadline` | - Hive `lucy_read_source` 命中缓存 P90 **≤ 1.0s**（对比现场 14.9s）；<br>- 超时/取消类错误率下降 **≥ 50%** |
| **CAND-06** | `lucy-20261218-skill-recall-and-audit-export-hardening-spec.md` | **P1/P2** | 新建独立 Spec（可按需拆分为 Skill 召回 与 审计导出两项） | 问数方 `↑`、治理方 `↑`、运维方 `↑`、管理层 `↑` | 1. 诊断并优化 `lucy_skill_search` 88.7% 空召回（混合检索/降噪回退/按域提示），避免封装 Agent 每轮无效空搜；<br>2. 排查 `lucy_begin_question` `begin_not_available`（717 次）状态矛盾；<br>3. 修复审计证据包导出 `409`/`502` 并为流水导出补齐 `offset`/游标分页（解除 10,000 行截断限制） | - `lucy_skill_search` 有资产域命中率提升至 **≥ 60%**；<br>- 合法会话 `lucy_begin_question` 误拒率为 **0**；<br>- 10 万级调用流水支持稳定分页导出且证据包导出通过门禁 |

---

## 6. 建议的下一步推进顺序

1. **优先立项两项 P0 新 Spec 草稿**：先起草 `CAND-01`（MCP 传输层与五大主流 Agent 兼容）与 `CAND-02`（`field_exposure_unavailable` 根治），这是决定 OpenClaw / WorkBuddy 能否用起来、以及 Claude Code / Cursor / Codex 体验能否翻盘的最高杠杆点。
2. **同步回灌 `REQ-030-113`（v0.44.0 在途）**：在 `REQ-030-113` 进入 S3 开发前，将本文第 3 节统计的 Claude Code / Codex 高频参数撞墙清单直接纳入其验收用例（SC）。
3. **补齐客户侧 `v0.43.0` 升级后的复测基线**：客户升级到 `v0.43.0` 后，按同口径导出 7–14 天日志，重点复核 `REQ-0218`（问询采集）、`REQ-0259`（错误指引）、`REQ-0278`（行受限元数据）与 `REQ-0282`（别名解析）的真实改善幅度。
