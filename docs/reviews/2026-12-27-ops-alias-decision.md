# 配置助手调用名裁定

12 月 27 日委托人明确裁定，按 REQ-0260 冻结规则处理尚未在主干发布的四个提案。规范名不变，未发布的候选旧名不予注册，不扩展冻结基线。已发布的其他工具兼容行为不在本次变更范围。

| 规范名 | 允许的调用别名 | 未发布、禁止注册 |
|---|---|---|
| gov_semantic_publish | ops_semantic_publish | lucy_ops_semantic_publish |
| gov_role_apply | ops_role_apply | lucy_ops_role_apply |
| gov_row_policy_apply | ops_row_policy_apply | lucy_ops_row_policy_apply |
| gov_token_apply | ops_token_issue | lucy_ops_token_issue |

登记表、授权归一化、委托、助手模板、维护资料与验证调用同步。语义发布的预演与提交共用操作命名空间。前序报告和旧镜像保留其当时取值，不对历史 JSON 做字符串替换。新候选复核以实际调用为准。
