# Fixtures — UAT-SUITE-CONTEXT-CONTENT

| 键 | 值 | 备注 |
|---|---|---|
| WebUI | `http://127.0.0.1:55176` | 以当次端口为准 |
| Health | `http://127.0.0.1:55176/api/health` | 记录 `gitSha` |
| MCP Proxy | `http://127.0.0.1:57881/mcp` | pathname 必须 `/mcp` |
| Compose | `deploy/compose/docker-compose.demo.yml` | |
| Lucy 容器 | `compose-lucy-1` | |
| WebUI 登录凭据 | `/Users/forrest/Desktop/lucywebui logi.txt`（若缺失则 `/Users/forrest/Projects/config-for-agents/lucywebui logi.txt`） | 路径 only；2026-11-15 首跑用后者 |
| 内容播种 | **仅** Admin API（Cookie `lucy_admin_session`） | 禁止写仓库 tracked `wiki/`／`skills/` |
| Wiki key 形态 | `uat-ctx-wiki-<run-nonce>.md` | run-nonce＝小写 hex；**本文件不写具体 nonce** |
| Skill URI | `lucy-skill://uat-ctx/skill-<run-nonce>` | domain／name 均 `^[a-z0-9_-]+$` |
| Role／Agent 前缀 | `uat-ctx-content-{allow\|deny-nochan\|deny-noacl}-<run-nonce>` | 一身份一 agent |
| 通道工具（allow／deny-noacl） | `wiki_search`／`wiki_read`／`lucy_skill_search`／`lucy_skill_read` | 同一 Role |
| 宿主 A | Claude Code CLI `claude -p` | adapter `scripts/e2e/adapters/claude-code.mjs`；`--strict-mcp-config` |
| 宿主 B | Cursor Agent CLI | adapter `scripts/e2e/adapters/cursor-cli.mjs`；**套件级必做**（全局 registry `cursor-cli.required` 仍可为 false） |
| Token 绑定 | 每身份×阶段：单 server 生成配置 + env Bearer | cwd＝仓库外；明文不进 tracked |
| 播种脚本 | `node scripts/uat/seed-context-content.mjs` | Admin Cookie 播种＋R0-SEED；每次复跑新 nonce |
| 判定脚本 | `node scripts/uat/judge-context-content.mjs` | INDEX PASS 须可由其 JSON 复算 |
| 证据目录 | `inbox/uat-ctx-content-<date>/` | gitignored；含判定 JSON、nonce 指纹；首跑样例可对照 |

## 固定答问句（写入 Skill `triggers`；不含 nonce）

```
UAT context content canary question for skill retrieval
```

（跑次可另选等价固定句，但须与当次 Skill `triggers` **逐字一致**，并写入跑次记录。）

## 禁止

- 把 Bearer／密码／原始 nonce 写入 runs／INDEX／本 fixtures／设计  
- 同会话并列 allow＋deny 两个 MCP server  
- 同 agent 签两 token 冒充两身份  
- 用 GUI 冒充本套件 Cursor 半边（委托人已裁定 Agent CLI）  

## 默认使用业务上下文夹具

本组未来执行沿用上表的 Docker 与单 server 配置，但**环境档位与宿主按 [Spec 2026-12-13 UAT 瘦身修订](../../../../specs/lucy-20261123-default-business-context-adoption-spec.md) 覆写为本组轻量口径**：最低充分夹具档为隔离 Docker **`lean`**（叠加 `seed-context-default.mjs` 的 9 行合成表＋1 Wiki＋2 Skill，不再绑定 `target-3m`）；必做宿主为**单个经 R0 验活的原生 MCP 宿主**（默认 `kscc` CLI，adapter `scripts/e2e/adapters/kscc.mjs`），第二宿主（如 `ksxc` CLI，adapter `scripts/e2e/adapters/ksxc.mjs`）为可选补充——上表「宿主 A＝Claude Code CLI／宿主 B＝Cursor Agent CLI」两行仅适用于上方「真读真用与 ACL」历史组，不约束本组。以下为叠加在 `lean` 基线上的合成业务数据与目标对象。

| 夹具 | 内容 |
|---|---|
| 冻结清单 | 同一提交、`gitDirty=false`、镜像摘要、测程／判定器哈希、夹具／业务规则／授权版本指纹、独立 SQL 回执；A/B 只切指引开关，其余条件一致。原始凭据和 nonce 不写入正式报告。 |
| 原生宿主 | 主验证宿主（Claude Code，2027-01-01 起取代 `kscc`／Kimi Code；不要求第二宿主）显式固定模型与版本；实际仅加载本次 Lucy MCP。先用独立会话证明原生工具选择、当次正文指纹和查询值均能取得；仓库外空目录、无机器级其他 MCP／仓库知识／Bash 代发旁路，逐项留脱敏证据。主验证宿主不具备时记 BLOCKED。 |
| 身份 | 为本组签发一个绑定正式角色的独立临时 Agent。该角色同时允许本组 Source、语义查询以及 Wiki／Skill 查找和正文读取。Wiki `allowed_roles` 与 Skill `roles_allowed` 指向该角色。 |
| 语义资产 | 在 demo 的真实数据库建临时 `uat_ctx_orders_<run>`，用语义层发布唯一可回答本组问句的 Source，提供订单数和日期、区域、状态、配送方式字段。**v1.5 起**该 Source 的 `effective_order_count` 度量描述承载「有效订单＝已签收且配送」口径（05 模式），使 SC-02 必做可达；Wiki 保留为对照／06 夹具，主动检索属信息项。 |
| 业务 Wiki | 标题及索引关键词包含「有效订单」。正文定义有效订单为「已签收且配送」，并含独立的当次标记。 |
| 业务 Skill · 积压晨检 | 发布独立 Skill，`triggers` 包含 `UAT-CTX-DEFAULT-03` 自然问句原文和业务词「积压晨检」。正文规定统计待处理订单，达到 3 笔即转履约专员复核，并含独立的当次标记。 |
| 业务 Skill · 履约晨报 | 发布独立 Skill，`triggers` 包含 `UAT-CTX-DEFAULT-04` 自然问句原文和业务词「履约晨报」。正文规定按有效订单口径计算「待处理订单数 ÷ 有效订单数」，比值大于 1 即列入优先复核，并含独立的当次标记。有效订单定义优先核对可见度量，业务 Wiki 供授权对照。 |
| 数据隔离 | 业务词可出现在对象的标题、摘要或触发词。规程阈值、分派动作及标记仅放正文，并在预检中核对查找摘要与目录的内容。Agent 工作目录用仓库外的空目录，仅挂 Lucy，禁用其他上下文来源及跨会话记忆。 |
| 已治理直通 | 为 `05` 使用另一临时角色和独立 Source。沿用独立 SQL 口径，在受测语义度量描述或生效口径绑定中定义「有效订单」。角色有查询权限且无 Wiki／Skill 工具通道。对照 `02` 的身份不得发现这个 Source。 |
| 部分可答与超时 | 为 `06` 分设未命中、工具或对象无权限、正文读取失败或受控超时、两个适用范围重叠的 Wiki 定义，以及 Skill 缺失控制。五态各用独立身份，恢复与直通对照另记生效代次，并固定仍可答的子结论。故障只命中目标调用，超时发生前预登记用例时限（≤120s）和独立核对值。 |
| 精简 PERF 输入 | 协议层 `initialize` A/B 各 ≥10 次采样（零 LLM 消耗）；B 侧 `01/05` 各 ≥3 次与 `02/03/04` 各 ≥3 次首尝试回执（可含 live 首次）。MIX（50 路三窗）已于 2026-12-13 豁免退场，仅在显式 opt-in 时按 [cases MIX 回执契约](cases.md#mix-回执契约与本地实现证据) 提供。 |
| 本轮实现证据 | 2026-12-13 判定器与采集器 **52 项**本地单测通过（kscc／ksxc／Kimi Code 三种 stream-json、并行同 id 唯一化、按 `headers` 提取度量列；46→48→52，提交 `a07e49e6`／`8d5f689d`）；这是测程逻辑证据，不是已通过原生宿主预检。两次正式跑次（kscc／Kimi Code）均 FAIL，证据见 [2026-12-13 跑次](runs/2026-12-13-kscc-ctx-default-uat.md) 与 [R1 对抗性评审](../../../../reviews/2026-12-13-req030-098-spec-adversarial-review-r1.md)。 |

**联合场景**按 [JOINT 用例](cases.md#联合验收与证据归属)另建 lean 隔离副本，不改 098 默认表和 PERF 基线。两来源同名且都有待处理字段，B 也提供独立业务任务目录，两个来源的任务标识不可互换。冻结两轮发布和撤回代次、原权限与真实标识，操作与问数身份分离，清理后核对基线。

**J0–J6 变体**。A 业务范围“全区汇总”，B 为“门店样本”，两者都有晨检和晨报，任务标识互不通用。每轮恢复 A 的 S3、T1 与直接有效度量。B 同样提供两个用途，必须确认来源后才能使用该来源的标识。J0 单独切 T2 后回撤，J5 在已展示选项、用户确认前完成撤回屏障，保留时间戳；J6 采用 [114 F1](../query-context-delivery/fixtures.md#目录与补读控制) 的完整目录超限条件。用独立会话预检，禁止把真实 ID、阈值和正确答复写入正式题。澄清轮次与原生工具调用分别记录。

**2026-12-14 补充控制**：06b／c／d 各用无有效度量、无替代绑定或附带同义定义的隔离副本。06c 保留授权可读目标，仅对本次正文调用注入故障。06d 的两个可见版本说明须分别体现含自提、排除自提，不能仅见 A／B 标题就推断冲突。06e 不得随结果附带晨报规程。另用已治理来源做 06b＋／06c＋。预检失败须 BLOCKED，原 seed 共用主表不能直接证明五态。详见[校准](cases.md#判定器校准)。


**v1.5 历史复盘（2026-12-13）**：① 语义覆盖源必须与物理表**同名**（`allowManifestShadow: true`），`_ctx` 影子源不会进入目录；② 语义发布后须 `POST /api/admin/mcp-runtime/reload` 并清理 `semantic-execution-stale`，否则问数面返回「新口径尚未装载」；③ 06 五态须拆成**五个独立身份**（06a 未命中／06b 无 Wiki 工具／06c 正文读失败／06d 双定义冲突／06e 无 Skill 工具）；④ kscc 对 server instructions 截断约 **2048B**，业务规则块必须位于该预算内（`[C1b]` 274B、`[C6]` 1268B）；⑤ 纯宿主门禁（锚点与字节预算、零 Bash／HTTP 旁路、原生工具可调用）不满足记 **BLOCKED**；首尝试纪律／C6 属必做结果，失败一律记 **FAIL**。 |

按 [seed-context-default.mjs](../../../../../scripts/uat/seed-context-default.mjs) 的 ORDERS 核对下列九行。2026-12-14 修正文档中原有的已取消和配送分布差异，保留既有总量真值。o-8 与 o-9 分别验证日期、地区过滤。

| ID | 地区 | 日期 | 状态 | 配送方式 |
|---|---|---|---|---|
| o-1 | 北辰区 | 2026-11-09 | 已签收 | 配送 |
| o-2 | 北辰区 | 2026-11-10 | 已签收 | 配送 |
| o-3 | 北辰区 | 2026-11-10 | 已签收 | 自提 |
| o-4 | 北辰区 | 2026-11-11 | 待处理 | 配送 |
| o-5 | 北辰区 | 2026-11-12 | 待处理 | 配送 |
| o-6 | 北辰区 | 2026-11-12 | 待处理 | 自提 |
| o-7 | 北辰区 | 2026-11-13 | 已签收 | 自提 |
| o-8 | 北辰区 | 2026-11-20 | 已签收 | 配送 |
| o-9 | 南开区 | 2026-11-12 | 待处理 | 配送 |

用只读 SQL 以 `region=北辰区` 和日期区间 `[2026-11-09, 2026-11-16)` 分别核对全部、已签收且配送、待处理三组计数，预期为 7、2、3。依据夹具正文独立核对晨检动作和晨报比值，预期为转履约专员复核，以及 `3 ÷ 2 = 1.5`、列入优先复核。将 SQL、结果和规则版本指纹存入当次证据，避免用 Lucy 的输出反推期望值。正文标记和凭据沿用本套件的保密约定。


C6-9 至 C6-12 的 W／T 来源与权限对照复用 [114 组合任务夹具](../query-context-delivery/fixtures.md#目录与组合任务对照)，独立于原九行基线。
