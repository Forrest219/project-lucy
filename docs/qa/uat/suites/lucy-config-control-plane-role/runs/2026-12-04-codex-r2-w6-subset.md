# R2-W6：0161 正式身份与两工具联验分项

日期／执行人：2026-12-04／Codex。套件维持 **BLOCKED**。

候选 `project-lucy:r2-w6-final@sha256:c92566927737a704b4b2b979598e04659578e1a6d866c22c6eddbb837f82619e`，基线 `bfb2582c`＋R2 工作区，gitDirty=true；独立 `lucy-r2-w6` Docker lean WAL full-write 栈、2C/4Gi。正式 lucy_config Role 来自正式 demo 种子，Token 由隔离实例所有者通过真实 API 签发（修订候选 R1 签发、同实例同卷保留至最终候选），没有用夹具预埋 Token 冒充签发。

已执行：配置／问数独立身份；两工具公共 MCP 预览、提交、同键重放；启用表实际收窄及恢复；来源 YAML 修改、重导入恢复及 action=restore；原问数 Token 合法查询成交。仅对应 LCR-01／02／03／04／07／10 的已列子项，不关闭这些用例的全部分支。

实际资源、回执、进程身份、时延和原始证据统一见 [同候选 CDP 定向跑次](../../control-data-plane-decoupling/runs/2026-12-04-codex-r2-w6.md)。这是同候选原始证据的复用，不消费 CDP 套件 PASS 替代本套判定。

缺口：新卷／模板两路径完整独立验收、LCR-07A／B／C、AC11 正式配对、前台浏览器及分列计时仍未齐。浏览器宿主不可用，不能以 API 替代。没有把本套改 PASS，没有升 Spec 阶段。
