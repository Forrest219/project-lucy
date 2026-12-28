# REQ-0207 前台复核

2026-12-27，Chrome 159.0.8154.113，真实前台。合同路由 /connections、/admin/roles/:roleId。主视口 1920×1080，另查 1440×900、1280×800。各条只判列明的实测动作，跨候选不得合并为整套通过。

原始记录见 [E1–E18 前台动作、截图与 API 分列](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/browser/index.md)、[C5 权限复验](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/browser-c5/index.md)及[验收报告](../qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-integration.md)。首次证书失败、旧库保存 503、失焦模拟和低权截图保护误判均保留。

| 元素判定 | 实测窗口及范围 |
|---|---|
| E1：通过 | 数据库入口仍可见，手工或导入可选。C4 新建库 2832 ms，接口 2730 ms，读回两库运行可用 |
| E2：通过 | 连接空态与新建入口，307 ms，列表 25 ms |
| E3：通过 | 保留真实上传请求，解析中重复提交受阻。延迟窗口仅测状态 |
| E4：通过 | 拒绝不合法路径，保留草稿，82 ms，接口 27 ms |
| E5：通过 | 无匹配操作保留筛选并可清空，13 ms |
| E6：通过 | 操作号、版本、运行生效与待授权、角色入口，35 ms |
| E7：通过 | 部分导入及拒绝原因可见。C4 保护确认超时后重进缺原键续提。C5 [跨刷新复验](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/browser-c5-e7/index.md)通过，刷新未自动提交，明确续提后仅增加一个版本 |
| E8：通过 | 修正后保存、离线检查、正式试查、预览、发布，停用到独立确认后取消 |
| E9：通过 | 预览核对参数、字段、版本及影响。停用预览 319 ms，接口 252 ms |
| E10：通过 | 已存角色查看和选授，C5 所有者可见 3 项，运维方接口与页面均不披露明细 |
| E11：通过 | 未发布时无可授操作且保留数据库区域，244 ms，角色接口 34 ms |
| E12：通过 | 加载时保留选择并阻止重复提交，62 ms |
| E13：通过 | 超出合同日期范围后可更正，9 ms |
| E14：通过 | 筛选无命中不丢选项，5 ms |
| E15：通过 | 运行生效后刷新与失焦返回范围一致 |
| E16：通过 | 真实回执丢失、运行确认延迟与展示待刷新分开。拆分版本 79 等待 3250 ms，PATCH 3179 ms，同操作号恢复 |
| E17：通过 | 原动作组保存、预览撤权后取消、复制入口提示不含新授权且编辑器未出现。C5 [复制确认后重载与独立回读](https://github.com/Forrest219/project-lucy/blob/8076ffae50f446cb7b7c254df1947a20d7bf37b0/docs/qa/uat/suites/api-source-mcp/runs/2026-12-27-codex-artifacts/browser-c5-sc13/index.md)通过，副本无 API 权限，原角色保持 1 项。复制写入 243 ms，接口 151 ms |
| E18：通过 | 独立预览模式、版本、范围、约束和影响，收窄预览 817 ms，接口 360 ms |
