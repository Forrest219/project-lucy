# UAT-OQM 夹具

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-OQM 夹具 |
| 文档类型 | Other |
| 版本 | v0.1 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Claude (kscc) |
| 基于材料 | [Suite](suite.md) v0.4；[全局规模基线](../../scale-baseline.md) §1 |
| 适用范围 | REQ-0147 规模档 UAT 造数与环境前置 |

## 环境档位

- 本机 Docker **全局规模档**（`npm run demo:upgrade:scale` 或 `uat:scale-baseline:ensure`）。规模下限**只引用** [scale-baseline.md §1](../../scale-baseline.md)：至少 500 Agent、200 正式角色、2000 表、300 Wiki、100 Skill；本文件不另写一套数，任何维度不得降低。
- 开跑前置：`npm run uat:scale-baseline` 退出 0；水位不足记 `BLOCKED`，不得缩夹具凑绿。
- **lean 不得主张本套件 PASS**（错题 `docs/lessons/2026-12-01-lean-uat-missed-scale-process-stall.md`）。
- 纯 MCP：脚本化客户端直连 MCP Proxy（默认 `http://127.0.0.1:57881`），不用自由模型。

## 身份夹具

| 身份 | 用途 | 关键属性 |
|---|---|---|
| OQM-ADM-LIKE | OQM-01／02 | 角色名像管理员（如 `*_admin` 命名），显式授予 `entity_details`、`sl_validate`、`discover_data`、`dictionary_search`，但表范围未覆盖全部已启用表（未过全库清单） |
| OQM-ROW-SCOPED | OQM-01 | 正式角色带 scoped 行策略（最终行权限不是不限制），四个工具全部授予 |
| OQM-EXPOSURE-BLOCK | OQM-01／02 | 连接与表全覆盖，但实例字段暴露非 OPEN 或存在裁剪（§3.2 条件 6 不成立） |
| OQM-FULL | OQM-03 | 满足 REQ-0142 §3.2 全部六条放行条件的独立 Agent ＋ 独立正式角色；`dictionary_search` 可不授予（用于验证 P1-88 正文保持） |
| OQM-PRESET | OQM-02 | 默认问答预设（未授予 `entity_details`／`sl_validate`）直调走 `tool_forbidden` |
| OQM-ZERO-SOURCE | OQM-02／SC-07 | 零已授权来源；另一变体保留已授权连接但零来源 |

- 身份分布：至少 4 个不同 Agent、3 个不同正式角色；每个 Agent 使用自己的 Token，跑次只记 Token 标签不记原文。
- 单测夹具（`mcp-proxy-acl`）另含表范围不全／行权限 scoped／字段暴露 DRAINING 三类身份与显式授予 `sl_validate` 的管理员样身份；跑次引用，不在规模档重复造。

## 数据夹具

- 查数主路径使用规模档已有的业务种子来源（superstore 业务表），不使用 KSC 银行表（无银行账号、户名、生产金额）。
- 敏感前缀按实例 `access.yaml` 实际配置；OQM-03 的全覆盖身份必须显式逐表授权敏感前缀命中的表（通配不豁免 §3.2 条件 4）。
- 每个 Agent 的可见 source 至少一条可用于 `lucy_read_source` → `lucy_query` 返回事实行。

## 证据要求

- 每个必做用例保留客户端调用记录（工具名、顺序、参数摘要、响应 `nextTools`）与同一会话服务端 `access_log`（工具名、顺序、拒绝码、未执行标记）；两侧对不上即失败。
- 跑次写入本目录 `runs/`，INDEX 只按证据改判定；登记不等于执行。
