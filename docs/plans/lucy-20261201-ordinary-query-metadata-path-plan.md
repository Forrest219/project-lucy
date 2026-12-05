# 普通查数不走全域元数据工具 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | 普通查数不走全域元数据工具 Plan |
| 文档类型 | Plan |
| 版本 | v1.2 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Grok 4.7 |
| 委托人 | xingchen |
| 基于材料 | [Spec](../specs/lucy-20261201-ordinary-query-metadata-path-spec.md) v1.2；[收口](../reviews/2026-12-02-req0147-s5-closure-record.md)；错题 `docs/lessons/2026-12-01-lean-uat-missed-scale-process-stall.md` |
| 适用范围 | 功能合同已收口。第 1–6 步完成；规模档 UAT PASS。≠ 可上线 |
| 输出位置 | docs/plans/lucy-20261201-ordinary-query-metadata-path-plan.md |
| 稳定 ID | REQ-0147 |
| 状态 | S5.func｜v1.2。功能合同已收口（[2026-12-02 收口记录](../reviews/2026-12-02-req0147-s5-closure-record.md)）。第 1–6 步完成；测试台规模档 **PASS**。≠ 可上线 |
| 授权边界 | 配对 Spec 为 S5。收口后运行代码改动须新授权；本条收口不表示可上线 |
| 验收 | SC-01 至 SC-08；测试台 `UAT-SUITE-ORDINARY-QUERY-METADATA` |

## 目标

未过全库清单的身份不再在工具清单里看到 `entity_details`、`sl_validate`、`discover_data`、`dictionary_search`。角色已授予时，直调在字段暴露入场和表名解析之前拒绝。未过全库清单时，这四个工具的拒绝正文（含未授予时的 `tool_forbidden`）不再贴可用连接或可用来源，并指向已授权的查数工具。已授权 source 上的查数主路径仍返回事实行。已通过全库清单的身份，以及 `explicit_table_required` 的既有正文，保持不动。

## 开工前置

- 终稿已于 2026-12-01 确权。开发授权已成立（2026-12-01 会话委托人明示「授权开工」）。第 1–6 步已完成；规模档 UAT **PASS**；2026-12-02 功能合同收口（S5）。
- 进入开发前先确认 `webui/config/data-qa-instructions.md` 的基线。2026-12-01 工作树里该文件有一份与本条无关的未提交 diff：查询顺序中删过「不要调用未出现在 tools/list 中的 discover_data／dictionary_search」一句，并改过问询预算与拉数投影两段。本条 D6 只改事实查数不得先调 `entity_details` 的命题。不得把那份 diff 当成已经完成本条，也不得在未对账时覆盖它。（实施记录：D6 只替换了「entity_details 用于实体画像」一句并补入四工具 tools/list 命题；上述无关 diff 原样保留。）
- 判定函数与拒绝码沿用 REQ-0142，不并行再写一套。拒绝正文需要判断是否过全库清单时，只调用 `acl.ts` 导出的 `hasFullInventoryAccessForIdentity`。
- 不改 P1-88 与 REQ-0142 的已 PASS 跑次文件。获开发授权后，只在本条实现分支更新受影响的单测。新句子在本条 S5 收口时替代旧句。
- 进入实现前补齐本套件的 `cases.md` 与 `fixtures.md`。定稿不补这两份。

## 实施顺序

授权之后才执行。每步先有失败测试，再改实现。

1. `allowedToolNames()`：未过 `hasFullInventoryAccess` 时从清单去掉 `entity_details` 与 `sl_validate`。`discover_data` 与 `dictionary_search` 保持 REQ-0142 已有隐藏，单测只作回归。同文件导出 `hasFullInventoryAccessForIdentity(identity)`，内部只调用现有 `hasFullInventoryAccess`。新增隐藏的单测必须包含：表范围不全、最终行权限不是不限制、字段暴露不是 OPEN 或有裁剪；至少一个角色名像管理员；一个角色显式授予 `sl_validate` 但未过全库清单。只读预设里本来没有 `sl_validate` 的用例不得当成 SC-01 通过。对应 SC-01。
2. `authorizeAndRewrite()`：角色已授予、且未过判定时，四个工具在 `admitToolsCallEntry` 与表名解析之前返回 `unscoped_metadata_requires_full_inventory`。入参含已点明的表和空 `columns`，并含已授予的 `sl_validate`。不得先返回 `field_exposure_unavailable`。角色未授予该工具时仍是 `tool_forbidden`，这个夹具不用于 SC-02。审计断言拒绝、未执行，且 `argsSummary` 仍有入参摘要。对应 SC-02 的拒绝半边。
3. `buildDenialRepairPayload()`：调用 `hasFullInventoryAccessForIdentity`，不在 `mcp-proxy.ts` 复制六条条件。`sl_validate` 纳入 `DENIAL_REPAIR_TOOLS`，或对四个工具的 `unscoped_metadata_requires_full_inventory` 与未过全库清单的 `tool_forbidden`／`tool_not_allowed` 统一进入该函数。只在「未过全库清单，且原因是上述拒绝码，且工具属于这四个」的分支，把模型可读正文改为 Spec 伪代码中的句子，并去掉「可用连接」「可用来源」以及连接名、source 名。零来源臂仍用现有 B15 `factualError`，但不得在它前面或后面拼「可用连接」。结构化字段保留 `connections`、`sources`、`nextTools`。不改 `explicit_table_required:<table>` 分支，也不改已通过全库清单时的 P1-88 正文。单测除 SC-02 的已授予身份外，再覆盖默认问答预设未授予 `entity_details`／`sl_validate` 时的 `tool_forbidden`：正文不含来源清单、连接清单和具体名字，且带 `nextTools`。获开发授权后，在实现分支把现行「可用来源出现恰好一次」的断言收窄到仍适用的分支。对应 SC-02、SC-07。
4. 通过全库清单的夹具：六条放行条件都为真时，`discover_data` 与按数据面规则可见的 `entity_details` 仍在清单里，直调都不被本条拒绝码拦住。放宽任何一条来凑这个结果，测试失败。demo 上构造不出时，跑次写 `BLOCKED`、未满足的条款号，INDEX 不得记 `PASS`。对应 SC-03。
5. 问数指引：`staticCoreRuleLines` 与 `data-qa-instructions.md` 写成 Spec D6 的同一命题，删掉事实查数可以先调 `entity_details` 的例外。单测同时断言两处。对应 SC-06。
6. 本机 Docker 全局规模档上用脚本化 MCP 客户端跑 OQM-R0、OQM-01、OQM-02、OQM-04。开跑前 `npm run uat:scale-baseline` 必须退出 0。身份至少 4 个不同 Agent、3 个不同正式角色，每个 Agent 使用自己的 Token。OQM-03 在规模档能构造全覆盖身份时同跑。每个用例留下客户端调用记录，并按同一会话对照服务端 `access_log`。脚本从拒绝响应的 `nextTools` 取 `lucy_read_source`，不写死与响应无关的工具名。OQM-01 未通过则整套不得记通过。lean 跑次不得写入 INDEX 作为 PASS。跑次写入 `runs/`，INDEX 只按证据改判定。

## 验收

对应 Spec 的 SC-01 至 SC-08，测试台为 OQM-R0 至 OQM-04。单测覆盖三类未过门禁、已授予的 `sl_validate`、空 `columns` 直调、拒绝顺序先于字段暴露入场、正文不含来源清单和连接名、零来源不拼「可用连接」、默认问答预设未授予时的 `tool_forbidden` 正文、`explicit_table_required` 正文仍在。规模档上的脚本客户端覆盖多 Agent、多角色、主路径有事实行、下一跳来自响应里的 `nextTools`，以及客户端记录与服务端访问日志一致。未跑完不得把套件写成通过。lean 上的结果不得写成通过。

## 完成定义

- 未过全库清单的身份的 `tools/list` 没有这四个工具；已授予的 `sl_validate` 同样不在。点了表且角色已授予的 `entity_details` 直调被拒绝且未执行，拒绝码不是 `field_exposure_unavailable`。
- 该分支的拒绝正文没有「可用来源」和「可用连接」，结构化名单里的名字不出现在正文里，并且在 `lucy_read_source` 已授权时把它放进 `nextTools`。默认问答预设未授予这两个工具时的 `tool_forbidden` 同样如此。
- `explicit_table_required` 的可用来源正文还在。已通过全库清单、仅未开放搜索工具的拒绝正文仍是 P1-88。
- 脚本客户端在已授权 source 上走完读源和查询并得到一行；该会话的工具清单和访问日志都没有这四个工具。故意直调 `entity_details` 之后，下一次调用是从该次响应 `nextTools` 取出的 `lucy_read_source`。客户端记录与服务端 `access_log` 的工具顺序、拒绝码一致。
- 跑次发生在全局规模档，至少 4 个 Agent、3 个正式角色。lean 不在完成定义里。
- 已通过全库清单的身份没有被本条额外拒绝。放宽六条不能使 SC-03 通过。
- 两份问数指引都写 D6 的命题，不再把 `entity_details` 写成事实查数前的列发现步骤。

## 风险

- 全库清单的第六条要求字段暴露为 OPEN 且无裁剪。规模档若本身不满足，OQM-03 会 `BLOCKED`。这不构成 SC-03 通过，也不许放宽判定，也不许改到 lean 上通过。
- lean 通过只说明小样本没坏。错题 `docs/lessons/2026-12-01-lean-uat-missed-scale-process-stall.md` 要求主路径收口带一档规模样本。本套件把 lean 记成 PASS，就是再犯这条。
- 只读预设不含 `sl_validate`。用这个预设跑隐藏断言会空转。夹具必须显式授予后再断言它消失。
- 旧会话可能缓存了隐藏前的工具清单。本条用直调拒绝兜住，不依赖客户端丢掉缓存。
- 正文不再列出来源之后，只读结构化字段的客户端仍能拿到 `sources`。只读文本的模型不会再被清单带向另一个元数据工具。
- 零来源臂今天会在 B15 之前拼「可用连接」。漏改这一行时 SC-07 失败。B15 的 `factualError` 句子本身不用改写。
- `hasFullInventoryAccess` 今天是 `acl.ts` 的模块私有函数。若在 `mcp-proxy.ts` 按六条条件重写一遍，会违反 D1。
- 默认问答预设不含 `entity_details` 与 `sl_validate`。只修已授予身份的 `unscoped` 正文时，这类直调仍走 `tool_forbidden` 并贴上可用来源。`entity_details` 今天已经在 `DENIAL_REPAIR_TOOLS` 里，会进入通用正文；`sl_validate` 今天不在该集合，一旦纳入而不收窄分支，会新开同一条泄漏。
- `data-qa-instructions.md` 的工作树 diff 不是本条改动。进入实现时若直接在脏文件上改 D6，会和预算、拉数投影等无关句子缠在一起。

## 浏览器验证

不适用：本条不改 WebUI 页面。验收入口是纯 MCP。
