# Cases — UAT-SUITE-INTEGRATION-MCP-CAP

| ID | 标题 | 必做 | SC | 期望摘要 |
|---|---|---|---|---|
| UAT-IMC-R0 | 环境／身份／故障命中门禁 | 是 | SC-01／02 | 双 class Agent、独立 SQL、大响应与慢查询可命中；通过线已预注册 |
| UAT-IMC-01 | workloadClass 持久化与 OpenAPI | 是 | SC-01 | 读写／缺省 interactive／审计 |
| UAT-IMC-02 | 系统间必须 integration 打标 | 是 | SC-02 | 夹具与 SOP；未打标不得充当本套件 integration 臂 |
| UAT-IMC-03 | 多 integration Agent 打满 borrow（含轻／重混合） | 是 | SC-03 | `capacityScope=workload`（或等价）；无新上游；**轻元数据＋重查询混合**计入 `integrationActive`（REQ-0122 §10.3／SC-03 跨 Spec） |
| UAT-IMC-04 | borrow 满时 interactive 仍成交 | 是 | SC-04 | 独立 SQL 正确 |
| UAT-IMC-05 | 大明细流式触顶 | 是 | SC-05／06 | 不完整缓冲；interactive 仍成交 |
| UAT-IMC-06 | 上游出口全普查封闭 | 是 | SC-06 | 清单含 readUpstreamBody＋pipeResponse／passthrough；与 Task 0 grep 模式 diff 空；抽测 initialize＋原 pipe 路径触顶 |
| UAT-IMC-07 | 预算：容量拒绝 vs 豁免 | 是 | SC-07 | 容量拒绝不扣 calls；integration 豁免预算＋影子计数；SC-06 中止按 OQ-3(a) 结算 |
| UAT-IMC-08 | T2 混压预注册通过线 | 是 | SC-08 | 成功率＋p95 分母 |
| UAT-IMC-09 | Agent 编辑枚举 | 是（N/A） | SC-01 | **本轮裁定不做 WebUI 枚举** → 固定 **N/A**，以 IMC-01 OpenAPI 为据 |
| UAT-IMC-10 | T4 hold 宽限后回落 | 是 | SC-09 | wait≥hold+5s；capacity 回落 |
| UAT-IMC-11 | 观测＋指引诚实性 | 是 | SC-10／11／12 | health 聚合＋agentId Top-N＋用量聚合＋影子计数；指引含非官方声明与最低契约；sentinel 持续越线定义 |
| UAT-IMC-12 | 延长 soak | 否* | 稳健 | 冒烟可选；**高压收口门禁强制并入 HP-05** |
| UAT-IMC-13 | integration 握手轻量路径 | 是 | SC-13 | 静态指引；不占 instructionsWork 槽位；`tools/list` 同构 |
| **UAT-IMC-HP-R0** | **高压收口前置** | **收口必做** | SC-03–05／08／09／12 | 慢源／大包／T1 基线／sentinel 可命中；未命中 → HP 全组 `BLOCKED` |
| **UAT-IMC-HP-01** | **borrowMax 全量保活＋轻／重混合** | **收口必做** | SC-03／04 | 闭合 F1；`integrationActive=borrowMax` 实机；interactive 正臂 |
| **UAT-IMC-HP-02** | **SC-06 实机大包触顶** | **收口必做** | SC-05／06 | 闭合 F2；服务端中止＋interactive 成交 |
| **UAT-IMC-HP-03** | **T2 混压主档／加压＋OQ-A3** | **收口必做** | SC-08 | 闭合 F3；主档 10＋加压 20；窗 ≥60s；对照冻结通过线 |
| **UAT-IMC-HP-04** | **T4 hold＋5s 回落** | **收口必做** | SC-09 | 闭合 F4；停压后 wait≥`CANCEL_HOLD_MS`+5s |
| **UAT-IMC-HP-05** | **sentinel 全程＋持续越线** | **收口必做** | SC-12（＋IMC-11 载荷） | 闭合 F5；连续 3 窗越线＝FAIL；IMC-12 soak 并入本臂 |

> **门禁口径（委托人 2026-11-28 确认）**：冒烟／首轮正式跑次可停在 `PASS WITH FINDINGS`；**主张功能合同收口（S5）或 INDEX 翻无 Findings 的 PASS 前，`UAT-IMC-HP-*` 须全绿**。缺夹具记 `BLOCKED`，不得用单元／短查询假绿。

---

## UAT-IMC-R0 — 环境／身份／故障命中

### 步骤

1. 冻结候选 gitSha／镜像／资源档；启动隔离 Compose；记录 Task 0 预注册通过线。
2. 创建 Agent-I（`integration`）与 Agent-E（`interactive`），独立 Token；验证 OpenAPI／存储。
3. 独立 SQL 核对目标 source；两侧 `initialize → tools/list → lucy_query` 小查询成交。
4. 校准：慢查询在途；超限大响应可构造；记录 `CANCEL_HOLD_MS`。

### 期望

- 任一项未命中 → 依赖用例 `BLOCKED`，不得假绿。

---

## UAT-IMC-01 — workloadClass 持久化

### 步骤

1. 新建 Agent 不传 class → 读回 `interactive`。
2. 更新为 `integration` → 读回一致；审计有变更。
3. OpenAPI schema 含字段。

### 期望

- 与 SC-01 一致；错误 class 值拒绝。

---

## UAT-IMC-02 — 打标 SOP

### 步骤

1. 本套件 integration 臂必须使用 class=integration 的 Agent。
2. 用 interactive Agent 冒充系统间臂跑 IMC-03 前置检查应被测程拒绝（夹具断言）。

### 期望

- 测程 fail-closed，防止标错身份。

---

## UAT-IMC-03 — 多 Agent 打满 borrow（含轻／重混合）

### 步骤

1. 记录 `global`、`R`、`borrowMax`。
2. **重查询臂（原口径）**：≥2 个 integration Agent 合计占满 borrowMax（慢查询保活）。
3. 再发 integration 重查询；记录 scope／是否新上游（DB 在途）。
4. **轻／重混合臂（REQ-0122 §10.3 必做）**：在可复现的饱和或逼近饱和条件下，≥2 个 integration Agent **混合**发起轻元数据工具（至少含 `lucy_read_source`）与重查询；确认轻工具调用同样计入 `integrationActive`（不得因元数据独立池而不计 workload）。
5. 混合臂触达 `borrowMax` 后再发轻或重 integration 调用；核对拒绝与上游计数。
6. **interactive 正臂**：同窗用 interactive Agent 发元数据／小查询，证明不因 integration 饱和而误杀员工主路径（与 IMC-04 可合并取证，但本臂须显式记录轻工具成交）。

### 期望

- 重查询臂：立即 workload 拒绝（如 `query_concurrency_exceeded`）＋机读 scope；上游计数不增。
- 混合臂：轻工具计入 `integrationActive`；触顶拒绝且**无新上游**；不得出现「只跑重查询才绿、轻工具绕过 borrowMax」的假绿。
- interactive 正臂：元数据／小查询仍可成交。

### 反例

- 仅单 Agent 墙拦住、多 Agent 穿透 → **FAIL**。
- 轻工具不增 `integrationActive` 或绕过 `borrowMax` 而两套件仍绿 → **FAIL**（REQ-0122 SC-03 组合证据失败）。

---

## UAT-IMC-04 — interactive 在 borrow 满时成交

### 步骤

1. 保持 IMC-03 饱和。
2. Agent-E 小查询；独立 SQL 核对。

### 期望

- 成交；不因 integration 饱和而失败。

---

## UAT-IMC-05 — 大明细流式触顶

### 步骤

1. integration 发起超过 per-response 上限的读取／查询。
2. 观察服务端中止、内存／event-loop（sentinel）；同时 Agent-E 小查询。

### 期望

- 机读体量错误；无完整大包常驻；E 成交。客户端截断冒充 → **FAIL**。

---

## UAT-IMC-06 — 上游出口全普查封闭

### 步骤

1. 取得 Task 0 封闭清单与 grep 模式集；对本树重跑同一模式集，**diff 必须为空**。
2. 清单须含 `readUpstreamBody` 与 `pipeResponse`／passthrough／skills 出口及 disposition。
3. 抽测 initialize＋至少一条原 pipe／passthrough 路径的触顶；再抽 ≥1 个非 query 缓冲工具。若环境不可构造该触顶，跑次须注明并以 Plan Task 3 单测证据挂链，**不得无证据跳过**。

### 期望

- diff 非空或存在无界 pipe 合规项 → **FAIL**；触顶无证据 → **FAIL**／`BLOCKED`。

---

## UAT-IMC-07 — 预算：容量拒绝 vs 豁免

### 步骤

1. 记录 Token 预算 counters。
2. 触发纯容量拒绝（未上游）→ calls／busy **不**因该拒绝增加。
3. Agent-I 单会话连续执行**远超单问询上限**（≥ 60 次）的 `lucy_query`：全程**不**出现 `question_budget_exhausted`、无续问要求；同时影子计数随调用累计并可在 health 摘要读出。
4. （可选开关臂）将豁免 env 关回重启后重复步骤 3 前若干次调用 → 恢复预算拦截；恢复默认后 `interactive`（Agent-E）行为始终不变。
5. 触发 SC-06 中止（上游已开始）→ counters 按既有 upstream 失败规则结算（不重复扣减、无负计数）；不与 `question_budget_exhausted` 混淆。

### 期望

- 步骤 2／3／5 分别取证，缺一步 → **FAIL**；豁免生效期间出现 `question_budget_exhausted` → **FAIL**；Agent-E 行为发生变化 → **FAIL**。

---

## UAT-IMC-08 — T2 混压

### 步骤

1. 按冻结并发跑 integration 负载＋interactive 探针。
2. 计算成功率与 p95，对照 OQ-A3。
3. 全程 sentinel。

### 期望

- 通过预注册线；持续越线 → FAIL（SC-12）。

---

## UAT-IMC-09 — WebUI 枚举

### 步骤

1. 本轮已裁定不做 WebUI 枚举 → 记 **N/A**，挂 IMC-01 OpenAPI 证据与 Spec 交互合同裁定。

### 期望

- 不得误开浏览器臂冒充本轮范围。

---

## UAT-IMC-10 — T4 回落

### 步骤

1. 停 integration 压测。
2. 等待 ≥ `CANCEL_HOLD_MS`＋5s。
3. 查 capacity 回落；E／I 小查询恢复。

### 期望

- 「立刻」重试在 hold 窗内失败不记产品 FAIL；宽限后失败 → **FAIL**。

---

## UAT-IMC-11 — 观测与指引

### 步骤

1. 读 `/api/health`（或约定摘要）含 workload／integration 拒绝聚合，以及 **interactive 高并发／大响应触顶** 代理计数（可在压测后非零或有字段）。
2. 摘要含**脱敏 `agentId` 有界 Top-N**（无 Token／查询正文）、**每 agent 用量聚合**（调用次数／累计耗时／峰值并发／SC-06 触顶次数）、**预算影子计数**（SC-10 增强）。
3. 核对开发者指引的版本、容量水位、非官方 SDK 标注、打标与读回命令、`measures`／行数／分片边界和机读错误处理。客户端源码和查询结果按 `UAT-IMC-11-CLIENT` 实跑。
4. 确认 sentinel 阈值与 fixtures 冻结表一致（默认 p99=250ms／连续 3／max=1000ms）。

### 期望

- SC-10／11／12；指引暗示官方包 → **FAIL**；摘要含 Token／查询正文 → **FAIL**；SC-11 最低契约缺项 → **FAIL**。

---

## UAT-IMC-11-CLIENT — Python／Java 真实查数

使用 Docker demo 的真实 Lucy、KTX 和 MySQL 合成数据。使用独立的 `workloadClass=integration` Agent 和已授权 Token。两种语言都从[系统手册接入章节](../../../../SYSTEM_HANDBOOK.md#mcp-python-java-integration)获取说明，复制[Python 参考客户端](../../../../user-guide/lucy_mcp_client.py)或 [Java 参考客户端](../../../../user-guide/LucyMcpClient.java)，使用同一个[请求参数文件](../../../../user-guide/integration-mcp-cases.json)，通过 `/mcp` 直接调用。验证 `data_catalog_list` 能发现 `demo-mysql`，再核对下表。

| 子用例 | 调用场景 | SQL 对照及通过条件 |
|---|---|---|
| A | 单表汇总，按区域查询销售总额和订单数 | 有效 `superstore_orders` 按 `region` 分组，逐行核对 `SUM(sales)`、`COUNT(DISTINCT order_id)`。demo 为 4 行。 |
| B | 单表明细，查 East 的前 3 条有效订单 | 省略业务 `measures`。对照有效 East 订单按 `row_id` 升序前 3 行，核对行键、订单号、客户名和金额。 |
| C | 多表汇总，按区域和负责人查询销售和订单数 | MySQL 按 `region` 关联有效订单和区域负责人，再按区域及负责人分组。核对负责人、金额、去重订单数，并与 A 对比重复放大。 |
| D | 多表逐行，给 East 前 3 条订单补齐区域负责人 | 沿同一已声明关联，用主源 `row_id` 保持逐行粒度，显式传 `total_sales`。与 SQL 及 B 核对行键、订单号、每行金额，并核对关联字段存在。 |

所有场景按完整 `headers` 顺序校验，每行宽度与列数一致。文字、整数和金额的 JSON 类型均须正确，金额以十进制字符串返回并按十进制精确核对。逐行核对 SQL 值和排序，`totalRows` 必须为整数且等于本次实际返回行数。再用有效 Token 请求缺查询形状的 `lucy_query`，两端都须对 HTTP 200 中 `result.isError=true` 抛错。用无效 Token 验证 HTTP 401。记录语言版本、实例提交、独立 SQL 和对照结果。

### 行数与并发压力

| 子用例 | 调用场景 | 通过条件 |
|---|---|---|
| E | 单表和跨表分别请求 `limit=1000`、`limit=1500` | 查询范围内有 10,500 条候选数据。两种请求各返回前 1,000 行，与同样排序的独立 SQL 一致。 |
| F | 单表和跨表按行键分 11 段，按顺序合并 | 10 段各 1,000 行、尾段 500 行。每段及合并后的 10,500 行都与各自独立 SQL 精确一致。验证边界、完整列和类型、金额、顺序与 `totalRows`，包含跨表负责人字段。 |
| G | Python 和 Java 各 3 路，在同一时窗持续 ≥60 秒 | 每路至少完成 1 个 11 分片批次，每种语言两种查询形态都成交。全部批次须通过 F 的断言，无错误、无超时。记录分语言批次、查询数、返回行数和批次端到端 p95。 |

使用[隔离夹具与复跑命令](fixtures.md#pythonjava-行数压力通过线)。任一语言缺少场景、列或数据不一致、压力通过线未达到、或将工具错误作为成功，均为 **FAIL**。

### H 自助帮助与下载复跑

1. 使用真实前台浏览器打开系统帮助 §4.6。点击完整指引和运维开通／排错入口，确认正文、样式和运维锚点可达。页面就绪耗时和手册 API 耗时分列记录。
2. 下载两份客户端和两份 JSON 参数，核对文件名及内容。请求未发布的帮助资源返回 404。
3. 在隔离 demo 按文档实际执行 Agent 打标、读回与签发。用下载文件分别执行四个场景和分片样例。两种语言的单表与跨表各返回 1,000 个有序行键，金额 1459476.0953，与独立 MySQL 查询逐行一致。把预期行数改为 999 时，两种语言都须报错。

---

## UAT-IMC-13 — integration 握手轻量路径

### 步骤

1. Agent-I 发起 `initialize`：响应走静态极简指引路径（服务端日志／观测证实未进入 `decideInitializeInstructions` 动态构建、未占 instructionsWork 槽位、无目录／Skill 扫描）。
2. 对照 Agent-E `initialize`：行为与既有路径一致（回归确认）。
3. 双方各自 `tools/list`，比对可见工具集。

### 期望

- Agent-I 不占用动态构建槽位（批量建连时 instructionsWork 并发不为 integration 打满）；
- **两条路径 `tools/list` 可见集同构**——可见集不一致 → **FAIL**（SC-13 不变量）；
- Agent-E 握手行为变化 → **FAIL**。

---

# 高压收口门禁（UAT-IMC-HP-*）

闭合 [2026-11-28 跑次](runs/2026-11-28-integration-mcp-capacity.md) Findings **F1–F5**。入口：`node scripts/uat/integration-mcp-capacity-run.mjs --profile high-pressure …`（见 fixtures）。

## UAT-IMC-HP-R0 — 高压收口前置

### 步骤

1. 确认环境档与镜像／gitSha；health 读出 `borrowMax`／limits／SC-06 caps／`CANCEL_HOLD_MS` 与 Task 0 冻结表一致。
2. **慢源命中**：复用 REQ-0122／QDS 同形夹具（`slow-mysql`＋`slow_gauge.v_sleep_*`，首字节 ≥45s，或等价真实 `SLEEP`）；≥2 个 integration Agent 可同时保活在途查询；PROCESSLIST／审计证明在途。
3. **大包命中**：可构造超过 per-response 上限的上游体（受控超限夹具或临时调低 caps 的隔离臂）；证明服务端可读到触顶，非客户端截断。
4. **T1 基线**：仅 Agent-E 小查询采样窗（与 T2 同硬件档）；回填 T1_success／T1_p95 至当次跑次（公式仍按 Task 0 冻结，禁止改阈值）。
5. **sentinel**：进程可启动；采样窗／阈值与 fixtures 一致（p99=250ms／连续 3／max=1000ms）。

### 期望

- 任一项未命中 → 本臂与全部 `UAT-IMC-HP-01`–`05` 记 **`BLOCKED`**，不得进入高压判定。
- 短查询／单测代数／health 形状冒充慢源保活或大包触顶 → **FAIL**。

---

## UAT-IMC-HP-01 — borrowMax 全量保活＋轻／重混合（闭合 F1）

### 步骤

1. 记录开压前 `integrationActive`／`rejectedByScope.workload`／上游在途。
2. ≥2 个 integration Agent（I1／I2）用慢源重查询**合计占满 `borrowMax`**（默认 12；不得缩成 4 路冒充全量）。
3. 第 `borrowMax+1` 路 integration 重查询：期望立即拒绝，`capacityScope=workload`（或等价机读）；上游在途不增。
4. **轻／重混合**：饱和或逼近饱和时混合 `lucy_read_source`（轻）与重查询；轻工具计入 `integrationActive`；触顶后再发轻或重均拒且无新上游。
5. **interactive 正臂**（可与 HP-01 同窗取证 IMC-04）：Agent-E 元数据／小查询成交；独立 SQL 核对。

### 期望

- 实机 `integrationActive` 触达 `borrowMax`；拒绝 scope＝workload；无新上游。
- 轻工具不得绕过 borrowMax。
- Agent-E 成交；仅单 Agent 墙拦住、多 Agent 穿透 → **FAIL**。

### 反例

- `holdN < borrowMax` 的有界冒烟臂不得记本用例 PASS。
- 单元 `mcp-execution-capacity.test.ts` 单独绿不得替代本臂。

---

## UAT-IMC-HP-02 — SC-06 实机大包触顶（闭合 F2）

### 步骤

1. integration 发起超过 per-response（默认 64MiB）的读取／查询，或隔离臂临时下调 caps 后用可控体量触发同一代码路径。
2. 记录机读错误（如 `response_too_large`／等价）、中止时点、RSS／event-loop（sentinel）。
3. 同窗 Agent-E 小查询成交。
4. 确认无完整大包常驻；health／用量聚合可见 SC-06 触顶计数（按轻重分桶若已暴露）。

### 期望

- 服务端流式中止有证据；E 成交。
- 客户端截断、仅 health caps 形状、仅单测 pipe 触顶 → **不得**单独主张本臂 PASS（单测可挂链佐证，不可替代实机）。

---

## UAT-IMC-HP-03 — T2 混压主档／加压＋OQ-A3（闭合 F3）

### 步骤

1. **主档**：integration 并发 **10**，持续 **≥60s**；全程 Agent-E 探针；sentinel 开。
2. 计算 interactive 成功率与 p95；对照 OQ-A3：成功率 ≥ max(95%, T1_success−2pp)；p95 ≤ 1.5×T1_p95。
3. **加压档**：integration 并发 **20**，同样 ≥60s＋探针；记录是否仍过线或按 Spec 归因（CPU 挤压 vs 内存触顶）；加压失败不得事后改冻结阈值。
4. HEALTHCHECK 假红只记备注（OQ-HEALTHCHECK），不单独构成本臂 FAIL。

### 期望

- 主档通过冻结线 → 本臂可 PASS；加压档结果须写入跑次（过线或诚实 FAIL／归因）。
- 无 T1 回填、窗 <60s、或只用短突发冒充混压 → **FAIL**／`BLOCKED`。

---

## UAT-IMC-HP-04 — T4 hold＋5s 回落（闭合 F4）

### 步骤

1. 在 HP-01 或 HP-03 停压点切断 integration 负载（勿在 hold 窗内主张恢复成功）。
2. 等待 **≥ `CANCEL_HOLD_MS`＋5s**（冻结默认 5000＋5s）。
3. 读 capacity：`integrationActive`／借槽占用回落；Agent-E／I 小查询恢复成交。

### 期望

- 宽限后仍不回落或小查询失败 → **FAIL**。
- hold 窗内「立刻重试成功」不得作为通过证据。

---

## UAT-IMC-HP-05 — sentinel 全程＋持续越线（闭合 F5）

### 步骤

1. 自 HP-R0 至 HP-04 结束，**全程**挂 `stability-sentinel`（不得仅尾窗补挂）。
2. 核对 payloads：p99ThresholdMs=250、p99Consecutive=3、maxEventLoopMs=1000。
3. **持续越线**＝连续 **3** 个哨兵采样窗越线 → 本门禁 **FAIL**（SC-12）。
4. 可选：将原 IMC-12 延长 soak（≥合同稳健窗）并入本臂取证；未跑延长 soak 不阻本臂，但须在跑次注明。
5. 顺带核对 IMC-11 health 在高压后仍含 workload 拒绝聚合、agentId Top-N、用量聚合、影子计数（无 Token／查询正文）。

### 期望

- sentinel 摘要入跑次；持续越线 → **FAIL**。
- 无 sentinel 或仅事后抽样 → **FAIL**／`BLOCKED`。
