# REQ-0376 当前身份与权限自查独立终审 · 2026-12-31

## 结论

第四轮独立源码对抗复审后结论 **PASS**，实质阻断 0（R1～R3 既有闭合项保留，R4 新检出 3 项阻断与 3 项工程/同步缺口已获委托人批准修订并全部闭合）。[REQ-0376](../backlog/entries/REQ-0376-self-identity.md) [Spec](../specs/lucy-20261231-self-identity-spec.md)、[Plan](../plans/lucy-20261231-self-identity-plan.md)、[UAT](../qa/uat/suites/self-identity/suite.md) v1.1 确权定稿至 **S2**，具备提请 **S3 开发授权**条件（建议与 REQ-0179 同期核定 S3，避免 DI-08/12 阻塞）。保留 v0.46.0 非核心计划，未授权开发、实测或发布。两套 UAT 均为 **NOT RUN**。

## 审阅基线与限制

- R1～R3 基线为 `origin/main` `20502561ca089bd4636e59930395f98b0dfdd939`；R4 复审并已 rebase 同步至 `origin/main` `1d3c459558996f587a4633163a663f5afda1b3b0`（`0.46.0-preview` 开线提交 PR #349）。委托人已批准 `self` 命名、文档优化与 S2 定稿，[ADJ-033](../governance/arch-decisions.md) 不授予默认权限。
- R1～R3 由独立只读审阅代理 `independent_review` 执行（R1 REVISE → R2 REVISE → R3 PASS WITH MINOR）；R4 由独立对抗评审对 v1.0 及现网源码做全量穿透复核，检出 WAL Schema 断层、响应释放守卫缺口、受影响画像形态违规及 WebUI/字段/基线漂移问题，经委托人批准修订至 v1.1 后闭合。以下行号均指对应代码基线。
- 范围含 [0179 Spec v0.4](../specs/lucy-20261203-mcp-initialize-current-identity-spec.md)、[Plan](../plans/lucy-20261203-mcp-initialize-current-identity-plan.md)、[原套件](../qa/uat/suites/mcp-initialize-current-identity/suite.md)与[原终审](2026-12-25-req0179-s2-independent-review.md)。保留其 S2、原 SC 和独立判定。评审仅核实设计可追溯性及可测性，没有连接客户、读取真实凭据、运行产品或观察实际响应。

## 发现与闭合

| 轮次与问题 | 源码或合同依据 | 终稿裁定与后续验收 |
|---|---|---|
| R1 默认授权未定，通配可能意外授予 | `proxy/acl.ts:291–310,3185–3199,3293–3315,4874–4906,6393–6441`，路径相对 `webui/server` | 在通配展开前检查明确授予，角色优先，合法无角色仅旧式直配。拒绝优先。单一名称覆盖两种 profile，冻结客户端清单不变。Spec §2.2、Plan A、DI-02/10 |
| R1 非法字段可能先被消耗 | `proxy/mcp-proxy.ts:9718–9751`、`proxy/inquiry-capture.ts:20–37` | 捕获前识别原始形状，不采集。按认证和授权优先顺序拒绝。Plan A、DI-02/09 验证未开题、无输入残留且合法重试成功 |
| R1 管理核对片段与日期精度 | [管理片段合同](../specs/lucy-20261102-token-display-hint-spec.md)、`proxy/identity.ts:399–414,450–461`、`admin/tokens.ts:902–913`、`proxy/token-expiry.ts:2–16` | 限当前唯一匹配记录，歧义拒绝。消费侧核对片段恒 null，签发只记日期时不补午夜，截止日按既有认证规则。Spec §3、§7、Plan B、DI-03/06/09 |
| R1 创建时间来源和目录空值不可靠 | `admin/agents.ts:750–776`、`access-store/wal-joint-rows.ts:875–882`、`access-store/wal-migration-import.ts:447–453`、`proxy/acl.ts:3938–3984` | 不用历史最早记录或导入时间代替本代创建。目录只用同代有界摘要，最多 11 个候选展示 10 个，区分确空、部分、无权和不可用。Plan B/C、DI-03/05/07/11 |
| R1 联验依赖和用例漏项 | 0179 Spec §10.3 有 SC-11～15，原 Plan 总映射止于 14，原套件止于 MII-10 | 补齐 MII-11～15、Plan I4 和总映射。0179 可独立验收，0376 缺真实同版对照时 DI-08/12 受阻，不能整套通过 |
| R2 候选自动展示且模板与旧卷可自动补授 | `admin/mcp-tools.ts:48–85`、`proxy/acl.ts:248–269`、`admin/role-templates.ts:68–78`、`admin/ensure-system-formal-roles.ts:246–251`。前台见 `webui/src/pages/admin/RoleDetail.tsx:768–773,1820–1843`、`webui/src/components/RoleToolGrants.tsx:68–99,117–122` | 取消无界面豁免，沿用新建和详情页。显式选择与主动全选保存可授，模板、预设、旧全选、升级与重启不可补权。登记 WebUI、API、MCP 三面。E1～18、DI-02/10 分列前台与 API 耗时并对照实际调用 |
| R3 两处措辞暗示额外开关 | 0179 套件联验分工和 0376 DI-12 对照表 | 统一为“握手注入开或关 × 自查已授或未授”，无独立自查开关。两处均已修正 |
| R4 `agent.created_at` 原生 WAL 证据在现有 Schema/快照中不存在（阻断） | `access-store/wal-schema.ts:124–132`、`wal-document.ts:127–135`、`wal-reader.ts:48`、`wal-migration-import.ts:447`、`wal-joint-rows.ts:850`、`admin/agent-config-timeline-wal.ts:32–40` | 首期不改核心 WAL `agents` 表结构或污染 `access_config_digest`，明确首期 `agent.created_at` 固定 `null`（未记录），严禁以迁移/导入/审计最早/签发时间替代。Spec §3/§7、Plan B、DI-04/夹具已同步 |
| R4 准备后时钟到期与非收窄续期不触发 `barrier.isCurrent()`（阻断） | `proxy/authorization-barrier.ts:254–256`、`proxy/mcp-proxy.ts:17372`、`security/response-commit.ts:380–435`、`admin/tokens.ts:1710–1835` | 明确通过 `observeResponseRelease` `beforeFlush` 在准备前与发送前独立复核 `isTokenExpired`、已确认快照代次与匹配凭据 `expires_at` 一致性，漂移或到期丢弃旧卡并走 `authorization_revoked` 失败终态。Spec §4、Plan B、DI-06 已同步 |
| R4 受影响画像违反 `user-personas.md` §2/§5.1/§6.3（阻断） | `docs/governance/user-personas.md` §2 规则 2、§5.1、§6.3 | Spec §5 重写为标准 6 列表，补齐 P1/P2/P3 跨子面复合判定、可观察前后对比、可核对依据与补偿路径列 |
| R4 角色页分组/0 条提示/`defaults.deny_tools` 防绕过与设计系统四段式 | `webui/src/components/RoleToolGrants.tsx:69–100,252`、`RoleDetail.tsx:1845`、`admin/roles.ts:1210–1215`、`spec-and-ledger-governance.md` 清单 #6 | 明确 `self_identity_get` 归入既有「其他」组并校正底部提示、0 条时面板内显式受限原因、角色写校验与运行时双层拦截 `defaults.deny_tools`，补齐 `Design System Compliance` 四段式。Spec 交互合同/E5/E14、Plan、DI-02 已同步 |
| R4 `instance_label`、`sources` 规范名、`limits` 与 `degradedGlobal` 边界歧义 | `branding.ts:18–21`、`proxy/acl.ts:3950–3961,4910,5312–5314`、`proxy/query-limit-policy.ts:25–43` | 锁定 `instance_label` 仅取 `branding.yaml` `valid_override`（未覆写为 null）；`sources` 协议字段输出规范 `connectionId`/`sourceName` 并对齐示例；`limits.row_limit` 取 `resolveQueryLimitPolicy().maxLimit`、`timeout_ms` 恒 null；`self_identity_get` 纳入 `degradedGlobal` 与 `isAccessRecoveryRequired()` 阻断 |
| R4 分支落后 `origin/main` `1d3c45955`（0.46.0 Preview 已开线） | `origin/main` PR #349（`VERSION=0.46.0-preview`、`docs/releases/v0.46.0.json`） | 已 rebase 至 `origin/main` `1d3c45955`，清理「未授权开线 / `0.45.1`」过期表述，并在 Plan 开工前置注明与 REQ-0179 同期核定 S3 |

## 未发现冲突的部分

握手保留连接时身份与角色，遵循 [0179 原判据](../qa/uat/suites/mcp-initialize-current-identity/suite.md)。明确复核才按本次调用核对，原问数不加必经步骤。`proxy/mcp-proxy.ts:4533–4535,4755–4760,4966,5077,15847–15851` 是预算和三条指引路径的基线。按[联验对照表](../qa/uat/suites/self-identity/cases.md#联验对照表)固定一项、只切换另一项。联验不得扩大握手披露或替代独立验收。

## 补充验证与保留项

- 已在 rebase 后的 `origin/main` `1d3c45955` 基线上复跑单文件 `lint-spec-docs --file`、全量 `lint:spec-docs`、`lint:spec-suite`、`lint:inventory-stage`、`lint:terminology`、`lint:ia-boundary`、`lint:spec-docs:test`、`pm:gaps` 与 `git diff --check`，均通过（详见当次验证记录）。
- 静态复核 0376 SC ↔ DI 12/12、0179 SC ↔ MII 15/15、前台元素 18/18、受影响画像 4 画像 6 列复合判定、`Design System Compliance` 四段式，示例 JSON 可解析，变更文档链接及锚点可达。以上计数只代表合同覆盖。
- `v0.46.0-preview` 已开线，7 项独立 Spec 超出 5 项容量提示线，开发中需按优先级复核投入；唯一功能阻断仍为 REQ-0198。
- `proxy/admission.ts:461–551`、`proxy/authorization-barrier.ts:254–256` 与 `security/response-commit.ts:378–435` 给出准入、撤权与 `beforeFlush` 释放守卫边界。未来需实测切代、撤销、到期、续期和回执失败，不能用单次成功覆盖在途失效。两种部署、真实客户端、角色页、合法问数和 [MIP 专项](../qa/uat/suites/mcp-inquiry-performance/suite.md) 均未执行，未作运行通过或性能承诺。
