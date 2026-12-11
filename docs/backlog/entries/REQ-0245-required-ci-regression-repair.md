# REQ-0245：Required CI 历史回归修复

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文 |
| 稳定 ID | REQ-0245 |
| 类型 | 工程门禁修复 |
| 阶段 | S5 |
| 目标版本 | v0.41.1 |
| 授权边界 | 2026-12-11 委托人选择先修复历史 Required 失败，全部通过后发布；允许扩大本次修复范围，不绕过保护、不弱化门禁。 |

基线 v0.41.0 全量 WebUI 回归为19个文件37项失败；本次 PR 的 k8s-static 还暴露测试文件扫描边界及历史连接类型矩阵漂移。逐项判断产品缺陷、夹具过期或断言漂移，保留有效合同，不以删测、跳过或降低检查强度制造绿灯。

验收：main 的 spec-and-webui、docker-smoke、k8s-static、k8s-upgrade-gate 全部通过；新增运行行为修复配对有意义回归，若影响 WebUI 则追加真实前台浏览器与计时。实施与结果见 [补丁计划](../../plans/lucy-20261211-detail-patch-release-plan.md)。本条属于工程门禁出口，不新增独立功能 Spec。

## 发布闭口

最终 PR #72 的15项日常检查全部通过；整库797文件、9921项通过，保留既有1文件、5项跳过。合并提交 `7597e31a0d62c01178bbbbb567631e3f8c03eaa9` 的 [main 跑次48775124696](https://github.com/Forrest219/project-lucy/actions/runs/48775124696) 15项全部通过；同提交的 [tag 跑次48779053944](https://github.com/Forrest219/project-lucy/actions/runs/48779053944) 九项通用门禁全部通过。annotated tag 与 [正式 Release](https://github.com/Forrest219/project-lucy/releases/tag/v0.41.1) 已发布。Docker、前台计时、数据库冒烟及 CI 证据见测试台跑次与机器台账。客户制品链结果独立登记，不由 scoped Git 发布推导生产就绪。
