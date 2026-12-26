# UAT-SUITE-OPS-CA-WIKI — 配置助手 C1a Wiki 正文与对象 ACL

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-OPS-CA-WIKI` |
| 总账 | REQ-0175 |
| 关联 | [Spec](../../../../specs/lucy-20261203-ops-config-assistant-wiki-content-spec.md) v0.5 · [Plan](../../../../plans/lucy-20261203-ops-config-assistant-wiki-content-plan.md) v0.5 |
| 范围裁定 | **委托人已拍板：同波纳入 `gov_wiki_access_apply`**（SC-05、SC-06、SC-14 的 ACL 分授部分全部为必做，不再是可选集外）。规范工具名：`gov_wiki_content_apply` / `gov_wiki_access_apply`。 |
| 环境 | 隔离 Docker `lean`（复用既有 named volume）；真实 Public MCP（`:7879`，Bearer token）；独立正文／ACL／消费者／问数对照身份；**WebUI 回归臂**须真实前台浏览器（`headless:false`，页面可见且聚焦）＋即时计时，页面与 API 耗时分列；缺证不得 PASS |
| MIP | 豁免（suite-faces）：本套件验收配置助手控制面写／门禁与既有 WebUI 回归；**范围不含**问数暖态热路径。MCP 功能收口不依赖 [UAT-MIP](../mcp-inquiry-performance/suite.md)；若未来主张问数暖态性能，须另挂该套对照与可比基线（见其 [baselines](../mcp-inquiry-performance/baselines/README.md)），缺证不得主张该性能收口。本项不主张问询性能通过 |
| 驱动脚本 | `scripts/uat/req0175-wiki-mcp-uat.mjs`（纯 MCP 正反控 + Playwright 前台浏览器回归 + 即时计时） |
| 结果 | **PASS WITH FINDINGS**（集成镜像 17/17，历史 CAW-09 失败保留。初始授权由管理 API 准备，运行确认故障由集成测试注入，[2026-12-27 记录](runs/2026-12-27-integration/report.md)） |

## 夹具与执行前置

| 代号 | 定义 | 缺失时 |
|---|---|---|
| D | 隔离 Docker `lean` 候选镜像（记录镜像 ID、gitSha、dirty 标记、WebUI／MCP 地址）；`/api/health` 真实 ready | 整套 BLOCKED |
| O | Owner 会话（bootstrap 或环境凭据）：经既有 Role／Agent API 建**正式**角色、绑 Agent、签 Token；Operator 会话仅用于 SC-07 负控 | Owner 缺失 → 整套 BLOCKED；Operator 缺失仅 SC-07 记 BLOCKED |
| M | 真实纯 MCP 宿主或脚本客户端（Bearer token 经 `:7879`），可 `tools/list` / `tools/call` 并区分 transport 错误与业务拒绝 | 无法构造纯 MCP 证据时整套 BLOCKED |
| W | Wiki 可恢复夹具：`finance/` 与相邻同名前缀 `finance-old/` 目录、独立正文／ACL／拒绝消费者身份、独立问数对照 Agent／Token | 对应 SC BLOCKED |
| B | 真实前台 Chromium（`channel: chrome`, `headless:false`）与已验证管理员会话（仅用于既有 WebUI 回归臂） | SC-11／SC-16 浏览器臂 BLOCKED |

**身份不变量**：正文写 grant 与 ACL grant 分列（不得由同一工具名互相替代）；ACL grant 必须携带 `allowed_target_roles`；所有 Wiki grant 必须显式给出 `wiki_keys` 或 `wiki_path_prefixes`；系统运维／只读探针身份默认无 Wiki 写权；额外获授的 Explorer 身份不得因称呼被拒；Ops／Admin 自报不参与授权。

**证据纪律**：证据只保存非敏感字段（工具名、稳定拒绝码、目标 key、版本哈希、耗时、截图）；**绝不明文落盘 Token／Cookie／密码**。所有拒绝须有快照或文件摘要证明「零写入」。

## 必做用例

| 用例 | Spec | 判据摘要 |
|---|---|---|
| CAW-R0 | 前置 | 记录镜像 ID、gitSha、dirty、WebUI／MCP 地址与 health；冻结 Wiki 与问数基线；清理残留 `req0175-` 专属夹具；确认无明文凭据落盘 |
| CAW-01 | SC-01 | 持有效 `allow.ops` 且覆盖工具＋`wiki`＋目标范围的正文 writer 在 `tools/list` 看到 `gov_wiki_content_apply`、看不到 `gov_wiki_access_apply`；ACL writer 反之；无 grant 身份两者均不可见且直调均被拒（稳定 `ops_not_granted:*`），上游零转发 |
| CAW-02 | SC-02 | 纯 MCP preview→commit 至少完成一次 upload 创建与一次更新；磁盘内容、运行态读回、版本 hash 一致；审计行 `actor_type=mcp_control_plane`、`asset_kind=wiki`、目标 key 可核对；回包不泄漏内部路径／摘要 |
| CAW-03 | SC-03 | 单篇 create/update、upload、指定版本 restore 成交；缺 `expected` 拒绝（428 族）；新建缺 `expected: null`/`must_not_exist` 拒绝；对已存在目标 create 拒绝；过时 expected 返回 409 族且零写入；restore 保留当前 ACL（不复活历史更宽 ACL），非 YAML frontmatter 与历史 key／snapshot 篡改不越界 |
| CAW-04 | SC-04／13 | 越权 path／未授权范围（含 `finance-old/` 相邻前缀、`ops/guide.md` 精确范围外）目标级拒绝、无业务写入；**反枚举**：越界 `wiki_keys` 对存在与不存在目标回执不可区分，不泄露存在性／版本／实例完整 Wiki 列表；拒绝后在合法目标重新预演成交 |
| CAW-05 | SC-05 | 同波 `gov_wiki_access_apply` 经纯 MCP 完成批量 ACL preview→commit；对象正文逐字不变；ACL 写出目录／运行态读回一致；审计可区分 MCP；分配置 `expected_version` 缺失拒绝、基线过时整批拒绝零写入 |
| CAW-06 | SC-06／14 | 仅正文 grant 不可改 ACL（调用 ACL 工具被拒；update 携带 `allowed_roles` 被 `ops_wiki_acl_change_forbidden` 拒绝；upload replace 声明不同 ACL 后最终 ACL 不变）；仅 ACL grant 不可改正文；跨 grant／跨角色拼接（工具＋wiki 域＋目标范围＋目标角色分属不同 grant）拒绝；多角色仅在单条完整 grant 覆盖目标时合并放行 |
| CAW-07 | SC-07 | **Operator 会话**不得修改带 `allow.ops` 的角色、不得为绑定控制面写权的 Agent 签发 Token（Admin/Owner 高风险门禁 `OWNER_REQUIRED` 类拒绝）；Owner 代办成交；无 grant 身份无任何旁路 |
| CAW-08 | SC-08 | 独立配置助手 Token 经纯 MCP（无任何 WebUI 会话／Cookie）：writer preview→commit 创建/更新正文；独立消费者 Token 经 MCP `wiki_get`／`wiki_search` 复读新正文与校验标记；同键同参重放返回原回执且不新增版本／不重复写；同键异参拒绝（`ops_idempotency_conflict`） |
| CAW-09 | SC-09 | 独立问数对照 Agent 在 Wiki 变更前后合法查询（catalog／授权数据面调用）均可用，`tools/list` 数据面工具集合不变；Wiki 写与 ACL 变更不引入该 Agent 的任何持久权限 |
| CAW-10 | SC-10 | 按 REQ-0161 §5.2.1 完整有效控制面写集合核验：① 首次获 Wiki 写权（含失权重授）未先持久吊销旧 Token → 拒绝；吊销后重提成交；② 已有有效写权（如 Wave-1／概念写）新增 Wiki 写 → 属扩权，Owner 复核且**原单钥保持可用、不重复整钥吊销**；③ 合法兼岗不扩大目标范围；原单钥合同不变 |
| CAW-11 | SC-11 | 既有 WebUI Wiki 主路径回归（真实前台浏览器＋即时计时）：Wiki 页面打开、上传（preview→commit）、编辑保存、版本恢复、对象 ACL 保存均可用；页面耗时与 API 耗时**分列**记录；不新增／变更导航 IA 与控件文案 |
| CAW-12 | SC-12 | 术语与翻译防御：用户可见与文档不把本条宣传为「完整配置助手」；工具 ID／Agent id 不误译；`lint-terminology`／`lint-ia-boundary` 通过 |
| CAW-13 | SC-13 | 精确 key、目录后代合法上传／更新／恢复成交；相邻同名前缀 `finance/` vs `finance-old/`、编码穿越 `%2e%2e`、`\\`、`//`、根 `/`、`./`、`*`／正则通配、NUL、纯空白前缀、zip-slip 与符号链接上传包项全部拒绝；空范围／畸形 grant 在角色保存与运行时均 fail-closed；单条越界或冲突使整批 all-or-nothing 拒绝、零部分写入；拒绝后在合法目标重新预演成交 |
| CAW-14 | SC-14 | 正文与 ACL 分授正反对照（同 CAW-06）；`allowed_target_roles` 上限：越上限角色、`private` 受限文档扩权为 `public`／未授权角色拒绝；显式授权 `*` 且 `confirmed_all` 才可扩为全体角色；不加确认的 `*` 提交拒绝且零写入 |
| CAW-15 | SC-15 | 提交临界区：预演后撤权（锁内重读权威）提交拒绝零写入；预演后 expected／ACL 基线外部改变 → 确定性 409 族且零写入，可重新预演；真实写故障／运行确认（回读摘要）失败留下诚实终态（不返回完整成功）；回包丢失／进程重启后同键同参重放核对原回执、不重复写／造版本；异参拒绝；恢复后纯 MCP 成交 |
| CAW-16 | SC-16 | 独立消费者按原对象 ACL 搜索并读取修后正文，以业务规则题核对采用；未授权正文仍拒绝；无关事实题与既有 WebUI Wiki 主路径可用；记录维护步骤与人工确认点，不以文件保存代替使用证明；浏览器臂即时计时与 API 分列 |
| CAW-17 | SC-17 | 按完整有效写权集合验首次／扩权／失权重授与合法兼岗（同 CAW-10）；系统运维包（含探针／inventory）不自动获得 Wiki 写或 ACL；额外获授的 Explorer 身份不因称呼被拒；不改变既有单钥合同 |

## 执行顺序

1. **门禁先行**：`npm --prefix webui run typecheck`、定向 Vitest（`req0175-*`、`req0252-tool-registry-step-a`、`ops-authorization`、`ops-mcp-wiring`、`wiki-upload-access`、`wiki-access-batch`、`wiki-write-queue`）、`node scripts/gates/lint-codename-freeze.mjs`、`node scripts/lint-spec.mjs`、`node webui/scripts/lint-terminology.mjs`、`node webui/scripts/lint-ia-boundary.mjs`、`git diff --check` 全绿。
2. **CAW-R0 → CAW-01／02／03／04／05／06／07 → CAW-08／09／10／13／14／15／17**（纯 MCP + API 夹具）。
3. **CAW-11／16 浏览器回归臂**（真实前台浏览器＋即时计时）与 CAW-12 文档/门禁核验。
4. 所有必做 FAIL／BLOCKED 保留；缺证不得宣称 PASS。测试后清理专属夹具（页面、Role、Agent、Token、Operator 账号）。

## 判定纪律

- 单测／集成测试全绿 ≠ 本套件 PASS；必须有隔离 Docker `lean` 真实跑次落盘（`runs/`）。
- 拒绝类用例必须同时证明「零业务写入」（磁盘摘要／版本列表／目标文件不存在）。
- 证据无明文 Token／Cookie／密码；任何凭据出现即该跑次作废。
- 浏览器臂必须前台可见且聚焦；页面耗时与 API 耗时分别记录，不得互相替代。

## 2026-12-27 复验设计

[收口评估](../../../../reviews/2026-12-27-ops-governance-recovery-preclosure-assessment.md) F01、F03、F06。以下为增量验证设计，覆盖和限制见本次跑次。先逐项核对可复用的同候选原证据，缺项另记新跑次，保留失败与缺证。不能把脚本返回成功当作下列业务断言全部成立。

| 用例 | 补验操作与退出条件 |
|---|---|
| CAW-R0／01／07 | 从未配置助手的实例开始，所有者核对正文与授权两项工具、目录、读者上限、目标 Agent 及凭据。记录真实准备入口，区分 API 夹具与客户界面自助。仅能复制固定工具模板时给出有权者代办路径，不能据此宣称界面已能配置全部范围。 |
| CAW-09 | **首次 Wiki 写入前**以独立问数身份冻结授权摘要、数据面工具集与有业务库的原题参考值，随后依次变更正文和 ACL，再同身份、同参数复问。原题与无关题均符合独立真值，权限不扩大且越界仍拒绝。两次连续查目录不能充当前后对照。 |
| CAW-11／16 | 在前台逐一完成编辑保存、上传替换、恢复历史版本和保存读者，确认内容及读者范围。独立消费者搜索、读取并回答一题依赖修订规则的问题，核对依据及参考答案。另验无关事实题、未授身份拒绝。保存实际动作、人工确认点与页面／API 分列计时，按钮可见和搜到标记不构成完成。 |
| CAW-02／03／14 | 按 0175 补遗，对单篇和批量新建核对所有者预批的初始读者，预演显示受众。与预批不符、缺预批、临时扩大或预演后所有者撤回／换版预设均拒绝且零写入。改由有权者在 WebUI 预建受限文档后，作者可合法更新。替换／恢复不改变现有读者，单独重授仍按 ACL 角色上限与确认规则。 |
| CAW-10／17 | 补齐失去全部有效写权后再授予的场景。保留旧钥时重授受阻，持久吊销后重授并重签，新钥可在限定范围操作，旧钥新旧会话均拒绝。与已有写权扩权保留原钥分开记录。 |
| CAW-15 | 预演后撤权或并发改版，提交被拒且目标版本不变。分别注入真实写入失败、运行确认失败、丢回包与重启，核对落盘、实际读取、操作终态和审计。同键重放不多写版本，修复后原合法任务完成。 |

## 跑次

[2026-12-25 隔离 Docker lean](runs/2026-12-25-req0175-lean/report.md) · [原始脱敏记录](runs/2026-12-25-req0175-lean/report.json)。历史 **PASS WITH FINDINGS**，15/16，CAW-09 为 FINDING（FAIL）。本次不改变该批判定。

[2026-12-27 独立分支](runs/2026-12-27-req0175-lean/report.md) · [集成复验](runs/2026-12-27-integration/report.md)。历史跑次不改判。
