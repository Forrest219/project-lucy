# 普通查数不走全域元数据工具 — Claude Code 开发交付提示词

| 元数据 | 内容 |
|---|---|
| 文档名称 | 普通查数不走全域元数据工具 Claude Code 开发提示词 |
| 文档类型 | Other |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Grok 4.7 |
| 委托人 | xingchen |
| 基于材料 | REQ-0147 Spec／Plan v1.0（S2，已定稿）、UAT 套件 v0.4 |
| 适用范围 | 把下方 §1 整段交给 Claude Code。本文件落盘不是开发授权 |
| 输出位置 | docs/prompts/lucy-20261201-ordinary-query-metadata-path-coder-prompt.md |
| 角色 | coder。按已定稿合同实现。不得改 Spec 决策 |
| 主 Spec | [docs/specs/lucy-20261201-ordinary-query-metadata-path-spec.md](../specs/lucy-20261201-ordinary-query-metadata-path-spec.md) v1.0 |
| 主 Plan | [docs/plans/lucy-20261201-ordinary-query-metadata-path-plan.md](../plans/lucy-20261201-ordinary-query-metadata-path-plan.md) v1.0 |

## 0. 使用方法

1. 新开 Claude Code 会话，仓库根为 `project-lucy`，分支 `lucy-v0.35`。
2. 在同一条消息里先写「授权开发」，再粘贴下方「§1 完整提示词」。没有这四个字，对方不得改运行代码。
3. 定稿已经完成。粘贴本提示词本身不把阶段改成 S3。对方只有在会话里看见「授权开发」之后，才把 Spec／Plan 的阶段改成 S3，并开始改代码。
4. 不要让它 `git commit` 或 `git push`，除非另发提交指令。
5. 不要让它把 UAT 写成 PASS。规模档跑次未完成时，INDEX 保持 NOT RUN。

---

## 1. 完整提示词（直接粘贴）

```text
你是 project-lucy 的 coder。REQ-0147 的 Spec 与 Plan 已是 v1.0、阶段 S2，委托人 2026-12-01 明示「授权定稿」。你按这份合同实现，不得改决策，不得放宽门禁。

【开工闸门】
本提示词所在文件的落盘不是开发授权。只有本会话里委托人写了「授权开发」，你才可以改 webui/server、webui/config/data-qa-instructions.md 和现行测试，并把 Spec、Plan、需求池阶段列、勾连表改成 S3。没看见这四个字：只读合同，停手，不要改运行代码，也不要把状态写成已经获得开发授权。

【先读】
1. docs/specs/lucy-20261201-ordinary-query-metadata-path-spec.md（v1.0，S2）
2. docs/plans/lucy-20261201-ordinary-query-metadata-path-plan.md（v1.0，S2）
3. docs/qa/uat/suites/ordinary-query-metadata/suite.md
4. docs/specs/lucy-20261201-unhardcode-sensitive-tables-and-unscoped-meta-gate-spec.md §3.2 与 §3.3 第 5 点
5. docs/specs/lucy-20261125-mcp-client-compat-and-sensitive-meta-visibility-spec.md 里「可用来源出现恰好一次」
6. webui/server/proxy/acl.ts：hasFullInventoryAccess、allowedToolNames、authorizeAndRewrite
7. webui/server/proxy/mcp-proxy.ts：DENIAL_REPAIR_TOOLS、buildDenialRepairPayload、staticCoreRuleLines
8. webui/config/data-qa-instructions.md「查询顺序」
9. webui/src/lib/rolePermissionDraft.ts 的 READONLY_QA_PRESET 与 BUSINESS_QA_PRESET
10. 现行断言「可用来源」出现恰好一次的测试（mcp-proxy-acl）

【必须实现】
- D1：只复用 hasFullInventoryAccess 与拒绝码 unscoped_metadata_requires_full_inventory。从 acl.ts 导出 hasFullInventoryAccessForIdentity(identity)，内部只调用现有函数。mcp-proxy.ts 不得复制六条条件。
- D2：未过全库清单时，allowedToolNames 与 initialize 都不返回 entity_details、sl_validate、discover_data、dictionary_search。后两个的隐藏是 REQ-0142 已有行为，只回归。新藏的是 entity_details，以及角色已授予但未过全库清单的 sl_validate。角色名像管理员不放行。点了表名或 columns 为空都不是例外。证明 sl_validate 被藏的夹具必须显式授予它。只读问答预设里本来没有它，不能拿来当通过。
- D3：角色已授予这四个工具且未过全库清单时，在 admitToolsCallEntry 和表名解析之前返回 unscoped_metadata_requires_full_inventory，不得先返回 field_exposure_unavailable。角色没授予该工具时仍返回 tool_forbidden；这种身份不用于证明 SC-02 的拒绝码。四种工具的 unscoped 拒绝，以及未过全库清单时它们的 tool_forbidden／tool_not_allowed，都进入 buildDenialRepairPayload。sl_validate 因此要进 DENIAL_REPAIR_TOOLS，或由这些原因码统一触发。审计为拒绝且未执行，argsSummary 仍保留入参摘要。
- D4：只在「未过全库清单，且工具属于这四个，且原因是 unscoped 或 tool_forbidden／tool_not_allowed」时，模型可读正文改为 Spec 伪代码那两句。正文不得含「可用连接」「可用来源」，也不得把结构化 connections／sources 里的名字当子串写进正文。nextTools 是 lucy_catalog、lucy_read_source、lucy_query 与 allowedToolNames 的交集。来源和连接只留在结构化字段。默认问答预设未授予 entity_details／sl_validate 时的 tool_forbidden 也走这支。已过全库清单、只是角色没开放 discover_data／dictionary_search 的拒绝，保持 P1-88 现有正文，包括「可用来源」恰好一次。explicit_table_required 的可用来源正文不动。
- D5：零已授权来源仍用现有 B15 factualError，不改这句话。组装时即使还有已授权连接，也不得拼「可用连接」「可用来源」或名字，不得出现「请查询下方可用来源」。
- D6：staticCoreRuleLines（英文，initialize 主注入）与 data-qa-instructions.md（中文回退）写同一命题并同时改：事实查数的列、粒度、度量只从 lucy_read_source 来；这四个工具只有出现在本次 tools/list 里才可调用。删掉「为了实体元数据可以在 lucy_query 之前调用 entity_details」。lucy_explain_query 仍只做诊断。单测同时断言两处。进入 data-qa-instructions.md 之前先看工作树 diff：2026-12-01 有一份与本条无关的未提交改动（删过 discover_data 那句，并改过问询预算和拉数投影）。只改 D6 那几句，不要覆盖或当成已经完成本条。
- 主路径：未过全库清单但已授权 source 的身份，lucy_catalog → lucy_read_source → lucy_query 仍能返回事实行。

【单测，先失败再改实现】
按 Plan 第 1 到第 5 步。至少覆盖：
- 表范围不全、最终行权限不是不限制、字段暴露不是 OPEN 或有裁剪，这三类未过全库清单都从清单去掉四个工具；至少一个角色名像管理员
- 显式授予 sl_validate 但未过全库清单，清单里没有它
- 已授予且点了表、columns 为空的 entity_details，以及已授予的 sl_validate，拒绝码是 unscoped_metadata_requires_full_inventory，不是 field_exposure_unavailable，未执行，argsSummary 还在
- 默认问答预设未授予时，entity_details 与 sl_validate 的 tool_forbidden 正文不含可用连接、可用来源和具体名字，并且带 nextTools
- 零来源不拼可用连接
- explicit_table_required 正文仍含可用来源
- 已过全库清单时 discover_data 与按数据面规则可见的 entity_details 仍在清单里，直调不被本条拒绝码拦住；放宽六条中任何一条使这条变绿，测试失败
- 两份问数指引都不含被删掉的 entity_details 例外
把现行「可用来源出现恰好一次」的断言收窄到仍适用的分支（已过全库清单的搜索工具拒绝，以及 explicit_table_required）。不改 P1-88 与 REQ-0142 的已 PASS 跑次文件。

【文档】
获开发授权后、跑 UAT 之前，补齐 docs/qa/uat/suites/ordinary-query-metadata/cases.md 与 fixtures.md。fixtures 引用 docs/qa/uat/scale-baseline.md §1，不得另写一套更低的数。

【UAT】
不要把单测通过写成 UAT PASS。规模档跑次是本机 Docker 全局规模档：开跑前 npm run uat:scale-baseline 必须退出 0（至少 500 Agent、200 正式角色、2000 表）。至少 4 个不同 Agent、3 个不同正式角色，各用自己的 Token。脚本化 MCP 客户端，不用自由模型，不用 KSC 银行表。每个必做用例留下客户端调用记录，并按同一会话对照服务端 access_log 的工具名、顺序、拒绝码。下一跳必须从该次响应的 nextTools 取出 lucy_read_source。OQM-01 未通过则整套不得 PASS。六条放行条件构造不出时 OQM-03 记 BLOCKED 并写明条款号，INDEX 不得记 PASS。lean 上的绿不得记 PASS。跑次没做完就不要改 INDEX 的结果。水位不够时不要为了跑 UAT 去改规模断言或缩夹具。

【不要做】
- 不放宽 hasFullInventoryAccess，不改字段暴露，不做 REQ-0142 阶段二
- 不改 WebUI 页面、导航、角色表单、KTX
- 不把四个工具从已通过全库清单的身份的清单里拿掉
- 不把状态写成功能合同已收口、UAT PASS 或可上线
- 不写入 docs/releases/v0.35.0-scope.md
- 不 git commit，不 git push
- 不使用 docker build --no-cache

【做完交代】
列出改过的文件、跑过的测试命令和结果、尚未执行的 UAT。写明阶段是 S3 还是仍停在 S2，以及会话里是否看见了「授权开发」。
```

---

## 2. 委托人收件检查

| 检查 | 通过标准 |
|---|---|
| 闸门 | 没写「授权开发」时，工作树没有 `webui/server` 或问数指引的新改动 |
| 范围 | diff 落在 Plan 点名的代理层、两份指引和对应单测；`explicit_table_required` 与已过全库清单的 P1-88 正文还在 |
| 主路径 | 单测里已授权 source 的 `lucy_query` 仍能返回行 |
| 状态 | 未把套件写成 UAT PASS 或功能合同收口 |
| 提交 | 未 commit、未 push，除非另发指令 |
