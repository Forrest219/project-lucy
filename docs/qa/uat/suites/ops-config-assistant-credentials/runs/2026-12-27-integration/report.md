# REQ-0178 · 受托只读工程验证

2026-12-27（上海时间） · [候选与主审裁决](../../../../../reviews/2026-12-27-ops-s5-integration.md) · [套件](../../suite.md)

[两项共用的 18 项实测](../../../ops-config-assistant-access-governance/runs/2026-12-27-integration/mcp.json)。本项涉及 gov_agent_read、gov_token_read 和兼容别名。

先由所有者为独立助手配工具授权，未委托前调用拒绝。所有者通过正式 API 为同一无绑定助手分别预演和确认角色、业务身份两组范围。经 Public MCP 在同一会话直调规范名和别名，授权对象成功，范围外拒绝。两组并存时再查角色成功，撤回角色组后，身份组仍可用。撤回第二组后原调用拒绝。响应检查排除凭据原文、完整散列与写计划。本次结束吊销测试钥匙。拒绝码和毫秒数逐次分列，两个需求共享同一组结果。

正式套件未执行。缺少助手绑定与凭据全生命周期、单轨幂等、接收人私有交付与丢回包。不能据此开放 MCP 代写或宣称整套助手已交付。

代号冻结修正后，[同一组 18 项复测](../../../ops-config-assistant-access-governance/runs/2026-12-27-integration/mcp-neutral.json) 全部符合预期。镜像 sha256:c99c415d5af06fee7e68f05eb727affddc9823f1616f08c2953c70ff83b6b8c4。列表继续只发布 gov_ 规范名，直调别名改用 ops_ 前缀。早一版 mcp.json 仅作历史记录。

角色页修正后镜像 sha256:f35a253aaf7c07ad7151deecf3fb85eab5c113f1fb995402ccdc31578be6ac5d 上，[相同 18 项再次核验](../../../ops-config-assistant-access-governance/runs/2026-12-27-integration/mcp-final.json) 符合预期。前台 Chrome 新建角色，进入「允许的 MCP 工具」。首个脚本按文本定位方式超时，改用分页控件定位。dc86244e 镜像显示了四个不应出现在普通授权区的别名。修正后页面可用 180 ms，切到工具页并显示普通查询候选 59 ms，工具 API 13 ms。接口仍含四个控制面别名，普通授权列表显示 0 个，仍显示 lucy_query。未保存角色。
