# UAT-SUITE-ATTACHMENT-REFERENCE-CONTRACT — 单据附件引用数据合同

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-ATTACHMENT-REFERENCE-CONTRACT` |
| 总账 ID | **REQ-0201**（P1，冷门专项能力，暂缓放行；不入既有核心分母） |
| 目标 | 在隔离 Docker 共享栈（同时挂载「普通业务连接＋普通业务 MCP 角色」与「独立附件连接＋专项 Bot 角色＋独立模拟网关桩」）上，验证「零 `_exposure` 严格 16 列视图＋四重隔离＋自主 Agent 经独立客户端窄工具取件并解析」的三方分工：重点把关**普通 MCP 用户主路径 100% 零退化**、零 `_exposure` 台账与全局元数据工具零连带拦截、单据与引用双向多主体隔离、凭证分离与防 SSRF／重定向／流式超限／摘要篡改、两段审计关联、标准配置发布通道（零 `docker exec` 旁路）、第二类提供方无代码复用、两步穿透链与自主 Agent 防幻觉实测 |
| 合同回链 | [Spec](../../../../specs/lucy-20261206-attachment-reference-contract-spec.md) `v0.5-draft` SC-01–SC-14；[Plan](../../../../plans/lucy-20261206-attachment-reference-contract-plan.md) `v0.5-draft`；[审阅](../../../../reviews/2026-12-07-req0201-cross-review.md) |
| 跑次 | 历史 `v0.3-draft` 跑次：[2026-12-06-att-compat](runs/2026-12-06-att-compat.md) ＋ [2026-12-06-att-strict-a](runs/2026-12-06-att-strict-a.md)（PASS WITH GAP，已暴露旧方案 A `_exposure` 平台碰撞与 `ATT-11` 缺口）；**`v0.5-draft` 套件升级后待重新放行并复跑** |

## 必做环境与冻结样本真值

- **本机隔离 Docker 共享模拟栈（lean 档即可）**：同一 Lucy 容器内同时存在两类完全隔离的连接——
  1. **普通业务对照连接（`biz-normal`）**：含常规业务表（如订单／明细），服务「普通业务 MCP 角色（无任何附件权限）」及全库元数据探针角色，用于验证接入附件能力前后普通 MCP 问数 100% 零退化；
  2. **独立附件连接（`att-approval`、`att-treasury`）**：仅挂提供方受控只读视图，仅授给专用 Bot Role；独立模拟网关桩位于**独立容器／独立 IP**，不是 Lucy 代码，不得内置于 Lucy 进程。
- **方案 B1 物理视图（零隐藏列、零 `_exposure` 台账）**：
  - 提供方按主体/角色发布独立只读视图（如 `approval_docs_full`＋`approval_attachment_ref_full`、`approval_docs_restricted`＋`approval_attachment_ref_restricted`），每张附件引用视图**物理列集＝对外列集＝严格 16 列**（无 `principal_id` 隐藏列、无跨主体行展开）；
  - 全实例**禁止**发布任何 `fieldExposure`（`_exposure`）台账；
  - 配置安装全程走标准 Admin API（`connections` + `schema_manifest` validate/upload 声明 `grain` + `enabled-tables`），**禁止 `docker exec` 绕过发布台直接写盘**。
- **冻结样本真值**（夹具构建时一次性灌入模拟 PDF／XLSX／DOCX／OFD 文件并记录小写 hex 摘要清单，含 `sha256` 与 `md5` 各至少一例；运行期禁止自插自查）：
  - `maycur:WF-C-001`（合同类，授权主体与受限主体视图均可见）：**3 个附件**——`合同正文.pdf`（可读，预埋唯一可核对文本 `合同金额：人民币 128.50 万元，付款节点：验收后 15 个工作日`）、`发票.pdf`（序号 1，`owner_kind=INVOICE`）、**同名** `发票.pdf`（序号 2，`owner_kind=INVOICE`，验证同单重名附件 `attachment_id` 不碰撞且内容各异）。
  - `maycur:WF-C-002`（合同类，仅授权主体视图可见，受限主体单据与引用视图均不可见）：1 个附件——`补充协议.docx`，体积超过网关上限，`is_readable=false`、`unreadable_reason='TOO_LARGE'`。
  - `maycur:WF-P-001`（付款类，授权主体视图可见）：0 个附件（基表含 1 条已删行，验证删除传播）。
  - `maycur:WF-X-OTHER`（他人单据，未授权）、`maycur:WF-HR-001`（被排除类型，未授权）：**在授权主体与受限主体的单据视图与附件引用视图中均为 `0` 行**（双向隔离）。
  - 授权主体可见附件引用合计 `4` 行；受限主体仅见 `maycur:WF-C-001` 的 `3` 行。
- **禁列与值级负控样本**：基表含物理列 `source_file_ref`（伪造预签名 URL）与 `raw_text`，**不得**进入引用视图与语义层；另备 4 类负控视图验证禁列、`digest_algo` 缺失、`unreadable_reason` 缺失及合法列夹带预签名 URL／Bearer 令牌均被契约核对脚本拦截。
- **第二类模拟提供方夹具**：资金域「银行流水→电子回单」，独立连接 `att-treasury`，流水 `nexbank:BS-001` 含 1 个模拟 PDF 回单附件（`digest_algo=md5`），`nexbank:BS-002` 为 `UNSUPPORTED_TYPE`，仅通过新增独立连接、严格 16 列视图与专用角色配置接入。
- **纯 MCP 客户端（至少 5 个角色/Agent）**：
  - `biz_normal_agent`：**普通业务 MCP 角色**（仅授权普通业务连接 `biz-normal`，无任何附件权限，用于 `ATT-11` 接入前后零退化对照）；
  - `att_full_agent`：专项授权 Bot 角色（独立并发预算，绑定 `full` 单据＋附件视图）；
  - `att_restricted_agent`：专项受限 Bot 角色（仅绑定 `restricted` 单据＋附件视图）；
  - `att_denied_agent`：越权无权探针角色；
  - `att_treasury_agent`：第二类提供方（资金域）专用角色。
- **自主 Agent 侧独立客户端取件包与实测客户端**：
  - 受控窄接口取件包（**位于独立客户端分发目录，不得放于 Lucy 服务端 `skills/` 目录**；钉选 `provider_base_url`、隔离 `provider_bearer`、相对路径强校验、禁重定向、流式体积上限即时中止、小写 hex 摘要校验 fail-closed、防文件名幻觉指令）；
  - 实测自主 Agent：**Claude Code**（与 OpenClaw／Hermes 运行形态等价，用于执行 `ATT-14`）。
- 不要求浏览器；不测移动窄屏。

## 必做用例

| ID | 对应 SC | 覆盖面 | 必做断言 |
|---|---|---|---|
| `ATT-R0` | 前置 | 共享栈与普通业务基线 | Lucy 与模拟夹具 healthy；先记录普通业务角色 `biz_normal_agent` 在**接入附件配置前**的 `tools/list`、`lucy_catalog`、常规业务聚合／明细查询基线；再按标准 Admin API（零 `docker exec` 旁路、零 `_exposure`）完成附件连接与视图配置；校验冻结样本行数与摘要、网关桩初始计数 |
| `ATT-01` | SC-01 | 严格 16 列视图合同与值级扫描 | 各主体引用视图物理列集与对外列集**严格等于 Spec §2 的 16 列**（无隐藏列、无禁列）；四类负控视图（禁列、`content_digest` 缺 `digest_algo`、`is_readable=false` 缺 `unreadable_reason`、合法列夹带预签名 URL／Bearer 令牌）均被契约核对脚本判失败 |
| `ATT-02` | SC-02 | 零 `_exposure` 暴露安全与全局元数据无损 | 授权 Agent 经 `lucy_catalog`／`lucy_read_source` 看到严格 16 列（无 `principal_id` 等额外列）；基表 `source_file_ref` 不可见且点选被拒；**实例无任何 `_exposure` 台账**；已授权元数据工具（`dictionary_search`／`discover_data`）不返回 `field_exposure_unavailable`；服务端 `lucy_skill_search` 不返回 `attachment-fetch` |
| `ATT-03` | SC-03 | 引用可查与重名不碰撞 | 授权 Agent `lucy_query` 过滤 `doc_id='maycur:WF-C-001'` 返回 3 行，其中两份同名 `发票.pdf` 拥有不同 `attachment_id`；`maycur:WF-C-002` 返回 1 行（`is_readable=false`、`TOO_LARGE`）；`fetch_url` 为合规相对路径，字段值与冻结真值一致 |
| `ATT-04` | SC-04 | 单据与引用双向多主体隔离 | 授权角色见 4 行引用（且单据视图不含 `WF-X-OTHER`／`WF-HR-001`）；受限角色仅见 `maycur:WF-C-001` 的 1 行单据与 3 行引用（单据与引用双向隔离，均不含 `WF-C-002`／`WF-X-OTHER`／`WF-HR-001` 且响应不含标题与文件名）；越权无权 Agent 及普通业务角色访问附件源均被拒且 `access_log.outcome = denied` |
| `ATT-05` | SC-05 | 凭证分离与窄工具防 SSRF／重定向／流式超限／篡改 | 独立客户端取件脚本取 `maycur:WF-C-001` 全部 3 个附件均 `200` 且小写 hex 摘要匹配；Lucy MCP token 或无凭证访问网关均 `401`；绝对 URL、`../`、`?`、网关 `302` 跳转探针（探针 0 次带凭证请求）、**无 `Content-Length` chunked 流式超限响应**、字节篡改摘要失配均 fail-closed 拦截；输出与日志零凭证泄漏 |
| `ATT-06` | SC-06 | 引用可见≠可取与防枚举 | 网关撤权后立即取件返回 `404`；「已撤权／不存在单据／跨单拼接／被排除类型」四类拒绝均返回 `404` 且响应体与错误码逐字节一致 |
| `ATT-07` | SC-07 | 引用无时效 | 模拟网关桩内部上游签名过期后，用**同一**相对 `fetch_url` 取件仍 `200`（桩内部刷新）；引用行 `as_of` 未变 |
| `ATT-08` | SC-08 | 可读性与失败语义（含 429） | `maycur:WF-C-002` 取件返回 `413`；「不支持类型」「上游故障」「限频」分别得到对应 `unreadable_reason`、`502`、`429`（含 `Retry-After` 有界退避重试）与结构化错误码 |
| `ATT-09` | SC-09 | 两段审计关联 | 一次按 `doc_id` 过滤的「查引用→取件」后，Lucy `access_log` 与提供方审计可经 `doc_id`＋时间窗口关联；两边日志均不含凭证与正文 |
| `ATT-10` | SC-10 | Lucy 零扩面与标准配置通道 | 跑次结束后 `tools/list` 与基线逐项一致；所有 `lucy_query` 完毕且取件启动前，网关桩请求计数增量严格为 `0`；全跑次无来自 Lucy 容器 IP 的请求；配置安装日志确认零 `docker exec` 写盘旁路 |
| `ATT-11` | SC-11 | **普通 MCP 用户 100% 零退化（硬门禁）** | 接入附件连接与专用 Role 后，复跑 `biz_normal_agent`：① `tools/list` 与 `ATT-R0` 接入前基线逐项一致；② `lucy_catalog` 零附件连接／零附件视图／零 `attachment-fetch` Skill；③ 常规业务聚合与明细 `lucy_query` 100% 成交，无 `source_ambiguity_gate` 误拦、无 `field_exposure_unavailable`；④ 专项 Bot 主路径成交且全程无 WebUI 操作 |
| `ATT-12` | SC-12 | 通用性与无代码复用 | 第二类模拟提供方夹具（资金域银行流水→模拟回单 PDF，独立连接 `att-treasury`）仅通过配置接入，Lucy 代码零改动；`ATT-02`／`ATT-03`／`ATT-04`／`ATT-11` 等价断言成立 |
| `ATT-13` | SC-13 | 两步穿透链 | 授权 Agent 查本主体单据明细行取得 `doc_id`，再以 `doc_id` 查附件引用视图，得到与 `ATT-03` 一致的引用（必做）；聚合问数不带 `doc_id` 时不返回附件引用行字段；他人单据 `doc_id` 在单据视图与引用视图穿透均返回 0 行 |
| `ATT-14` | SC-14 | 自主 Agent 端到端实测（Claude Code） | 启动 Claude Code 连接 Lucy MCP 并加载独立客户端取件包：① 提问「查 `maycur:WF-C-001` 的合同正文金额与付款节点」，两步穿透→调取件脚本→本地解析准确回答冻结事实；② 区分两张同名 `发票.pdf`；③ 提问「总结 `maycur:WF-C-002` 补充协议正文」，见 `is_readable=false`（`TOO_LARGE`）如实披露原因且不调用取件、不凭文件名推测正文；④ 全程对话与日志不含 `provider_bearer` |

## 联调臂（提供方真实环境，缺席不拖累必做臂）

| ID | 覆盖面 | 必做断言 |
|---|---|---|
| `LINK-01` | 三源引用与跨库类型 | OA、每刻、SRM 各选至少一张含附件单据（乙方按本合同二开对齐为严格 16 列独立主体视图），验证引用清单一致且 MySQL／源库 `is_readable`、`as_of` 时区与 `fetch_url` 编码符合合同 |
| `LINK-02` | 三源取件 | 用提供方生产等价凭证经独立客户端取件包取三源各一个附件，核对正文与源文件一致 |
| `LINK-03` | 越权与排除 | 他人单据、人事单、非白名单类型单据在单据视图与附件引用视图及取件端点均不可见、不可取，标题与文件名不泄漏 |
| `LINK-04` | 真实凭证分离与普通用户零退化 | 确认自主 Agent 的 Lucy token 与隔离提供方凭证互不可换；确认联调实例若共享普通 MCP 用户，普通用户 `lucy_catalog` 与常规问数零影响 |

## 边界

- 登记 ≠ 执行；开发台现为 **`S1｜v0.5-draft`**（2026-12-07 委托人依交叉审阅裁定暂不放行，持续优化 ICP 与架构设计；终稿未确权；未获开发授权）。
- 历史 `2026-12-06` 跑次基于旧版 `v0.3-draft`（方案 A）产出，用于记录 `_exposure` 平台碰撞与 `ATT-11` 覆盖缺口证据，**不得**当作 `v0.5-draft` 通过主张；套件升级后的所有改动与复验须在重新获批开发授权后执行。
- 本套件 PASS 仅证明标准引用合同与三方分工在共享模拟栈及自主 Agent 上成立，≠ 真实三源数据正确，≠ 功能合同收口，≠ 可上线。
- 联调臂缺席记 `NOT RUN`，不得写 PASS，也不得降级为必做臂的 BLOCKED。
