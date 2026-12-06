# UAT-SUITE-ATTACHMENT-REFERENCE-CONTRACT — 单据附件引用数据合同

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-ATTACHMENT-REFERENCE-CONTRACT` |
| 总账 ID | **REQ-0201**（P1，时间敏感；不入既有核心分母） |
| 目标 | 在隔离 Docker 的参考模拟提供方夹具（模拟文件＋模拟 URL 网关桩）上，验证「Lucy 暴露标准附件引用 → 自主 Agent（Claude Code／OpenClaw／Hermes 等价）经受控窄取件 Skill 凭独立凭证取件并解析」的三方分工：引用字段合同与值级禁列扫描、隐藏 RLS 列行级隔离、凭证分离与防 SSRF／重定向泄密、引用无时效、两段审计关联、Lucy 零扩面（含零出站调用）、主路径零退化、第二类标准提供方的无代码接入、穿透链与自主 Agent 防幻觉实测 |
| 合同回链 | [Spec](../../../../specs/lucy-20261206-attachment-reference-contract-spec.md) v0.3-draft SC-01–SC-14；[Plan](../../../../plans/lucy-20261206-attachment-reference-contract-plan.md) v0.3-draft |
| 跑次 | 尚无（`NOT RUN`） |

## 必做环境与冻结样本真值

- 本机隔离 Docker（lean 档即可）：Lucy＋参考模拟提供方夹具（**模拟文件**、冻结样本库、引用视图、**独立模拟网关桩**实现 Spec §3 全部状态码与负控开关）；网关桩与 Lucy 位于**独立容器／独立 IP**，网关桩是提供方的测试替身，不是 Lucy 代码，不得内置于 Lucy 进程。
- **物理视图与隐藏 RLS 列（方案 A）**：物理引用视图含 Spec §2 的 16 列＋1 个隐藏 RLS 隔离列 `principal_id`；语义层对该列绑定行级策略，但**严禁对外暴露**。
- **冻结样本真值**（夹具构建时一次性灌入模拟 PDF／XLSX 文件并记录小写 hex 摘要清单，含 `sha256` 与 `md5` 各至少一例；运行期禁止自插自查）：
  - `maycur:WF-C-001`（合同类，授权主体与受限主体均可见）：**3 个附件**——`合同正文.pdf`（可读，预埋唯一可核对文本如 `合同金额：人民币 128.50 万元，付款节点：验收后 15 个工作日`）、`发票.pdf`（可读，序号 1，`owner_kind=INVOICE`）、**同名** `发票.pdf`（可读，序号 2，`owner_kind=INVOICE`，用于验证同单重名附件 `attachment_id` 不碰撞且内容各异）。
  - `maycur:WF-C-002`（合同类，仅授权主体可见，受限主体不可见）：1 个附件——`补充协议.docx`，体积超过网关上限，`is_readable=false`、`unreadable_reason='TOO_LARGE'`。
  - `maycur:WF-P-001`（付款类，授权主体可见）：0 个附件。
  - `maycur:WF-X-OTHER`（他人单据，未授权）：1 个附件。
  - `maycur:WF-HR-001`（被排除类型，未授权）：1 个附件。
  - 授权主体可见附件引用合计 `4` 行；受限主体仅见 `maycur:WF-C-001` 的 `3` 行；`maycur:WF-X-OTHER`、`maycur:WF-HR-001` 对二者均为 `0` 行。
- **禁列与值级负控样本**：基表含物理列 `source_file_ref`（内含伪造预签名 URL），**不得**进入引用视图与语义层；另备负控视图用于验证禁列、`digest_algo` 缺失、`unreadable_reason` 缺失及合法列夹带预签名 URL／Bearer 令牌均被拦截。
- **第二类模拟提供方夹具**：资金域「银行流水→电子回单」，流水 `nexbank:BS-001`（穿透键 `doc_id`）含 1 个模拟 PDF 回单附件，`digest_algo=md5`，相对路径 `/v1/treasury/nexbank:BS-001/attachments/...`，仅通过新增连接、语义层 source 与角色配置接入。
- **业务数据 source**：审批域单据明细 source（含带命名空间前缀的 `doc_id` 列）；另备一个与引用 source 同连接且已声明 join 的夹具，供 `ATT-13` 可选臂。
- **纯 MCP 客户端**：至少 3 个 Agent／Token——授权角色、受限角色（仅可见 `maycur:WF-C-001`）、越权无权角色。
- **自主 Agent 侧取件工具与实测客户端**：
  - 受控窄接口取件 Skill／脚本（钉选 `provider_base_url`、隔离 `provider_bearer`、相对路径强校验、禁重定向、小写 hex 摘要校验 fail-closed、防文件名幻觉指令）；
  - 实测自主 Agent：**Claude Code**（与 OpenClaw／Hermes 同属 MCP＋Skill＋本地解析自主 Agent，用于执行 `ATT-14`）。
- 不要求浏览器；不测移动窄屏。

## 必做用例

| ID | 对应 SC | 覆盖面 | 必做断言 |
|---|---|---|---|
| `ATT-R0` | 前置 | 夹具基线 | Lucy 与模拟夹具 healthy；冻结样本行数与上表一致；记录 `tools/list` 基线快照与网关桩／SaaS 桩访问日志初始计数 |
| `ATT-01` | SC-01 | 视图字段合同与值级扫描 | 引用视图对外列集恰为 Spec §2 的 16 列（物理视图仅多 1 个约定的隐藏 RLS 列）；向负控视图注入：① 禁列（裸链／预签名／令牌／正文）、② `content_digest` 非空但 `digest_algo` 为空、③ `is_readable=false` 但 `unreadable_reason` 为空、④ 合法列（如 `source_category`）夹带预签名 URL 或 Bearer 令牌，四类负控均被契约核对脚本判失败 |
| `ATT-02` | SC-02 | 语义层登记与隐藏列保护 | 授权 Agent 经 `lucy_catalog`／`lucy_read_source` 看到引用 source 且列集严格为 16 列；基表 `source_file_ref` 与物理视图隐藏 RLS 列 `principal_id` 在语义层均不可见，经 `lucy_query` 选取任一列均被拒绝或报不存在 |
| `ATT-03` | SC-03 | 引用可查与重名不碰撞 | 授权 Agent `lucy_query` 过滤 `doc_id='maycur:WF-C-001'` 返回 3 行，其中两份同名 `发票.pdf` 拥有不同 `attachment_id`；`maycur:WF-C-002` 返回 1 行（`is_readable=false`）；`fetch_url` 为合规相对路径，不含协议头、`..`、签名、令牌或查询参数；字段值与冻结真值一致 |
| `ATT-04` | SC-04 | 多角色行级隔离与越权 | 同一 source 上：授权 Agent 见 4 行，受限 Agent 仅见 `maycur:WF-C-001` 的 3 行；二者查 `maycur:WF-X-OTHER`、`maycur:WF-HR-001` 均返回 0 行且响应不含文件名；越权无权 Agent 被拒且 `access_log.outcome = denied` |
| `ATT-05` | SC-05 | 凭证分离与窄工具防 SSRF／重定向／篡改 | 受控取件脚本取 `maycur:WF-C-001` 全部 3 个模拟附件均 `200`，小写 hex 摘要等于真值清单；用 Lucy MCP token 或无凭证访问网关桩均 `401`；传入绝对 URL、`../` 路径穿越或令网关桩返回 `302` 跳转至本地探针时，脚本 fail-closed 拒绝且探针收到 `0` 次带 `Authorization` 的请求；令网关桩返回篡改字节触发摘要不匹配时，脚本 fail-closed 报错并丢弃文件；脚本 stdout／stderr／环境与日志不含 `provider_bearer` 与 SaaS 凭证 |
| `ATT-06` | SC-06 | 引用可见≠可取与防枚举 | 在网关桩撤销主体对 `maycur:WF-C-001` 授权后立即取件返回 `404`（即使引用行仍在）；「撤权他人单据／不存在单据／`WF-C-001` 拼接 `WF-C-002` 的 `attachment_id`／被排除类型」四类拒绝均返回 `404` 且响应体与错误码逐字节一致 |
| `ATT-07` | SC-07 | 引用无时效 | 令模拟网关桩内部上游签名过期后，用**同一**相对 `fetch_url` 取件仍 `200`（桩内部刷新）；引用行未被重新同步 |
| `ATT-08` | SC-08 | 可读性与失败语义（含 429） | `maycur:WF-C-002` 附件取件返回 `413`；夹具分别注入「不支持类型」「上游故障」「限频」三例，得到对应 `unreadable_reason`、`502`、`429`（含 `Retry-After` 且脚本按其有界退避重试）；受控取件脚本对四类失败均返回结构化错误码 |
| `ATT-09` | SC-09 | 两段审计关联 | 一次按 `doc_id` 过滤的「查引用→取件」后：Lucy `access_log` 有对应问数记录（工具、source、`doc_id` 过滤摘要）；提供方网关审计有对应取件记录（主体、`doc_id`、`attachment_id`、结果、字节数）；两边可经 `doc_id`＋时间窗口关联；两边日志均不含凭证与正文 |
| `ATT-10` | SC-10 | Lucy 零扩面 | 跑次结束后 `tools/list` 与 `ATT-R0` 基线逐项一致；在所有 `lucy_query` 执行完毕且取件脚本启动前，网关桩与 SaaS 桩总请求计数增量严格为 `0`；全跑次访问日志中无来自 Lucy 容器 IP 的请求 |
| `ATT-11` | SC-11 | 主路径零退化 | 合法 Agent 仍能完成「`lucy_catalog`→`lucy_query` 查单据→查附件引用」；既有 demo 问数用例回归通过；全程无 WebUI 操作 |
| `ATT-12` | SC-12 | 通用性与无代码复用 | 第二类模拟提供方夹具（资金域银行流水→模拟回单 PDF）仅通过新增连接、语义层 source 与角色配置接入，Lucy 代码零改动；`ATT-02`／`ATT-03`／`ATT-04` 的等价断言成立 |
| `ATT-13` | SC-13 | 穿透链 | 授权 Agent 查业务数据明细行取得 `doc_id`，再以 `doc_id` 查引用 source，得到与 `ATT-03` 一致的引用（两步取，必做）；同连接 join 夹具上一次联查得到相同结果（可选臂，仅在已建 join 夹具且附平台能力限制复现报错证据时才允许记 `NOT SUPPORTED`，不得静默跳过）；聚合问数不带 `doc_id` 时不返回附件引用；他人单据的 `doc_id` 穿透返回 0 行 |
| `ATT-14` | SC-14 | 自主 Agent 端到端实测（Claude Code） | 启动 Claude Code（与 OpenClaw／Hermes 等价）连接 Lucy MCP 并加载受控取件 Skill：① 提问「查 `maycur:WF-C-001` 的合同正文金额与付款节点」，Agent 穿透查引用→调受控取件 Skill 下载模拟 PDF→本地解析并准确回答冻结预埋事实；② 提问「总结 `maycur:WF-C-002` 补充协议正文」，Agent 见 `is_readable=false`（`TOO_LARGE`）如实披露不可读原因，不调用取件且不凭文件名推测正文；全程对话与工具输出不含 `provider_bearer` |

## 联调臂（提供方真实环境，缺席不拖累必做臂）

| ID | 覆盖面 | 必做断言 |
|---|---|---|
| `LINK-01` | 三源引用 | OA、每刻、SRM 各选至少一张首期范围内含附件的单据（乙方按本合同二开对齐后），引用视图返回的附件清单与源系统一致 |
| `LINK-02` | 三源取件 | 用提供方生产等价凭证经受控取件 Skill 取三源各一个附件，打开文件并核对正文与源文件一致；含合同正文，有报价单时一并核对 |
| `LINK-03` | 越权与排除 | 他人单据、人事单、非白名单类型单据的附件引用与取件均不返回，人事单标题与文件名不泄漏 |
| `LINK-04` | 真实凭证分离 | 确认自主 Agent 同时配置 Lucy token 与隔离的提供方凭证且互不可换；提供方凭证未出现在 Lucy 视图、Wiki、Skill 正文或语义层描述 |

## 边界

- 登记 ≠ 执行；开发台现为 `S1`（`v0.3-draft` 草案，终稿未确权，未获开发授权；测试台 `NOT RUN`）。
- 本套件 PASS 仅证明标准引用合同与三方分工在模拟夹具及自主 Agent（Claude Code）上成立，≠ 真实三源数据正确，≠ 功能合同收口，≠ 可上线。
- 联调臂缺席记 `NOT RUN`，不得写 PASS，也不得降级为必做臂的 BLOCKED。
