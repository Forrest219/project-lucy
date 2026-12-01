# UAT-SUITE-ORDINARY-QUERY-METADATA 普通查数不走全域元数据工具

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-ORDINARY-QUERY-METADATA |
| 文档类型 | Test Report |
| 版本 | v0.4 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Grok 4.7 |
| Suite ID | `UAT-SUITE-ORDINARY-QUERY-METADATA` |
| 总账 | REQ-0147 |
| 关联 | [Spec](../../../../specs/lucy-20261201-ordinary-query-metadata-path-spec.md) · [Plan](../../../../plans/lucy-20261201-ordinary-query-metadata-path-plan.md) |
| 环境 | 本机 Docker **全局规模档**（[`scale-baseline.md`](../../scale-baseline.md) §1：至少 500 Agent、200 正式角色、2000 表）。开跑前 `npm run uat:scale-baseline` 退出 0。纯 MCP，脚本化客户端，不用自由模型。至少 4 个不同 Agent、3 个不同正式角色，各用自己的 Token。每个必做用例交叉核对客户端调用记录与服务端 `access_log`。不使用 KSC 银行表。**lean 不得主张 PASS**（错题 [lean UAT 放过规模故障](../../../../lessons/2026-12-01-lean-uat-missed-scale-process-stall.md)）。通过全库清单的臂必须真实满足 REQ-0142 的六条放行条件。`cases.md` 与 `fixtures.md` 在进入实现前补齐 |
| 测试台 | [INDEX](../../INDEX.md)。[2026-12-01-kscc-oqm-r0-04](runs/2026-12-01-kscc-oqm-r0-04.md) |
| 结果 | **PASS**（OQM-R0～04 全通过，规模档；OQM-01 通过。开发台 **S3**。≠ 功能合同收口；≠ 可上线） |

## 判定

- OQM-01 未通过时，整套不得记 `PASS`。
- 只隐藏 `discover_data`，清单里仍有 `entity_details` 或已授予的 `sl_validate`，失败。
- 用只读预设里本来就没有的 `sl_validate` 主张「已经隐藏」，失败。
- 拒绝正文含「可用来源」或「可用连接」，或把结构化字段中的连接名、source 名写进正文，失败。
- 直调的下一次调用不是从该次响应 `nextTools` 取出的 `lucy_read_source`，失败。
- 已授权 source 上没有事实行，失败。
- 为了让全覆盖臂通过而放宽 `hasFullInventoryAccess` 的任何一条，失败。
- 全覆盖臂构造不出时记 `BLOCKED` 并写明条款号。`BLOCKED` 不得在 INDEX 记成 `PASS`。
- 用自由模型的一次偶然路径代替脚本客户端，失败。
- 默认问答预设未授予 `entity_details`／`sl_validate` 时，直调得到 `tool_forbidden`，正文仍含「可用来源」或「可用连接」或具体名字，失败。该证据是单测；跑次必须引用它。它不代替已授予身份的 `unscoped_metadata_requires_full_inventory`。
- 改掉 `explicit_table_required` 的可用来源正文，或把已通过全库清单的搜索工具拒绝写成「四个工具都不会成功」，失败。
- 登记不等于执行。P1-88 与 REQ-0142 的已有 PASS 不在本套件里改写。
- 水位未达规模档、跑在 lean、或把 lean 绿记成 PASS，失败。
- 少于 4 个 Agent 或少于 3 个正式角色，或用同一个 Token 轮换冒充多个 Agent，失败。
- 必做用例只有客户端记录或只有服务端日志，或两侧的工具名、顺序、拒绝码对不上，失败。

## 必做用例

| 用例 | 对应 | 所需证据 |
|---|---|---|
| OQM-R0 | 环境 | `npm run uat:scale-baseline` 退出 0，跑次写明 Agent、正式角色、表的计数和 `gitSha`。列出至少 4 个 Agent、3 个正式角色及各自 Token 标签（不写 Token 原文）。无银行账号、户名或生产金额。lean 或水位不足记 `BLOCKED`，不得开跑后改记通过 |
| OQM-01 | SC-01、SC-06 | 未过全库清单的身份同时看 `tools/list` 与 `initialize`，四个工具都不在。跑次写明该身份未满足的是表范围、行权限、字段暴露中的哪一条；角色名像管理员。身份若被授予 `sl_validate`，清单里也不得有它。指引正文符合 SC-06。单测里的另外两类未过门禁与「显式授予 `sl_validate`」须在跑次中引用，不能只写预设里本就没有该工具。写明 Agent 与正式角色。客户端 `tools/list` 与同一会话服务端记录一致 |
| OQM-02 | SC-02、SC-05、SC-07 | 角色已授予工具。点明已授权表且 `columns` 为空的 `entity_details` 被拒绝、未执行，拒绝码是 `unscoped_metadata_requires_full_inventory`。已授予的 `sl_validate` 同样拒绝并带修复载荷；规模档身份未授予时，跑次必须引用做到了这一点的单测，否则本用例失败。正文含四个工具名和 `nextTools`，不含来源清单、连接清单和具体名字。脚本从该次响应的 `nextTools` 取出 `lucy_read_source` 再调用并成功。零来源身份的正文走 B15，即使仍有已授权连接，也没有「可用连接」或「请查询下方可用来源」。默认问答预设的 `tool_forbidden` 正文由单测覆盖，跑次引用该单测。客户端记录与同一会话 `access_log` 的工具顺序、拒绝码、未执行一致 |
| OQM-03 | SC-03 | 六条放行条件都为真的身份仍看得到 `discover_data`，并按数据面规则看得到 `entity_details`。二者直调都不被 `unscoped_metadata_requires_full_inventory` 拦住。该身份是独立 Agent 和独立正式角色。构造不出时记 `BLOCKED`，写明未满足的条款号，不得记通过，不得改到 lean。放宽判定函数使本臂通过，整套失败。客户端直调与服务端拒绝码对照 |
| OQM-04 | SC-04、SC-08 | 同一会话先断言 `tools/list` 不含四个隐藏工具，再按清单完成 `lucy_read_source` 与 `lucy_query`，已授权 source 至少一行。该会话 `access_log` 没有四个隐藏工具，且与客户端调用顺序一致。SC-02 的拒绝不使随后的 `lucy_query` 失败。OQM-01 未通过时，本用例即使日志为空也不得使整套通过 |

## 跑次

[2026-12-01-kscc-oqm-r0-04](runs/2026-12-01-kscc-oqm-r0-04.md)：OQM-R0～04 全 PASS（本机 Docker 全局规模档，gitSha `68f79243`／dirty；5 Agent／4 正式角色各用 Token；客户端记录与服务端 access_log 三态对照）。
