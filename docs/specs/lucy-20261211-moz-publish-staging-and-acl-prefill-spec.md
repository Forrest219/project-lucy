# 数据加工与调度增值模块 I2：受控成品暂存入驻与血缘权限预填 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 数据加工与调度增值模块 I2：受控成品暂存入驻与血缘权限预填 Spec |
| 文档类型 | Spec |
| 版本 | v0.2 |
| 撰写日期 | 2026-12-22 |
| 撰写人 | Gemini |
| 委托人 | xingchen |
| 架构对齐 | MCP §6.1 · MCP §6.3 · AUTH-06 · AUTH-08 · 治理面 §2 · AR-02 · AR-05 · ADJ-004 · ADJ-005 |
| 基于材料 | `project-moz/docs/specs/spec-005-row-policy-preservation-and-lucy-export.md`；`REQ-0161`（控制面写权底座）；`REQ-0252`（单一工具注册表与 `gov_*` 规范命名）；`REQ-0200`（鉴权先于参数校验）；`REQ-0147/0148`（语义发布问数面结算）；`L25-14`（行策略模板）；`docs/releases/v0.50.0-scope.md` |
| 适用范围 | `data_modeling` 可独立开关增值模块：接收 `moz-to-lucy.publish.v1.json` 写入 staged 暂存队列、发布工作台血缘权限预填与热重载放行 |
| 输出位置 | docs/specs/lucy-20261211-moz-publish-staging-and-acl-prefill-spec.md |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S3 |
| 状态 | S3｜v0.2 开发授权已获得（2026-12-22 独立终审通过并获委托人放行 S3 第二波 `I2 + I3`，见[终审报告](../reviews/2026-12-22-req0248-0250-moz-spec006-s2-final-review.md)）。挂 **`v0.50.0`（能力测试）**，定位为可独立开关的积木式增值模块（默认关闭）。UAT：NOT RUN。≠ 可上线 |
| 关联需求 | `REQ-0249`（`v0.50.0` 能力测试 · 数据加工与调度增值模块 I2） |
| 对侧规格 | `project-moz/docs/specs/spec-005-row-policy-preservation-and-lucy-export.md`（`SPEC-005`；Moz 为参考实现引擎） |

## 闭口层级

- 层级：功能合同
- 本条承诺：在部署显式启用 `modules.data_modeling.enabled=true` 的前提下，通过 `gov_*` 控制面（规范工具 `gov_staging_submit`，复用 `REQ-0161` 写权与写锁底座）幂等接收外部加工引擎推送的 `moz-to-lucy.publish.v1.json` 及语义／Wiki 草稿，落入**待审暂存态（staged，默认 fail-closed 不可见）**；管理员在既有发布工作台查看上游血缘与自动预填的行策略建议，经人工确认后复用既有语义发布结算与执行层热重载上线；**当模块关闭（默认 `enabled=false`）时保持零入口、零注册、零数据污染**。
- 本条出口：SC-01–SC-14（前置满足后方可开发与验收，须通过 `enabled=false` 与 `enabled=true` 双态验收）。
- 最低充分夹具档：`lean`（复用策略：复用既有 named volume，双栈 compose 显式指定项目名、会话结束 `down` 保留卷；档位选型与水位口径见 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)）。
- 不在本条出口：跳过人工审批自动对业务角色开放新表；自动修改既有已发布源表的权限；替外部加工引擎执行数据库 DDL。
- 上线关系：本条收口不表示可上线。

## 1. 模块封装与可独立开关边界（积木式能力）

| 维度 | 合同 |
|---|---|
| 模块开关 | 归属 `modules.data_modeling.enabled`（默认 `false`）；未开启时 `ToolRegistry` 不注册 `gov_staging_submit`，发布工作台不渲染外部加工来源卡片与血缘预填区域 |
| 数据零污染 | 模块关闭或后续关闭开关时，staged 队列元数据与历史审计记录保持只读隔离，不干扰 Lucy 既有手动语义发布与 `access.yaml` 编译 |
| 去代号与中立 SPI | 控制面提交工具遵循 `REQ-0252` 命名规范采用 **`gov_staging_submit`**（取代旧草案直接耦合 `lucy_config` 命名），服务主体标识使用中立角色权限键 `data_modeling_publisher`（兼容底层 `SPEC-005` `publish.v1` 协议载荷），UI 展示「外部加工成品」而非硬编码引擎代号 |

## 2. 接收与暂存合同（复用 `REQ-0161` 控制面与 `REQ-0252` 注册表）

| 能力面 | 合同 |
|---|---|
| 准入身份与顺序（对齐 `REQ-0200`） | 仅持有显式 `data_modeling_publisher` 控制面写权（基于 `REQ-0161` 体系、`webui/server/ops/ops-tools.ts` `normalizeOpsIdempotencyKey`、共用写锁和 D8 显式批次交接）的服务 Token 可提交；严格执行 **开关检查 → 身份与写权鉴权（复用 `webui/server/proxy/acl.ts` `checkToolChannelOnly`） → 载荷校验**，普通问数 Token 一律先于参数校验被拒绝 |
| 幂等与去重 | 强制校验 `idempotency_key`（如 `modeling:p003:git_a1b2c3d:prod` 或 `moz:p003:git_a1b2c3d:prod`），复用 `audit.sqlite` 同库幂等表；重复推送返回已有 staged 批次 ID，不产生重复草稿 |
| 默认不可见（Fail-Closed） | 写入 staged 队列的 `consumer_views` 候选表、overlay 草稿与 Wiki 草稿**绝不自动写入生效中的 `enabled_tables` 或 `access.yaml`**；在管理员批准前，所有问数 Agent 对该表不可见 |
| 结构校验 | 校验 `publish.v1.json` 合法性、`views[].name` 严禁以 `ods_` 开头、overlay YAML 符合 KTX semantic-layer schema、且 `evidence_summary.check_result == "PASS"` 与 `row_policy_preservation == "PASS"`（或显式 `SKIPPED`） |

### 2.1 与 SPEC-006 的传输和恢复约定（2026-12-27 联调候选）

- 使用 Bearer 服务身份经 `/mcp` 初始化，沿用会话发起 `tools/call`。同一条可写 `allow.ops` 须显式包含 `gov_staging_submit` 并覆盖 `governance`、`semantic`、`wiki` 三个域。普通数据面工具授权、通配和只读范围均无效。登记为控制面写工具，执行由专用处理器完成。
- `arguments` 含 `bundle`、`idempotency_key`、按路径映射的 `overlays` 与 `wiki_contents`。顶层键可省略，提供时必须与包内键归一化后一致。同一主体以相同键重投相同内容时返回原批次，忽略 `exported_at` 与 `evidence_summary.checked_at` 的时钟差异。主体或成品内容变化时拒绝，原审批和人工编辑保留。
- 每个 `overlay_file` 都须有对应的非空 YAML 正文。未声明 Wiki 时可省略 `wiki_contents`。已声明 Wiki 时须按路径提供非空正文，兼容 `wiki_files[].content` 内联形式，同时提供时两份正文须一致。缺件、多件、重名路径或内容冲突均在暂存前拒绝。旧批次缺件阻断审批，须另键提交完整替代包。提交审计未完成的批次只能由原主体用原键重放恢复，行权豁免不能绕过以上检查。
- HTTP 200 只说明传输成功。检查 JSON-RPC 请求关联、`error` 和 `result.isError`，解析 `result.content[0].text` 中的 JSON，核对 `batch_id`、`publish_id`、`idempotency_key`、`status`、`deduplicated` 和 `staged_views`。拒绝、未知状态或回执缺失不能记为送审成功。回执丢失按原键重放，已发布状态不倒退。
- 提交与审批分别经共享写窗串行化。提交先在 `ops_operations` 记入意图和批次 ID，落盘并记 D8 提交者后终结。同键可接续未完成的写入。审批前记录操作者和开始时间，若进程中断且实际效果不明，禁止重复发布，人工核对生效文件、权限、热重载及审计后再恢复。已落盘的批准记录若缺终结审计，仅补写原审批者的 D8 回执。未连接重载通道的 `reloaded=false` 必须保留，不能作为授权问数成功的证据。

<a id="native-revision"></a>

### 2.2 私有部署成品版本（2026-12-27，Moz US-030）

沿用 `gov_staging_submit` 和 `schema_version=moz-to-lucy.publish.v1`。新部署由加工端生成成品版本，Lucy 接收端无需 Git、代码仓、提交号或工作树。版本仅供关联，不能证明调用者权限、验收或发布已获批准。

| 发布形式 | 产品字段 | 发布标识与幂等键 |
|---|---|---|
| 成品版本 | `product.id` 满足 `^[A-Za-z0-9_-]{1,128}$`，`product.revision_id` 为 `rev_` 加 64 位小写十六进制 SHA-256 摘要 | `publish_id=pub_<product.id>_<product.revision_id>`，`idempotency_key=moz:<product.id>:<product.revision_id>:prod`。两者均完整、精确匹配，不截断 |
| 旧版本 | 仅提供原有非空 `product.git_sha` | 沿用历史 `publish_id` 与幂等键校验，不重写已落盘包、批次或回执 |

- 两个版本字段按属性是否存在严格二选一。同时提供、都缺失、所选值为空或类型不符均拒绝，另一项填 `null` 不等于省略。新包的版本、产品、发布编号或包内键错绑在写入前按 `invalid_publish_bundle` 拒绝。原生包可省略顶层键，提供时 `idempotency_key` 或兼容别名 `idempotencyKey` 均须与包内键逐字一致，包含多余空白或换行时拒绝。完整原生键命名空间保留给成品版本，旧包归一化后的键不得占用，其余旧键仍按 §2.1 处理。
- 授权按 §2 先于校验。成品摘要由加工端定义和计算，Lucy 校验格式、绑定关系，继续独立核对包与附件内容摘要。仅时钟变化可重放，同键异内容或异主体不得复用，换版建新待审批次，不继承旧版审批。同键重放保留既有状态和 D8 归因。
- 验收映射为 SC-01、SC-02、SC-03、SC-05、SC-08、SC-10、SC-11。沿用 REQ-0306 预演与人工确认边界。无 Git 工作目录的接收、重启、重放与权限拒绝须有独立记录，测试用审批桩不作为业务审批证据。参见[成品版本接收复验](../reviews/2026-12-27-req0249-native-revision.md)。

## 3. 血缘权限预填与人工放行（发布工作台增强）

1. **血缘追溯提示**：在发布工作台展示 staged 批次详情时，读取 `views[].upstream_lineage` 与 `row_policy_inheritance`，高亮提示该新表加工自哪些 Lucy 已有源表，以及源表当前绑定的 Role 与 Row Policy。
2. **行策略模板预填**：
   - `row_policy_inheritance.requires_row_policy == true` 或 `preserved_keys` 非空时，列表计数、预填与审批均按受保护视图处理。多上游中某表的 `waiver` 不能清除其余表的活跃键。旧批次重放、重启读盘适用同一判定。全部合法豁免且无活跃键、无需行策略时保留原放行路径。
     - 自动匹配源表在 `L25-14` 行策略模板中关联的策略，并基于 `preserved_keys` 生成建议的 `access.yaml` 变更预览；
     - **防误放行硬门闩**：管理员若试图在未配置任何行策略且未确认豁免的情况下将该表授给受限业务角色，工作台必须阻断并提示二次确认（记入 `config_change_log`）。
3. **发布与热重载复用**：管理员确认权限与语义草稿后，直接复用既有语义发布结算（`REQ-0147 / 0148`）、批量上表写入韧性（`REQ-0162`）与执行层重载（Spec 191），不另起一套平行发布锁。

## 4. 开发前置（Normative）

同时满足前 **不得** 进入实现：

1. 基于 `v0.44.0` 已收口的 `REQ-0252`（`ToolRegistry`）与 `REQ-0200`（鉴权先于参数校验）对接 `gov_staging_submit`；
2. 冻结 `modules.data_modeling.enabled` 开关契约并与 `project-moz` `SPEC-005` 共同冻结 `moz-to-lucy.publish.v1` Schema；
3. 明确控制面入驻复用 `REQ-0161` 写锁与恢复围栏，不与发布工作台外层抢锁；
4. 常青需求池挂号、本条终稿确权（S0 → S2）及委托人开发授权（S2 → S3）。

## 5. 成功标准（前置满足后）

| ID | 合同 |
|---|---|
| SC-01 | 非授权 Token 提交 `publish.v1.json` 遵循 `REQ-0200` 先于参数校验被拒绝，零文件写入、零 staged 批次创建 |
| SC-02 | `evidence_summary.check_result != "PASS"` 或 `views` 含 `ods_` 表名时直接拒绝入驻 |
| SC-03 | 相同 `idempotency_key` 重复提交返回同一批次状态，不重复创建草稿或覆盖人工编辑 |
| SC-04 | 入驻完成后、管理员批准前，问数 Agent 调用 `data_catalog_list` / `data_query_run`（及兼容别名）完全不可见新表（fail-closed） |
| SC-05 | overlay YAML 与 Wiki 草稿无损落盘至 staged 区，符合 KTX schema 校验 |
| SC-06 | 发布工作台准确展示 `upstream_lineage`、`evidence_summary` 与 `row_policy_inheritance` 告警 |
| SC-07 | 上游受 Row Policy 保护且无 `waiver` 的新表，发布台自动预填对应行策略模板建议 |
| SC-08 | 管理员未配置行策略即尝试将受保护新表开放给普通角色时，触发硬门闩拦截或显式豁免审计 |
| SC-09 | 管理员批准发布后，复用 `REQ-0147/0148` 结算与 Spec 191 热重载，授权 Agent 立即查通新表 |
| SC-10 | 建批（`data_modeling_publisher`）与审批发布（`admin`）在 `config_change_log` 中分主体完整归因（符合 D8） |
| SC-11 | 进程异常重启后，未完成的 staged 批次保持安全隔离态，不半途泄漏至线上目录 |
| SC-12 | 不破坏既有非外部加工来源的手动建表、编辑语义与发布工作台全量回归 |
| SC-13 | **关闭态零足迹**：`modules.data_modeling.enabled=false`（默认）时，`gov_staging_submit` 不注册且不可调用，发布工作台无外部加工来源 UI 元素与悬空入口 |
| SC-14 | **动态关闭安全**：已启用并存在未审 staged 批次的实例将开关切回 `false` 后，既有已发布表与手动发布主路径零受损，未审 staged 批次继续保持 fail-closed 不可见 |

## 6. 核心流程（伪代码）

```text
检查 modules.data_modeling.enabled（false 则拒绝注册与调用）
校验 data_modeling_publisher 写权（REQ-0200 先于参数校验）→ 校验请求键与包内键一致
校验 publish.v1.json Schema + PASS 证据 + 禁 ods_ + overlay YAML 合法性
进入写窗复核授权 → 核对主体及内容 → 认领或恢复原批次 → 写入 staged 暂存区及审计（不碰生效态）
管理员打开发布工作台 → 展示血缘来源 + 预填 L25-14 行策略模板
管理员核对并点击批准 → 复用 REQ-0147/0148 语义发布结算 + Spec 191 热重载 → 新表上线
```

## 7. 受影响画像

> 事实源：[`docs/governance/user-personas.md`](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 新加工表需漫长人工对接才能查到 | 管理员一键放行后即可带着完整语义与口径问数 | 问数面 ↑；报告面 ＝ | SC-09 | — |
| P2 治理方 | 需手动抄写 overlay、Wiki 并凭记忆补配行权限 | 自动落 staged 草稿 + 血缘权限预填 + 防洗白门闩 | 语义口径面 ↑；权限授权面 ↑ | SC-05、SC-06、SC-07、SC-08 | 手动在发布工作台编辑 YAML 与角色权限 |
| P3 运维方 | 跨系统同步缺乏幂等、归因与按需启停边界 | 幂等去重 + D8 双主体审计 + 重启隔离 + 开关默认关闭零侵入 | 交付路径 ＝；运行观察面 ↑ | SC-03、SC-10、SC-11、SC-13 | 保持 `modules.data_modeling.enabled=false` |
| P4 管理层 | 担心二次加工绕过原有权限管控 | 默认 fail-closed + 血缘行权继承把关 | 口径质量面 ↑ | SC-04、SC-08 | — |

## 8. 导航 IA

不新增一级或二级导航；仅在模块开启时，在既有「发布工作台」内通过条件渲染插槽增加外部加工来源标识与血缘权限预填卡片。

## 交互合同

- 路由：/publish/workbench
- 基准页：/admin/agents
- 一件事：当 `modules.data_modeling.enabled=true` 时，管理员在既有发布工作台页内条件渲染插槽中查看外部加工成品暂存批次的血缘来源与预填行策略建议，经防误放行硬门闩核对后批准并热重载上线；当 `enabled=false` 时零新增交互面。
- 状态：首访：仅模块开启时渲染外部加工成品暂存插槽并加载待审批次；空：无待审外部加工暂存批次时提示空态并说明来源通道；加载：拉取 staged 批次详情与血缘预填期间展示局部加载态；错误：接口异常或无权访问（Permission Denied）时在面板内说明原因并保留重试入口；0 条：待审批次为 0 时清晰展示 0 条且不干扰既有手动发布队列；成功：完整展示 `upstream_lineage`、`evidence_summary`、`row_policy_inheritance` 与 `L25-14` 行策略预填建议；部分：未配置行策略即尝试开放受保护新表给受限业务角色时进入显式阻断态，要求配置行策略或显式确认豁免并写入 `config_change_log`。
- 主动作：保持发布工作台既有主动作唯一 primary；不做新页面、不做新导航、不做页内分页 Tab、不做跳过审批直放按钮。
- 决定信息：管理员凭 `publish_id`、`product.id`、上游血缘表清单、`evidence_summary.check_result`、`row_policy_inheritance.preserved_keys` 与预填行策略差异决定批准、补配策略或驳回。
- 术语：已登记（发布工作台、行策略模板、暂存；新增 `血缘权限预填`、`外部加工成品` 已登记于 Terminology Compliance）。
- 台账：无新台账
- 状态维度：模块关闭零渲染（`enabled=false`）、无待审空态、行策略缺失硬阻断与批准热重载成功互斥且文案可区分，同一状态维度不得互相否定，机器标识统一加 `translate="no"` 与 `notranslate`。

## 元素清单

- E1｜/publish/workbench｜首访｜模块开启态下在发布工作台条件插槽加载外部加工成品 staged 批次列表｜`enabled=false` 时零渲染
- E2｜/publish/workbench｜空｜无待审外部加工暂存批次时展示空态说明｜不干扰既有手动语义发布队列
- E3｜/publish/workbench｜加载｜加载 staged 批次详情与血缘预填预览期间展示局部加载态｜避免误点重复批准
- E4｜/publish/workbench｜错误｜接口失败或非管理员无权访问时展示错误/Permission Denied 态与原因｜保留当前页其他操作可用
- E5｜/publish/workbench｜0 条｜待审批次为 0 时显示 0 计数｜不误报异常
- E6｜/publish/workbench｜成功｜展示 `publish_id`、`product.id`、`upstream_lineage`、`evidence_summary` 与 `L25-14` 预填行策略建议｜机器标识均加 `translate="no"` 与 `notranslate`
- E7｜/publish/workbench｜部分｜上游受 Row Policy 保护且未配置行策略也未豁免时触发显式阻断态｜不得仅以 toast 一闪而过，须阻断或二次确认豁免并记 `config_change_log`
- E8｜/publish/workbench｜主动作｜复用发布工作台批准发布主动作｜批准后触发 `REQ-0147/0148` 结算与 Spec 191 热重载，D8 双主体审计可查
- E9｜/publish/workbench｜决定信息｜血缘来源、门禁结果、预填行策略预览与豁免确认原因｜支持管理员完成防洗白把关

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过

## 10. Terminology Compliance

This feature follows [`webui/docs/00-product-terminology-standard.md`](../../webui/docs/00-product-terminology-standard.md)。

New terms: `血缘权限预填`、`外部加工成品`（沿用既有「发布工作台」「行策略模板」「暂存」术语）。

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.2 增补 | 2026-12-27 | 私有部署支持成品版本，冻结新旧二选一及完整关联规则，保留旧合同和审批边界。 |
| v0.2 | 2026-12-22 | S2 独立终审闭环：补齐头部「架构对齐」字段与最低充分夹具档（`lean` + `scale-baseline.md` §0）；对齐 `webui/server/mcp/tool-registry.ts` 规范工具名（`data_catalog_list` / `data_query_run`）及 `checkToolChannelOnly` / `invokeOpsTool` 真实签名；补注前端插槽交互合同与 IA 门禁边界；回链[终审报告](../reviews/2026-12-22-req0248-0250-moz-spec006-s2-final-review.md)并推进至 `S2`（未获开发授权） |
| v0.2-draft | 2026-12-22 | 目标版本调整为 `v0.50.0`（能力测试）；升级为可独立开关的积木式增值模块（`modules.data_modeling.enabled` 默认 `false`、关闭态零足迹与动态关闭安全 SC-13/SC-14）；对齐 `REQ-0252` 规范工具名 `gov_staging_submit` 与 `REQ-0200` 鉴权顺序；去硬编码引擎代号 |
| v0.1-draft | 2026-12-11 | 初稿；对齐 Moz SPEC-005 与 Lucy `lucy_config`；待挂号与评审，暂不开发 |
