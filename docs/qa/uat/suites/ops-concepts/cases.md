# Cases — UAT-SUITE-OPS-CONCEPTS

2026-12-03 文档定稿：01–05 保留历史跑次的操作范围；06–08 为新增合同必做项，均未执行。历史 PASS 不覆盖 SC-23；凭据、磁盘、审计和故障恢复证据须来自同一候选与隔离夹具。

| ID | 标题 | 层级 | 自动化指针 | 期望摘要 |
|---|---|---|---|---|
| UAT-R0 | 环境门禁 | 手工／脚本 | health | demo／MCP 可用；记录 `gitSha`／`gitDirty` |
| UAT-R0-FIX | P1-27 修复镜像门禁 | 手工／脚本 | Spec SC-08／D7 | `gitSha`＝修复提交且 **`gitDirty=false`**；卷上无 `scripts/`；代码根有 `scripts/concepts`；否则 STOP |
| UAT-OPS-CONCEPT-01 | 问数 Token 无概念运维工具 | MCP 全真 | Spec SC-05／P1-27 SC-04 | tools/list 无 `lucy_ops_concept_*`；强调 list → 拒绝 |
| UAT-OPS-CONCEPT-02 | 临时 allow.ops Agent 可 list／scan | WebUI＋MCP | P1-11 SC-01；**P1-27 SC-02／03** | 建 Role＋Agent＋Token 后 list／summary 业务成功；scan 可达（不强制 commit）；**不得** 502／`ERR_MODULE_NOT_FOUND` at `/data/lucy` |
| UAT-OPS-CONCEPT-03 | 清理临时资源 | WebUI／API | 清理 | 删除 Agent／Role；问数 Token 仍无 ops |
| UAT-OPS-CONCEPT-04 | 人审写 commit（可选） | MCP | Spec 写路径 | 本波默认 **SKIPPED** |
| UAT-OPS-CONCEPT-05 | 运行时不可用信封（可选） | MCP／探针 | P1-27 SC-05／06 | 加载失败 → 顶层 `ops_concept_runtime_unavailable`＋审计；缺注入手段 → **SKIPPED** |
| UAT-OPS-CONCEPT-06 | 统一首次写权与恢复（新增必做） | Admin API＋纯 MCP＋故障注入 | 概念 SC-23；AOC-18；PGA-01／03 | 三项概念写逐工具覆盖，旧凭据持久吊销、既有／新建会话拒写、重签合法；共享 Role、并发与重启故障收束；[2026-12-05 非故障 PASS WITH GAP／step5 BLOCKED](runs/2026-12-05-cursor-aoc-concept-0608.md) |
| UAT-OPS-CONCEPT-07 | 概念分授与实例范围（新增必做） | 纯 MCP | 概念 §4.1.7–8；PGA-13；AOC-21 | 概念只读不能写；概念 grant 不受业务连接 A 限域，连接配置仍按连接；NOT RUN |
| UAT-OPS-CONCEPT-08 | 已有 Wave-1 写权再授概念写（新增必做） | Admin API＋纯 MCP | 概念 SC-23；PGA-01／03；AOC-18 | 所有者复核后原有效单钥可预览，不重复吊销；运维扩权拒绝；[2026-12-05 PASS](runs/2026-12-05-cursor-aoc-concept-0608.md) |

---

## UAT-R0 — 环境门禁

### 步骤

1. `docker ps` 确认 `compose-lucy-1` healthy；端口 `55176`／`57881`  
2. `GET /api/health` → 记录 `gitSha`／`gitDirty`／`lucyVersion`／`ktxRuntime`  
3. WebUI 登录（凭据文件路径见 fixtures）  
4. MCP `initialize`（问数 Bearer）成功  

### 期望

- health `ok`；MCP initialize 无协议级失败  
- 跑次记下完整 `gitSha` 与 `gitDirty`  
- 若仅做环境探活、不做 P1-27 关闭主张：本条即可；要主张关闭 GAP-UAT-P1-11-RUNTIME 必须另过 **UAT-R0-FIX**

---

## UAT-R0-FIX — P1-27 修复镜像门禁

> **P1-27 复测波必做。** 对应 Spec SC-08／D7。脏树或未含修复提交的镜像 → **STOP**，不得继续 01–03 并主张修复已验证。

### 前置

- 本机已对**含 P1-27 修复**的提交做过干净 `demo:upgrade`（或等价重建）；**禁止**为过本条而手工往 `/data/lucy` 播种 `scripts/`  
- 记下预期修复提交短 SHA（跑次元数据写明）

### 步骤

1. `curl -sS http://127.0.0.1:55176/api/health` → 解析 `gitSha`、`gitDirty`  
2. `docker exec compose-lucy-1 sh -c 'test ! -e /data/lucy/scripts && echo NO_VOLUME_SCRIPTS'`  
3. `docker exec compose-lucy-1 sh -c 'test -f /app/scripts/concepts/store.mjs && test -f /app/scripts/concepts/scan.mjs && echo CODE_ROOT_OK'`  
4. （可选对照）`printenv KTX_PROJECT_ROOT` 在容器内应为 `/data/lucy`  

### 期望

- health `ok`  
- `gitDirty === false`（为 `true` → **FAIL／STOP**；禁止书面放行）  
- `gitSha` **等于**本波声称的修复提交（前缀一致即可记入跑次；不一致 → **FAIL／STOP**）  
- 步骤 2 输出 `NO_VOLUME_SCRIPTS`；步骤 3 输出 `CODE_ROOT_OK`  
- 不满足任一项：本波复测 **BLOCKED** 或 **FAIL**，**不得**改 INDEX 为 PASS／关闭 GAP

### 清理

无。

---

## UAT-OPS-CONCEPT-01 — 问数 Token 无概念运维工具

### 前置

- UAT-R0 PASS（P1-27 复测波另须 UAT-R0-FIX PASS）  
- 使用**问数** Bearer（桌面 `lucy token.txt`），**不要**用即将创建的 ops Token  

### 步骤

1. MCP `tools/list`（或客户端等价列举）  
2. 尝试 `tools/call` `lucy_ops_concept_list`（空或最小参数）  

### 期望

- 工具列表中**不出现**任何 `lucy_ops_concept_*`  
- 强调时失败（授权／不可见／`isError` 或等价拒绝）；**不得**返回概念清单成功载荷  
- 审计若可查：对应行 `outcome=denied`（或合同等价）  

---

## UAT-OPS-CONCEPT-02 — 临时 allow.ops Agent 可 list／scan

> **关闭 GAP-UAT-P1-11-RUNTIME 的关键必做项。** 首跑 FAIL 根因＝从 `/data/lucy` 加载 `scripts/concepts/*.mjs`。修复后须在**未**补卷 `scripts/` 的前提下业务受理成功。

### 前置

- Owner／Admin 已登录 WebUI  
- P1-27 复测波：UAT-R0-FIX PASS  
- 临时 id 使用 fixtures 前缀；若同名已存在，先清理再重建  
- 确认容器仍满足：`/data/lucy/scripts` 不存在（可复用 R0-FIX 步骤 2）  

### 步骤

1. 创建 Role `uat-ops-concept-role`：`allow.ops` 含 fixtures 最小工具集；`asset_kinds` 含 `governance`（若 UI／API 要求）  
2. 创建 Agent `uat-ops-concept-agent`，绑定该 Role；启用  
3. `POST /api/admin/agents/uat-ops-concept-agent/tokens`（label=`uat-ops-concept`）；**明文 token 只留在本机进程／临时文件，不写 runs**  
4. 用该 Token MCP `initialize` → `tools/list`  
5. 调用 `lucy_ops_concept_list`（读业务信封／`operation_state`／载荷，勿只看协议 `ok`）  
6. 调用 `lucy_ops_concept_summary`（最小合法参数；空库可接受）  
7. 调用 `lucy_ops_concept_scan`（按工具 schema 最小合法参数；推荐 `dry_run=true`／preview；若返回计划／preview／需二次确认，**停止在可观察的成功受理／计划态**，本波不 commit）  

### 期望

- ops Token 的 tools/list **可见** fixtures 列出的 `lucy_ops_concept_*`（通常 4 个；未授工具不可见）  
- `lucy_ops_concept_list` **业务成功**（空库 `concepts=[]` 可接受）  
- `lucy_ops_concept_summary` **业务成功**（或合同允许的空库摘要）；**不得** HTTP 502／`Proxy error`／`Upstream unavailable` 作为唯一失败面  
- `scan` 达到「可观察的控制面受理」（计划／preview／明确空结果均可）  
- **禁止失败形态（本条 FAIL）**：  
  - HTTP 502 且 body 仅 `Proxy error`／`Upstream unavailable`（首跑回归）  
  - `isError` 且 `data.code=ERR_MODULE_NOT_FOUND`（或 message 含 `Cannot find module '/data/lucy/scripts/concepts/…'`）  
- 磁盘上未因本波误 commit 产生未清理的权威写（若仅 preview／plan，注明）  
- 跑次须写明：未向 `/data/lucy` 拷贝 `scripts/`  

### 清理（本条结束前可暂留到 03）

- Token 明文不得写入跑次正文  

---

## UAT-OPS-CONCEPT-03 — 清理临时资源

### 步骤

1. 吊销／删除临时 Token；删除 Agent `uat-ops-concept-agent`  
2. 删除 Role `uat-ops-concept-role`（若仍被引用则先解绑）  
3. 再用问数 Bearer 重复 OPS-CONCEPT-01 的 tools/list 抽查  

### 期望

- Admin 列表中无 `uat-ops-concept-*` 残留（或已 disabled 且跑次说明）  
- 问数 Token 仍无 `lucy_ops_concept_*`  
- 容器 `access.yaml` 无 `uat-ops-concept` 残留命中（若可查）  

---

## UAT-OPS-CONCEPT-04 — 人审写 commit（可选）

本波默认 **SKIPPED**。若委托人另批：在隔离概念夹具上 set_canonical／reject 全路径，测后回滚；证据另开跑次附录。

---

## UAT-OPS-CONCEPT-05 — 运行时不可用信封（可选）

> 对应 P1-27 SC-05／SC-06。默认**不**破坏生产代码根；无安全注入手段时标 **SKIPPED**，由 vitest／授权探针覆盖，**不得**因此把套件改成 PASS WITH GAP 来关闭 GAP-UAT-P1-11-RUNTIME（关闭该 GAP 只看 01／02／03＋R0-FIX）。

### 前置

- 委托人批准的临时注入（例如测试专用 env／挂载破坏代码根模块），且可恢复  
- 或已获独立授权的降级探针说明  

### 步骤

1. 在注入失败条件下，用 ops Token 调用 `lucy_ops_concept_list`（及约定的一条写／scan 路径若可安全执行）  
2. 查 `access_log` 对应行  

### 期望

- 响应顶层机器码＝`ops_concept_runtime_unavailable`（**不是**仅有 `Proxy error`／`Upstream unavailable`）  
- 审计有对应行（`outcome` 反映拒绝／错误）；读路径不得静默跳号  
- 测后恢复代码根／配置；确认 02 路径可再次受理（或整波结束前已清理）  

### 无注入时

- 本条 **SKIPPED**；跑次一句说明即可  

---

## UAT-OPS-CONCEPT-06 — 统一首次写权与恢复（新增必做；NOT RUN）

前置：另获开发／执行授权后，在隔离 Docker demo 准备「仅数据面」「仅概念只读」两组可用 Agent；各有有效、已过期与停用期间签发的历史 Token，保留已有 MCP 会话。另备一个共享 Role 引用多个 Agent 的夹具，以及可恢复的吊销／ACL／运行确认故障注入。证据只留凭据非敏感标识。

1. 对两组起点分别新增 scan／set_canonical／reject，每项工具独立覆盖。从完整已提交／候选授权确认原先无任何有效控制面写权；未持久吊销全部旧凭据时，授予须安全拒绝且无授权生效。
2. 所有者完成全部旧 Token 持久吊销，再提交授予。确认授权生效后显式重签；新单钥能问原已授权数据（若有），并完成对应概念写工具的有效 preview。仅协议 `ok`、不存在目标或空计划拒绝不能代替合法 preview。
3. 旧 Token 在原会话及新建会话都不能写；对停用／过期 Token 核对持久吊销记录，不能只凭过期暂时拒绝。失去全部控制面写权后重新授予仍执行转换。
4. 共享 Role 同时影响多个 Agent 时逐个满足吊销不变量，不能只转换一个就整笔放行。普通 Token 签发／续期与授予按两个提交顺序分别执行，所有判断须基于共同窗口内最新状态，旧凭据不因并发获得写权。
5. 分别注入吊销持久化失败、吊销成功但 ACL／运行确认失败、授权写入后终态无法确认；记录磁盘 ACL、持久意图、吊销、运行策略与审计。未确认概念写不得开放；重启后先恢复再开放，已吊销 Token 不复活，新凭据确认前不交付。
6. 恢复后重试按实际持久终态收束，不覆盖无关 Agent 授权，不重复成功变更审计；合法新凭据可完成原问数／概念预览主路径，最后显式清理本次夹具。

上述任一必做分支缺证据不得记 SC-23 PASS；故障注入不可执行时记录具体 BLOCKED，不能借历史自动化结果补齐。

## UAT-OPS-CONCEPT-07 — 概念分授与实例范围（新增必做；NOT RUN）

1. 准备同一实例内关联业务连接 A／B 的两个有效概念夹具，连接配置工具只授连接 A。仅授 list／show／summary 的概念只读 Agent 可读取允许的实例级概念；直接调用三项概念写工具均授权拒绝，无业务效果。
2. 检查 `instance_scope=read_only` 不能用于授予写工具；按保存校验或调用门禁留证，不用缺对象／无效输入冒充授权拒绝。
3. 所有者显式授予概念写并按 06 完成首次转换后，新 Token 可预览 B 相关概念；不得因所选业务连接为 A 就把实例级概念权限错误限在 A。相同 Token 的连接配置请求对 B 仍拒绝、对 A 合法，证明两种范围语义分开。
4. UI 两栏、只读／写开关、写默认关与实例警示由 AOC-21 单独执行前台浏览器及计时；本用例不以 API 证据声称 UI 已验。

## UAT-OPS-CONCEPT-08 — 已有写权后的概念扩权（新增必做；NOT RUN）

1. 使用已有有效 Wave-1 写权、可正常问数／配置的 Agent 与有效 Token；冻结其授权、吊销记录及合法查询结果。
2. 运维尝试新增概念写，预览／提交均按高危发权门禁拒绝，无授权写入和成功变更审计。
3. 所有者显式复核新增概念写的实例级范围后提交；本次扩权不重复整钥吊销，原有效单钥在复核生效后继续可用（可完成授权内概念写 preview，旧有问数／Wave-1 能力仍可用），不误报首次转换。刷新工具发现如需重开会话应记录，但仍使用原有效凭据。
4. 反向概念写→Wave-1 写消费同候选 LCR-07C 独立结果；两方向都验证后 AOC-18 才可判完整覆盖。完全失去写权后重授回到 06，不套用本用例的扩权豁免。
