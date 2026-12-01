# UAT-OQM 用例

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-OQM 用例 |
| 文档类型 | Test Report |
| 版本 | v0.1 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Claude (kscc) |
| 委托人 | xingchen |
| 基于材料 | [Suite](suite.md) v0.4；[Spec](../../../specs/lucy-20261201-ordinary-query-metadata-path-spec.md) v1.0 SC-01 至 SC-08；[Plan](../../../plans/lucy-20261201-ordinary-query-metadata-path-plan.md) v1.0 |
| 适用范围 | REQ-0147 规模档 UAT 执行判定 |

## OQM-R0 环境与身份（对应 suite 环境）

1. 在本机 Docker 全局规模档执行 `npm run uat:scale-baseline`，退出码必须为 0。
2. 跑次记录 Agent、正式角色、表的实测计数与 `gitSha`。
3. 列出至少 4 个不同 Agent、3 个不同正式角色及各自 Token 标签（不写 Token 原文）；每个 Agent 使用自己的 Token，不得一个 Token 轮换冒充。
4. 确认夹具不含 KSC 银行表（无银行账号、户名、生产金额）。

通过：基线退出码 0，身份与计数落进跑次。水位不足或跑在 lean 记 `BLOCKED`，不得开跑后改记通过。

## OQM-01 四工具从清单消失（SC-01、SC-06）

1. 未过全库清单的身份（跑次写明未满足的是表范围、行权限、字段暴露中的哪一条；至少一个角色名像管理员）同时发 `initialize` 与 `tools/list`。
2. 断言四个工具名都不在任何一种响应可见工具里；该身份若被授予 `sl_validate`，清单里同样没有它。
3. 引用单测：另外两类未过门禁（表范围不全、行权限非不限制、字段暴露非 OPEN）与「显式授予 `sl_validate`」的证据来自 `mcp-proxy-acl` 单测，不得只写「预设里本就没有该工具」。
4. 核对 `staticCoreRuleLines` 与 `data-qa-instructions.md` 两份指引都写 REQ-0147 D6 命题、都不含被删的 `entity_details` 取数前例外（SC-06，引用对应单测）。

通过：两路可见工具都没有四个名字，指引两处同命题。客户端 `tools/list` 与同一会话服务端记录一致。本用例未通过时整套不得记 `PASS`。

## OQM-02 直调拒绝与下一跳（SC-02、SC-05、SC-07）

1. 角色已授予四个工具、未过全库清单的身份直调 `entity_details`（点明已授权表且 `columns` 为空）→ 拒绝码 `unscoped_metadata_requires_full_inventory`，不是 `field_exposure_unavailable`，未执行。
2. 同身份直调已授予的 `sl_validate` → 同拒绝码并带修复载荷；规模档身份未授予时引用覆盖该路径的单测。
3. 正文含四个工具名、「不影响已授权数据源查询」与 `nextTools` 序列；不含「可用连接」「可用来源」，结构化 `connections`／`sources` 里的名字不作为子串出现在正文。
4. 脚本从该次响应的 `nextTools` 取出 `lucy_read_source` 再调用并成功；响应里没有它则失败。不得写死与响应无关的工具名。
5. 零已授权来源身份（即使仍有已授权连接）的正文走 B15 `factualError`，无「可用连接」「可用来源」「请查询下方可用来源」。
6. 默认问答预设未授予 `entity_details`／`sl_validate` 的 `tool_forbidden` 正文由单测覆盖，跑次引用该单测。
7. 同一会话对照服务端 `access_log`：工具顺序、拒绝码、未执行一致。

## OQM-03 全库清单放行臂（SC-03）

1. 构造满足 REQ-0142 §3.2 全部六条放行条件的独立 Agent ＋ 独立正式角色。
2. 该身份 `tools/list` 仍含 `discover_data`，并按数据面规则含 `entity_details`；二者各一次直调都不被 `unscoped_metadata_requires_full_inventory` 拦住。
3. 规模档构造不出六条全真时记 `BLOCKED` 并写明未满足的条款号；不得改判定函数，不得改到 lean 记通过，INDEX 不得记 `PASS`。
4. 放宽六条中任何一条使本臂通过即整套失败；客户端直调与服务端拒绝码对照。

## OQM-04 主路径仍可用（SC-04、SC-08）

1. 同一会话先断言 `tools/list` 不含四个隐藏工具，再按清单完成 `lucy_catalog` → `lucy_read_source` → `lucy_query`，已授权 source 至少返回一行事实数据。
2. 该会话 `access_log` 没有四个隐藏工具，且与客户端调用顺序一致。
3. OQM-02 的拒绝之后，同一身份对已授权 source 的 `lucy_query` 仍返回事实行（门禁没有把主路径锁死）。
4. OQM-01 未通过时，本用例即使日志为空也不得使整套通过。
