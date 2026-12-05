# 角色选择器翻页拉齐 — Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | 角色选择器翻页拉齐 Plan |
| 文档类型 | Plan |
| 版本 | v1.1 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Auto |
| 委托人 | xingchen |
| 基于材料 | [Spec](../specs/lucy-20261202-admin-role-picker-paginate-all-spec.md) v1.2 · [评审](../reviews/2026-12-02-req0163-spec-code-review.md) |
| 适用范围 | 已获开发授权延续（「批准继续」）。按配对 Spec 实施。不代表可上线 |
| 输出位置 | docs/plans/lucy-20261202-admin-role-picker-paginate-all-plan.md |
| 稳定 ID | REQ-0163 |
| 状态 | **S5.func｜Plan v1.1，配对 Spec v1.2，功能合同已收口（2026-12-02）**。SC-01–SC-07 全部通过，见[收口记录](../reviews/2026-12-02-req0163-s5-closure-record.md) |
| 授权边界 | 随 Spec「修正」「批准继续」；不授权出包／上线 |
| 验收 | SC-01–SC-07；浏览器验证节见下 |

## 目标

让 Agent／Wiki／Skill 角色选择器在 REQ-0145 分页后仍拉齐正式 Role，消除假「已失效」。

## 开工前置

- 委托人已授权按评审意见修正。
- Day-0 开跑前确认 Docker demo 为规模档，`npm run uat:scale-baseline` 通过，并准备后页健康角色、真缺失绑定和正式但无效的角色夹具。

## 实现要点

1. `webui/server/admin/roles.ts` 复用现有快照版本，显式请求时回传，并在角色 API 回归中核对默认名册响应和跨页版本。
2. `adminGovernanceListQueries.ts` 验证同版本、页码、总数、页长和唯一 ID。失败时清除部分结果并从首页重读一次，仍不一致则返回可重试错误。
3. `AgentDetail.tsx` 按修改字段应用角色校验。`AgentList.tsx` 让新建弹窗持有共享查询，错误时原位重试，保留填好的草稿。补组件回归并同步既有 URL mock。
4. 同步需求台、开发台和测试台指针。用隔离的干净检出复跑相关测试和文档门禁。Docker 规模档可用后执行 Day-0，并回填跑次。

## 验收

- 自动化覆盖同总数换版、提前空页、重复 ID、取消、旧单页响应、普通资料写入和新建草稿重试。角色名册仍返回首屏 50 行。
- [Day-0 套件](../qa/uat/suites/admin-role-picker-paginate-all/suite.md) 对应 SC-01–SC-07。

## 完成定义

- 干净检出相关自动化通过，本条对文档门禁无新增违规。
- SC-01–SC-07 在 Docker 规模档真实前台浏览器全部通过，页面与接口耗时分列，测试台登记跑次。

## 风险

- 角色目录变动时最多多扫描一次。持续变动时给出可重试错误，普通资料保存仍可用。
- 如需回退，先确认已知的后页角色误判风险，并成套回退读取方和服务端版本字段。

## 浏览器验证

- 路由：/admin/agents/:userId、/admin/agents
- 视口：1440×900
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12
- 证据：docs/reviews/2026-12-02-req0163-spec-code-review.md
