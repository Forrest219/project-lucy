# REQ-0270 · Hive 原始明细交错复测

2026-12-14，现有 lucy_hezhou MCP 只读现场抽查，未启用本机夹具或卷。结果为 FAIL（4 次中 1 次执行不可用）。仅记录症状，不替代套件全跑。现场版本、角色与 FDE 的等价性、各次策略版本及并发负载均未核实。

`lucy_read_source` 返回四列来源粒度 dt、platform、app_version、uid2_type。两种投影在实查前各做一次 `lucy_explain_query`，均为 governed_overlay、wouldDeny=false。以下串行执行 `lucy_query`，固定 hive-jd、app_user_tail_behavior_i_d、dt eq 2026-11-03、limit 5，无度量。所有字段均以表名限定。A 只取 dt，B 取 dt、platform、app_version、uid2_type、start_pv。

| 顺序 | 投影 | MCP 客户端耗时 ms | 结果 |
|---|---|---:|---|
| 1 | A | 15359 | 5 行，lucy_doris_raw_detail |
| 2 | B | 12876 | 5 行，lucy_doris_raw_detail |
| 3 | A | 23640 | Raw detail execution is unavailable. This request has not completed; retry after the source is ready. |
| 4 | B | 11647 | 5 行，lucy_doris_raw_detail |

失败文本未见追踪号。耗时含 MCP 往返，无法拆出上游读取时间。未保存结果行或 SQL。相同请求有成有败，无法据此确定投影是原因或判定超时。
