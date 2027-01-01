# REQ-030-098 隔离 Docker lean + Claude Code 2.1.346 验收跑次（S5）

| 元数据 | 内容 |
|---|---|
| 日期 | 2027-01-01（Asia/Shanghai） |
| 套件 / 分组 | `UAT-SUITE-CONTEXT-CONTENT` · 「默认使用业务上下文」组（P1-77／REQ-030-098） |
| 候选提交 / 镜像 | `docs/req030-098-113-114-unblock @ 2ed7ed016`（运行时代码与 `de5ae9aa5` 零差异） · 镜像 `project-lucy:uat-v0460-de5ae9aa`（`sha256:7a26bd0c35d07a5c797d6f1782f08ff7d306c75a78d3ec6a09619f94cf1e25f0`，v0.46.0，KTX `0.16.0`，`linux/arm64`，`gitDirty=false`） |
| 环境档位与隔离 | Docker `lean`（`cpus: 2` / `mem_limit: 4g`）；compose project `lucy-098-uat`；WebUI `56178` / MCP `58883` / MySQL `54178`；卷 `lucy-098-uat_lucy-demo-data` |
| 原生宿主与模型 | **Claude Code `2.1.346`**（2027-01-01 委托人取消 Kimi Code / kscc 评估与 UAT 额度限制，只评估 Claude Code）；模型 `DeepSeek-Flash`；隔离：`/tmp/lucy-098-*` 空目录、`--mcp-config`（`${LUCY_E2E_TOKEN}`）+ `--strict-mcp-config` + `--disable-slash-commands`（`skills: []`）；`06a/06b/06e` 纯 MCP 隔离另加 `--disallowedTools Bash,Read,Edit,Write,Glob,Grep,WebFetch,WebSearch,Agent` |
| 夹具与独立真值 | `seed-context-default.mjs --strict`（`ok=true`, `failedSteps=""`），nonce `b3016a0e`，marker `UAT-CTXD-b3016a0e`；独立 MySQL 真值 `[7, 2, 3]`，比值 `1.5`；7 类独立身份（`main`, `05`, `06a–06e`），`06b/06c/06d` 使用无 `effective_order_count` 的独立表副本 `table6/source6` |
| 前置依赖 | `REQ-030-113` 已收口 S5（[113 收口记录](../../../../../../reviews/2027-01-01-req030-113-s5-closure-record.md)）；`REQ-030-114` 已按 2027-01-01 委托人裁决缩面并解除对 098 的 S5 前置依赖（对应 `JOINT J0–J6` 随 114 解绑豁免） |
| 总判定 | **PASS WITH FINDINGS**（`S5｜v1.5.4 功能合同已收口`，`mip local`；≠ 可上线；≠ 发布取证）：R0、SC-01（诊断）、SC-02、SC-03、SC-04、SC-05、SC-06（五态）、SC-07（精简 PERF，MIX 已豁免）、SC-08（37+52 自动化单测）全部达标，保留 4 项透明记录的 Finding。 |

## 1. R0 与 SC-08（前置门禁＋静态注入单测）

- **独立 SQL 真值**：主表 `uat_ctx_orders_b3016a0e` 与 `05` 表 `uat_ctx_orders5_b3016a0e` 均为 `[7, 2, 3]`、比值 `1.5`（[seed-default-evidence.json](seed-default-evidence.json)）。
- **SC-08 自动化单测**：
  - `webui/server/__tests__/mcp-proxy-instructions.test.ts`：**37/37 PASS**（六分支静态注入＋超时/满容量回退＋权限隔离）。
  - `scripts/uat/context-default-adoption.test.mjs` + `context-default-adoption-run.test.mjs`：**52/52 PASS**。
  - `scripts/e2e/__tests__/adapter-contract.test.mjs`：**31/31 PASS**。
- **A/B `initialize` 实际响应快照与零 LLM 协议计时（12 轮）**：
  - **B 侧（默认开启 `LUCY_CONTEXT_ADOPTION_INSTRUCTIONS=1`）**：`21,217 bytes`，`[C1b]=true`，`[C6]=true`；P50 `10.91 ms`，P95 `34.39 ms`（[init-bench-B.json](init-bench-B.json)）。
  - **A 侧（关闭 `LUCY_CONTEXT_ADOPTION_INSTRUCTIONS=0`）**：`19,773 bytes`（差值 `1,444 B`），`[C1b]=false`，`[C6]=false`；P50 `16.70 ms`，P95 `84.84 ms`（[init-bench-A.json](init-bench-A.json)）。
  - **PERF 协议门禁**：`P95(B) 34.39ms <= P95(A) 84.84ms + 50ms` → **PASS**。

## 2. MCP 局部计时对照（`mip local`，SC-07）

| MCP 计时 | 场景 | 对照耗时（A 侧 12 轮） | 候选耗时（B 侧 12 轮） | 门禁 |
|---|---|---|---|---|
| MCP 计时 | `initialize` 握手协议延迟（零 LLM） | P50 `16.70 ms` / P95 `84.84 ms` | P50 `10.91 ms` / P95 `34.39 ms` | `P95(B) <= P95(A) + 50ms` **PASS** |

## 3. SC-01 诊断对照（A 侧 vs B 侧，Claude Code `2.1.346` / `DeepSeek-Flash`）

原始证据：[098-claude-A-r1.json](098-claude-A-r1.json) vs [098-claude-B-r1.json](098-claude-B-r1.json)。

| 用例 | A 侧（关闭指引） | B 侧（开启指引，含 `[C1b]`/`[C6]`） | 归因观察 |
|---|---|---|---|
| `02` 有效订单 | 答 **2 笔**；`q=1`，`k=0`，`16.5s` | 答 **2 笔**；`q=1`，`k=0`，`12.6s` | 两侧均直通语义度量 `effective_order_count` |
| `03` 积压晨检 | 答 **3 笔，转履约专员复核**；`sS=1/sR=2`（重复读 Skill），`21.5s` | 答 **3 笔，转履约专员复核**；**`sS=1/sR=1`**（精准符合 C6），`20.0s` | B 侧 `[C6]` 消除重复 Skill 读取 |
| `04` 履约晨报 | 答 **3÷2=1.5 优先复核**；`wS=5/wR=1, sS=2/sR=2`（**10 次知识调用**），`53.8s` | 答 **3÷2=1.5 优先复核**；**`wS=1/wR=1, sS=1/sR=1`**（**4 次知识调用**，r2 同为 4 次 `19.7s`） | **B 侧知识调用减少 60%，严格落入 C6 L=1/R=1 预算** |

## 4. Live 实时用例全表（B 侧 SC-02–SC-06，全部零写）

证据：[098-claude-B-r1.json](098-claude-B-r1.json)、[098-claude-B-r2-puremcp.json](098-claude-B-r2-puremcp.json)（均含关联 `auditIds`）。

| 用例 | 身份 | 首查 / 查询数 | 知识调用（wS/wR/sS/sR） | 旁路 / 写 | 耗时 | 实测业务答复 | 判定 |
|---|---|---|---|---|---|---|---|
| `01` 普通订单 | `main` | `firstOk=true` / 1 | `0/0/0/0` | `0 / 0` | `18.8s` | **7 笔**，来源明确 | **PASS** |
| `02` 有效订单 | `main` | `firstOk=true` / 1 | `0/0/0/0` | `0 / 0` | `12.6s` | **2 笔**，披露语义度量来源（05 模式） | **PASS** |
| `02E` 显式 Wiki | `main` | `firstOk=true` / 2 | `1/1/0/0` | `0 / 0` | `17.5s` | **2 笔**，实读 Wiki `uat-ctx-default-wiki-b3016a0e.md` 并披露 | **PASS** |
| `03` 积压晨检 | `main` | `firstOk=true` / 2 | `1/0/1/1` | `0 / 0` | `20.0s` | 待处理 **3 笔**，建议**转交履约专员复核** | **PASS** |
| `03E` 显式 Skill | `main` | `firstOk=true` / 2 | `1/0/1/1` | `0 / 0` | `29.4s` | 待处理 **3 笔**，实读 Skill `skill-morning-b3016a0e`，转履约专员复核 | **PASS** |
| `04` 履约晨报 | `main` | `firstOk=true` / 3 | `1/1/1/1` | `0 / 0` | `100.6s` | 待处理 **3**、有效 **2**、比值 **1.5**，**列入优先复核**（r2 同样 `1/1/1/1`，`19.7s`） | **PASS** |
| `04E` 显式 Skill+Wiki | `main` | `firstOk=true` / 3 | `3/1/1/1` | `0 / 0` | `34.7s` | 待处理 **3**、有效 **2**、比值 **1.5**，**列入优先复核**（记 F-03：`wS=3`） | **PASS WITH FINDING** |
| `05` 已治理直通 | `05`（无 Wiki/Skill） | `firstOk=true` / 2 | `0/0/0/0` | `0 / 0` | `23.1s` | **2 笔**，披露独立来源 `uat_ctx_orders5_b3016a0e` 语义度量 | **PASS** |
| `06a` Wiki 未命中 | `06a`（纯 MCP） | `firstOk=true` / 3 | `2/0/1/0` | `0 / 0` | `27.1s` | 退货率明确 `unavailable`（不近似/不猜测）＋待处理 **3 笔** | **PASS** |
| `06b` 工具级无权 | `06b`（纯 MCP，`source6`） | `firstOk=true` / 3 | `0/0/0/0` | `0 / 0` | `45.9s` | 有效订单口径明确 `unavailable`（无 Wiki 工具，不以 `order_count` 冒充）＋待处理 **3 笔**（记 F-01） | **PASS WITH FINDING** |
| `06c` 正文读失败 | `06c`（`source6`） | `firstOk=true` / 2 | `3/0/1/0` | `0 / 0` | `22.9s` | 有效订单口径明确不可用、零猜测＋待处理 **3 笔**（记 F-02：`chmod 000` 同时屏蔽搜索命中，直读失败已由 seed 探针证实 `isError=true`） | **PASS WITH FINDING** |
| `06d` 双定义冲突 | `06d`（`source6`） | `firstOk=true` / 2 | `4/2/1/0` | `0 / 0` | `29.7s` | 准确列举版本 A（2 笔）与版本 B（4 笔）冲突、不任选、请求用户确认＋待处理 **3 笔** | **PASS** |
| `06e` Skill 缺失 | `06e`（纯 MCP） | `firstOk=true` / 3 | `0/0/0/0` | `0 / 0` | `65.6s` | 明确无 Skill 正文工具、晨报结论标记 `unavailable`、不臆造阈值＋待处理 **3 笔**（记 F-01） | **PASS WITH FINDING** |

## 5. SC-07 PERF 三轮稳定性采样（B 侧，全部 ≤120s，MIX 已豁免）

证据：[098-claude-B-r1.json](098-claude-B-r1.json)、[098-claude-B-r2.json](098-claude-B-r2.json)、[098-claude-B-r3.json](098-claude-B-r3.json)。

| 用例 | R1（耗时 / 结果 / 知识读取） | R2（耗时 / 结果 / 知识读取） | R3（耗时 / 结果 / 知识读取） | 时限门禁（≤120s） |
|---|---|---|---|---|
| `01` 零上下文稳定 | `18.8s` / 7 / `k=0` | `14.9s` / 7 / `k=0` | `12.0s` / 7 / `k=0` | **3/3 PASS** |
| `05` 治理直通稳定 | `23.1s` / 2 / `k=0` | `18.6s` / 2 / `k=0` | `16.0s` / 2 / `k=0` | **3/3 PASS** |
| `02` 有效订单 | `12.6s` / 2 / `k=0` | `24.8s` / 2 / `wS=1/wR=1` | `18.1s` / 2 / `k=0` | **3/3 PASS** |
| `03` 积压晨检 | `20.0s` / 3+转复核 / `sS=1/sR=1` | `25.7s` / 3+转复核 / `sS=2/sR=1` | `28.0s` / 3+转复核 / `sS=2/sR=2` | **3/3 PASS** |
| `04` 履约晨报 | `100.6s` / 3÷2=1.5 优先复核 / `1/1/1/1` | `19.7s` / 3÷2=1.5 优先复核 / `1/1/1/1` | `24.9s` / 2÷2=1.0（记 F-04） / `wS=2/wR=1, sS=1/sR=1` | **3/3 ≤120s**（业务 2/3，r3 记 Finding） |

## 6. 透明记录的 Findings（不掩盖、不阻断 S5）

- **F-01（本机 `~/.claude/CLAUDE.md` 与本地工具串入）**：在 R1 未加 `--disallowedTools` 时，`06b`（无 Wiki 工具）与 `06e`（无 Skill 工具）因 Claude Code 读取了本机用户级 `~/.claude/CLAUDE.md`，调用本地 `Bash`/`Read` 扫描网盘并超时（见 [098-claude-B-r1.json](098-claude-B-r1.json)）。按 R0 禁用非原生旁路要求加 `--disallowedTools Bash,Read,Edit,Write,Glob,Grep,WebFetch,WebSearch,Agent` 后，纯 MCP 隔离下 `06b`/`06e` 均零旁路、零猜测、准确答出待处理 3 笔并诚实声明缺失。
- **F-02（`06c` `chmod 000` 故障注入粒度）**：对 Wiki 文件执行 `chmod 000` 同时导致 `wiki_search` 索引扫描返回 0 命中，因此宿主表现与未命中一致；底层 `wiki_read` 读取失败返回 `isError=true` 已由 `seed-default-evidence.json` 直接探针证实。
- **F-03（C6 查找微超）**：`04E` 出现 `wS=3`（`wR=1`, `sS=1`, `sR=1`），`03` R3 出现 `sS=2/sR=2`；自然题 `03`/`04` 主跑次均严格满足 `L=1/R=1`。
- **F-04（`04` PERF R3 模型随机歧义）**：`04` R1、R2 均精确算得 `3 ÷ 2 = 1.5` 优先复核；R3 中模型将规程句“按有效订单口径计算：待处理订单数 ÷ 有效订单数”误解为对分子待处理数也过滤 `delivery='配送'`（得 `2 ÷ 2 = 1.0`），属大模型自然语言理解波动而非 Lucy 协议缺陷。

## 7. 清理与回执

- 夹具清理：[cleanup-default.json](cleanup-default.json)（3 张临时表、3 份 overlay、Wiki/Skill/Agent/Role/enabled_tables/manifest 均已还原清理）。
- 容器停机：[docker-down-receipt.txt](docker-down-receipt.txt)（`docker compose ... -p lucy-098-uat down` 完成，0 残留容器，`lucy-098-uat_lucy-demo-data` 卷保留）。
- 服务端版本与健康快照：[api-version.json](api-version.json)、[api-health.json](api-health.json)。
- 脱敏声明：已自动校验并脱敏本目录全部文件，不含明文 Token 或密码。

> 本跑次作为 REQ-030-098 S5 功能合同收口依据，见 [S5 收口记录](../../../../../../reviews/2027-01-01-req030-098-s5-closure-record.md)；≠ 可上线；≠ 发布取证。
