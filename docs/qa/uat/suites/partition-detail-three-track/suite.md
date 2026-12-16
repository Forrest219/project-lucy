# UAT-SUITE-PARTITION-DETAIL-THREE-TRACK

| 项 | 内容 |
|---|---|
| 需求 | [REQ-0255](../../../../backlog/entries/REQ-0255-plain-detail-source-routing.md) · [REQ-0256](../../../../backlog/entries/REQ-0256-partition-detail-authoring-compatibility.md) |
| 合同 | [原始明细来源路由](../../../../specs/lucy-20261212-plain-detail-source-routing-spec.md) · [配置作者兼容](../../../../specs/lucy-20261212-partition-detail-authoring-compatibility-spec.md) |
| 编排 | [三线总Plan](../../../../plans/lucy-20261212-partition-detail-three-track-remediation-plan.md) |
| 判定 | **PASS WITH GAP**；Q08／Q13／FE-09 保留重复与 NULL，API-15 35 列保留字明细可执行，API-20 16 列明细与取全首页取得；4 来源（admin_vip／tblu 历史 DDL、finance／marketingapi unknown）、四视图发布、完整取全与真实作者消费为 gap；见[当前 S5 跑次](runs/2026-12-13-s5-rebuild/report.md) |
| 验收面 | Docker lean，纯MCP／正式管理API；作者宿主生成与目标身份消费分列；不主张现有WebUI页面已验 |
| 夹具 | [fixtures](fixtures.md)，复用named volume，未知物理类型/资格不伪造 |
| 性能 | `mip exempt`。2026-12-13 委托人确认本次产品路由与作者兼容复验不强制 MIP，不主张性能通过。完整 [UAT-MIP](../mcp-inquiry-performance/suite.md) 归版本候选。 |

## 执行顺序

先固定原路由和运维／数据条件，准备后C0；C1仅规范语义，C2仅新版Skill，代码对照只换候选镜像。统一升级后先5–10分钟Day-0验证Q08/Q13/FE09 actual/API15；核心通过再跑原47＋20及本套件SC。每轮绑定镜像/配置/角色/来源/数据指纹及独立真值。

## 用例与证据

[用例](cases.md)。原47题及20横向验收继续以[发布checklist](../../../../releases/v0.42.0-hezhou-regression-checklist.md)为准，不因新Spec分母而减少。原[Hive历史跑次](../hive-partition-upgrade/runs/2026-12-12-v042-three-batch/report.md)保持FAIL；本套件未来跑次另建runs，不覆盖旧证据。

代码CR、脚本退出0、生成文件和metadata可读均不是运行UAT。若实际使用WebUI上传验证其页面行为，必须补真实前台浏览器＋页面/API分列计时；纯MCP／API臂不据此主张页面通过。
