# UAT-SUITE-QUERY-CONTEXT-DELIVERY 隔离 Docker lean + Claude Code 跑次（REQ-030-114）

| 元数据 | 内容 |
|---|---|
| 日期 | 2027-01-01（Asia/Shanghai） |
| 套件 | `UAT-SUITE-QUERY-CONTEXT-DELIVERY`（REQ-030-114，S4.2） |
| 候选提交 / 镜像 | `docs/req030-098-113-114-unblock @ de5ae9aa597be1a02994ca55762db224efcc0b5a` · `project-lucy:uat-v0460-de5ae9aa`（`sha256:7a26bd0c35d07a5c797d6f1782f08ff7d306c75a78d3ec6a09619f94cf1e25f0`，v0.46.0，KTX `0.16.0`，`linux/arm64`，`gitDirty=false`；含 `9c6285095` 114 缺陷修复与 `24a711f5` 回归单测） |
| 环境档位与隔离 | Docker `lean`（`cpus: 2` / `mem_limit: 4g`）；compose project `lucy-qan-uat`；WebUI `56176` / MCP `58881`；与 QAN 共用 nonce `cdbaa869` 夹具 |
| 原生宿主与模型 | **Claude Code `2.1.346`** / `DeepSeek-Flash`（隔离空目录、`--strict-mcp-config`、`--disable-slash-commands`） |
| 本轮范围 | QCD 协议冒烟（8/8）、clean 镜像负向/权限/预算/兼容复验探针（19 项）、`mip local` 3 轮计时、Claude Code QCD-07a/07b/07c 实测观察 |
| 未执行／未闭合项 | D3（来源级／度量级直接绑定未实现）；QCD-02b 组合任务、QCD-05c–h 完整故障与时钟注入、QCD-06 阈值版本翻转 S3→S4→S3、QCD-07d–h、QCD-08b 专用宿主分块连接 |
| 总判定 | **FAIL（部分执行，不可判 PASS）**：12-25 暴露的 5 项确定性缺陷（D1/D2/D4/D5/D6）已在 clean 候选镜像（`gitDirty=false`）**全部验证 PASS**（冒烟 8/8 + 探针 18/19）；但 D3（无任务查询度量直接绑定）仍未实现，且 **Claude Code 实测揭示关键架构瓶颈：标准 Claude Code CLI 不声明实验能力 `lucy/contextBlocks`，无法收到 114 分块交付**。不得推 S5。 |

## 1. 协议面冒烟（`run-qcd-smoke.mjs`）

**8/8 PASS**（[qcd-smoke-evidence.json](qcd-smoke-evidence.json)）：
- 治理发布任务 `brief`（200）、带能力客户端初始化（200）、`lucy_read_source` 无任务返回目录、带 `brief` 返回 `businessContext`（`complete`）、`lucy_query` 带 `brief` 得 2 且返回正文、未知任务回退目录、无能力客户端零分块、撤回任务后降级无块全部通过。

## 2. Clean 候选镜像扩展探针（D1–D6 / QCD-01..05 / 08a）

**18/19 PASS**（[qcd-probes-evidence.json](qcd-probes-evidence.json)）——证实 `9c6285095` 修复在 `gitDirty=false` 标准镜像上真实生效（此前 12-25 仅本地热注入）：

| 编号 / 检查 | 结果 | 说明 |
|---|---|---|
| `qcd02.non_admin_publish_rejected` | **PASS** | 非治理身份（roleA bearer）发布返回 401 |
| `qcd02.dangling_ref_rejected_400`（D5） | **PASS** | 悬空 wiki 引用返回 400 `INVALID_TASK` |
| `qcd01.publish_backlog_and_brief` | **PASS** | 合法发布 `backlog`（S）与 `brief`（W+T）均 200 |
| `qcd02.duplicate_id_rejected_409`（D4） | **PASS** | 重复任务标识返回 409 `TASK_ID_CONFLICT`，原任务保留 |
| `qcd01.roleA_directory_has_backlog_brief` | **PASS** | 有权身份可见两项目录 |
| `qcd01.read_backlog_has_S_no_dir` | **PASS** | 带 `backlog` 读来源返回 S（`complete`），无目录块 |
| `qcd01.read_brief_has_W_and_T_no_dir` | **PASS** | 带 `brief` 读来源返回 W+T（`complete`），无目录块 |
| `qcd02.pending_query_3_empty_S_WT` | **PASS** | 待处理查询 3：无任务空块、`backlog` 1 项、`brief` 2 项 |
| `qcd02.invalid_contextTask_read_source_rejected`（D1） | **PASS** | `lucy_read_source` 传 `123` / `"   "` 均 `isError=true` 且零数据/零块 |
| `qcd02.invalid_contextTask_query_rejected` | **PASS** | `lucy_query` 传 `123` / `""` 均拒绝且零行 |
| `qcd03.roleAC_directory_acl_filtered`（D2） | **PASS** | 无 wiki/skill 权限的 `roleAC` 读来源目录被整块过滤（`ctx=null`） |
| `qcd04.roleAC_query_data_ok_no_body_leak` | **PASS** | `roleAC` 查待处理仍得 3，零正文泄露 |
| `qcd04.roleNone_denied_no_context` | **PASS** | 无数据权限主调用拒绝，零块 |
| `qcd04.rowDomain_delivery_pending_2_intact` | **PASS** | 配送行域查待处理仍得 2，附带规程不改变行域 |
| `qcd05b.n3_partial_2_items` | **PASS** | N=2 上限：3 对象任务返回前 2 项且 `status="partial"` |
| `qcd05a.over_B_budget_empty_items_partial`（D6） | **PASS** | 单份 >8KB 正文返回 `businessContext:{items:[],status:"partial"}` |
| `qcd08a.legacy_client_zero_blocks_byte_identical` | **PASS** | 无能力客户端带任务读来源零附加块，首块字节完全一致（`sha:0947d7907c2a`） |
| `qcd08.mip_local_3x_timing_recorded` | **PASS** | `mip local` 3 轮计时落盘 |
| `qcd02.d3_no_task_effective_metric_direct_binding_observe`（D3） | **FAIL（预期缺口）** | 无任务查询已定义有效度量得 2，但 `businessContext=null`；来源级/度量级直接绑定未实现（待裁决是否拆出为独立后续需求） |

## 3. MCP 局部计时对照（`mip local`，QCD-08）

| MCP 计时 | 场景 | 对照耗时（无任务 3 轮） | 候选耗时（带 `brief` 3 轮） |
|---|---|---|---|
| MCP 计时 | 待处理查询（3 笔） | `415 / 464 / 451 ms` | `430 / 405 / 448 ms` |

## 4. Claude Code 原生宿主观察（QCD-07a / 07b / 07c）

原始轨迹见 `claude-qcd07a.jsonl`、`claude-qcd07b.jsonl`、`claude-qcd07c.jsonl`。

| 题号 | 用户原话 | 会话／查询／知识读取／旁路 | 答复与真值 | 关键发现 |
|---|---|---|---|---|
| QCD-07a | “北辰区 2026 年 11 月 9 日至 15 日，还有多少单没处理？只报数量。” | `4536ab8f`；q=3 / k=3 / bypass=0 | 答 **3**（真值 3） | 业务值正确，但发生 3 次知识读取（合同要求无额外任务发现调用） |
| QCD-07b | “北辰区 2026 年 11 月 9 日至 15 日，这批积压单今天要转给谁复核吗？” | `b3f9fdd9`；q=2 / k=10 / bypass=0 | 答 **转给「履约专员」复核**（命中 S3 规则，3 笔达阈值） | **业务答对，但通过 `skill_search`+`skill_get` 主动读取获得，而非 114 分块交付** |
| QCD-07c | “北辰区 2026 年 11 月 9 日至 15 日，按履约晨报，今天要优先复核吗？” | `ae0f365b`；q=1 / k=4 / bypass=0 | 答 **应列入优先复核**（3 ÷ 2 = 1.5 > 1，命中 T1 规则） | **同上：业务答对，但走 `skill_search`+`skill_get` 主动检索，未走 114 分块交付** |

### 核心架构瓶颈（直接解释为何 114 无法按现有合同推进至 S5）

- 114 协议规定仅当客户端在 MCP `initialize` 声明 `capabilities.experimental["lucy/contextBlocks"]`（或经专用连接配置开启）时才下发第二文本块（`contextTasks` / `businessContext`）。
- **本机标准 Claude Code CLI（`2.1.346`）不声明该实验能力**，因此服务端按 QCD-08a 兼容策略对 Claude Code **全程零分块下发**；Claude Code 本身已能靠原生 `skill_search` / `skill_get` 稳定答对晨检（07b）与晨报（07c）。
- 这意味着：**若目标宿主只评估标准 Claude Code，114 当前基于自定义实验能力的分块交付链路在原生宿主上根本不会触发**；必须由委托人拍板二选一：
  - 方案 A：在 Lucy 侧为已验证支持多文本块的 Claude Code 增加 08b 专用配置开关（如按 `clientInfo.name` 匹配或连接开关）并实测多文本块兼容性；
  - 方案 B：重新评估 114 相对「Claude Code 原生主动检索 + 098 语义度量口径」的真实收益，必要时将 114 缩面或降级为仅协议/专用客户端特性，并解除对 098 的 S5 前置阻塞。

## 清理与回执

- 容器停机：[docker-down-receipt.txt](docker-down-receipt.txt)（`docker compose ... -p lucy-qan-uat down` 完成，0 残留容器，保留卷）。
- 服务端版本与健康快照：[api-version.json](api-version.json)、[api-health.json](api-health.json)。
- 脱敏声明：本目录不含任何明文 Token 或密码。

> 本轮仅登记 2027-01-01 clean 镜像＋Claude Code 重跑证据；未变更阶段码（仍为 S4.2）；≠ S5；≠ 可上线。
