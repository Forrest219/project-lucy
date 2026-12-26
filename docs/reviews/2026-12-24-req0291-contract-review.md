# REQ-0291 合同评审 · 查询过滤字段

2026-12-24 · [独立 Spec](../specs/lucy-20261224-query-filter-field-validation-spec.md) · [Plan](../plans/lucy-20261224-query-filter-field-validation-plan.md) · [联合设计](../plans/lucy-20261220-req0291-0279-0284-unified-validation-envelope-plan.md) · [授权时间线](2026-12-24-req0291-authorization-history.md) · [历史证据](../qa/uat/suites/query-filter-field-validation/evidence.md)

## 第三批执行与复验 · 2026-12-24

SC-01～06 已复验。只按唯一可见来源判定，跨连接同名列、受限行域、真实下发和审计均已对照。详见[本次跑次](../qa/uat/suites/query-filter-field-validation/runs/2026-12-24-codex-lean/report.md)。S5，功能合同已收口。仅收口过滤字段合同，部署指导与上游诊断另核。本次没有追认历史授权或回改旧跑次。下方第二批及第一批保留当时结论，现值以 Spec 头部为准。

## 第二批终稿确权与授权登记 · 2026-12-24

委托人已按[两项独立答复](2026-12-24-req0291-authorization-history.md)明示确权并授权后续补缺。第一批所列设计选择已裁定。采用委托人确权路径，未将本次文档自审登记为独立终审。

**S2**。支持的度量保持原校验链，仅在来源唯一可见、字段含义可确定时作本层拦截。同名或信息不足时交原解析与权限链，不合并跨连接字段推断，不以本地放行承诺下游一定可执行。SC-01～06 以 v0.2 为准。

**仍须复验**。[当前候选聚合](https://github.com/Forrest219/project-lucy/blob/70c4ddc1/webui/server/proxy/query-guardrails.ts#L633-L663)仅排除空候选，随后合并多来源字段，未在该处强制唯一。需验证上层消歧、同名跨连接、隐藏来源和限定名纠正。保留受限身份、真实下发和审计落库验证，不据静态风险宣告运行失败。

**S3 与交付**。开发授权已获得，仅限本合同后续补缺与复验。已有实现 #175 合入，阶段 S4.1。按[测试用例](../qa/uat/suites/query-filter-field-validation/cases.md)核验，本批仅登记。原授权材料缺口及历史结果保留。

## 第一批评审原结论 · 仅作历史对照（`b48e3f44`）

**保留 S1，需裁定兼容范围并补证。** 本次对 `70c4ddc1` 做静态复核。独立草案与本记录同批形成，本记录不充当独立终审。未新增 UAT 结论。

| 出口 | 已核对的行为 | 差异与处置建议 |
|---|---|---|
| SC-01～03 | [校验分支](https://github.com/Forrest219/project-lucy/blob/70c4ddc1/webui/server/proxy/query-guardrails.ts#L612-L698) 遍历叶子，给出 segment 专用提示或查列建议。[单测](https://github.com/Forrest219/project-lucy/blob/70c4ddc1/webui/server/__tests__/query-filter-field-validation.test.ts#L73-L175) 包含正反例及嵌套条件 | 支持已有错误归因。现场管理员的 segments 对照不能代替受限身份合法列对照 |
| SC-04 | 先按 grant 筛可见来源，再聚合匹配来源的字段。无 grant、来源无法识别时跳过该局部判断 | 需验证同名跨连接、隐藏字段、`scoped` 与强制过滤，分别观察可见提示、实际注入和结果集。跳过局部判断不证明全链路放行或越权 |
| SC-05 | [代理分派](https://github.com/Forrest219/project-lucy/blob/70c4ddc1/webui/server/proxy/mcp-proxy.ts#L13302-L13320)、[未执行标记](https://github.com/Forrest219/project-lucy/blob/70c4ddc1/webui/server/proxy/mcp-proxy.ts#L9513-L9532)和[分类注册](https://github.com/Forrest219/project-lucy/blob/70c4ddc1/webui/server/proxy/audit-classification.ts#L478-L479)均有对应实现 | 响应与代码不能代替落库证明。按请求核验上游计数、未执行和错误分类，另用真实上游失败作对照 |
| SC-06 | [实现](https://github.com/Forrest219/project-lucy/blob/70c4ddc1/webui/server/proxy/query-guardrails.ts#L654-L690) 先允许列或度量，再查 segment。无已知列时避免猜测。[单测](https://github.com/Forrest219/project-lucy/blob/70c4ddc1/webui/server/__tests__/query-filter-field-validation.test.ts#L124-L144) 明确允许度量 | **待裁定**。联合设计只写列及支持的维度。建议按可执行形态列出度量正反例，明确同名优先级和来源歧义处理，再冻结合同。不得直接收紧现有合法路径 |

[原需求](../backlog/entries/REQ-0291-query-filter-field-validation-and-segment-misuse.md)另提及生成 SQL、上游错误码和部署指令缺失。已拦截的请求没有执行 SQL。已下发故障的诊断及指令加载问题仍需明确归属，本批未找到足以关闭两项的证据。
