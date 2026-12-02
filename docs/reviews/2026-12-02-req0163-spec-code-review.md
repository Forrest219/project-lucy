# REQ-0163 Spec 套件与代码评审

2026-12-02 初审。范围为 `45fa18b2` 及当时工作树中 REQ-0163 的跟进改动，含 Spec v1.1、Plan v1.0、Day-0 套件、台账与前端实现。初审结论为退回修订，当时开发台处于 S3，测试台为 NOT RUN。 [Spec](../specs/lucy-20261202-admin-role-picker-paginate-all-spec.md) · [Plan](../plans/lucy-20261202-admin-role-picker-paginate-all-plan.md) · [Day-0 套件](../qa/uat/suites/admin-role-picker-paginate-all/suite.md) · [测试台](../qa/uat/INDEX.md)

## Spec 套件

| 优先级 | 审查项 | 意见 |
|---|---|---|
| P1 | 全集判定 | 伪代码在读到空页时直接返回，D1 用总数推导页数。跨页变更时，即使去重后的数量等于 `total`，角色集合也可能错误。合同需明确何时能确认分页来自同一版本，以及无法确认时何时重读或进入可重试错误态。把总数不变、分页边界移动的情形纳入验收。 [Spec §核心流程](../specs/lucy-20261202-admin-role-picker-paginate-all-spec.md#核心流程伪代码) |
| P2 | 验收覆盖与出口 | SC-05 只点名详情，ARP-05 没有指定验证新建弹窗及保留草稿重试。E4 区分真缺失与 `invalid:true`，ARP-03 只覆盖真缺失。SC-02 与 ARP-02 对新建、Wiki 和 Skill 的覆盖范围也不同。对齐 SC、元素清单和 ARP，并将真实前台浏览器与分列计时写进 WebUI 收口条件。当前 Spec 和 Plan 写「自动化或浏览器」，允许只凭自动化收口。 [Spec §验收](../specs/lucy-20261202-admin-role-picker-paginate-all-spec.md#验收) · [Plan §完成定义](../plans/lucy-20261202-admin-role-picker-paginate-all-plan.md#完成定义) · [Day-0 套件](../qa/uat/suites/admin-role-picker-paginate-all/suite.md#day-0-必做用例) |
| P3 | 勾连与规模前置 | 需求、Spec 和测试台都有互链，`e2e-ledger.md` 缺 REQ-0163 对应行。套件应引用全局规模基线，并明确先跑 `npm run uat:scale-baseline`。`>50` 是触发分页所需的阈值，规模档仍按全局水位验。Plan 的回滚会恢复已知误判，需记录该代价。 [三台勾连](../governance/e2e-ledger.md#2-勾连表本文件为勾连-sot) · [UAT 约定](../qa/uat/CONVENTIONS.md#全局规模基线强制scale-档) · [Plan §风险](../plans/lucy-20261202-admin-role-picker-paginate-all-plan.md#风险) |
| P3 | 受影响画像 | P2 的权限授权面会看到后页角色，也会遇到角色加载失败时普通保存被锁、新建草稿需丢弃的退化。补偿路径和验收编号应与实现一起补齐。P1 的依据应指向未触碰的 MCP 问数路径，SC-04 只验 WebUI 角色名册。P3 的理由应对应实际运维子面。P4 需指明未触碰的管理层路径。实际退化落在 P2，未见触发 P1 问数或 P3 交付运维的产品级复核。 [Spec §受影响画像](../specs/lucy-20261202-admin-role-picker-paginate-all-spec.md#受影响画像) |

Spec、Plan 编号一致，阶段镜像为 S3。闭口层级、术语、伪代码、索引和交互合同主体齐全。本次未涉及导航变更，也未改角色名册的首屏请求契约。 [需求条目](../backlog/entries/REQ-0163-admin-role-picker-paginate-all.md) · [名册查询入口](../../webui/src/lib/adminGovernanceListQueries.ts#L145)

## Code Review

| 优先级 | 问题 | 证据与修订方向 |
|---|---|---|
| P1 | 分页可把不完整或混合版本的角色集返回为成功 | 直接调用实际 helper 并注入分页响应。固定 51 个角色的对照组成功。第一页后删除首项 `r1` 并追加 `r52`，仍得到 51/51，却保留 `r1` 且漏掉健康的 `r51`。仅在开头新增 `r0` 时，第 3 页为空，函数仍返回 51/52。三个选择器共用结果，Agent 详情会把漏项标为「已失效」，对象 ACL 会把漏项标为未知。需要校验跨页版本，对未拉齐的结果有界重读或进入错误态。 [分页终止分支](../../webui/src/lib/adminGovernanceListQueries.ts#L118) · [Agent 判定](../../webui/src/components/AgentRoleField.tsx#L46) · [对象 ACL 判定](../../webui/src/components/ObjectAclField.tsx#L119) |
| P2 | 角色读取失败阻断 Agent 的纯资料修改 | `rolesReady` 变成查看 diff 和保存的统一前置。仅修改显示名或备注时，前端 patch 没有角色字段，服务端的角色集合校验也只在提交角色字段时执行。共享查询失败或长时间等待时，应保留纯资料修改路径，同时继续拦住明确的失效绑定和未校验的角色修改。 [详情页门禁](../../webui/src/pages/admin/AgentDetail.tsx#L922) · [保存按钮](../../webui/src/pages/admin/AgentDetail.tsx#L1917) · [服务端校验](../../webui/server/admin/agents.ts#L2085) |
| P2 | 新建 Agent 重试要求丢弃草稿 | 弹窗只显示「请关闭后重试」。关闭会确认丢弃已经填写的 ID、显示名和备注。E9／E11 要求在弹窗角色区提供具体错误和次级重试操作。接入当前查询的 `refetch`，验证重试后表单草稿仍在。 [错误态](../../webui/src/pages/admin/AgentList.tsx#L521) · [草稿关闭守卫](../../webui/src/pages/admin/AgentList.tsx#L392) |
| P2 | 实现提交单独检出时测试失败 | `45fa18b2` 中多个用例仍匹配旧 URL `?includeTemplates=false`。工作树已经改用解析查询参数的 helper，helper 和调用方还未随实现入库。后续提交应包含这些测试修正，再在干净检出中验证。 [正式角色请求](../../webui/src/lib/adminGovernanceListQueries.ts#L100) · [测试 URL helper](../../webui/src/__tests__/helpers/formalRolesListUrl.ts) |

## 验证记录

- 隔离检出 `45fa18b2` 测试了 10 个文件，233 项通过、27 项失败。当前工作树的同组文件全部通过，共 262 项。
- `lint:spec-docs`、`lint:spec`、`lint:terminology`、`lint:ia-boundary`、`lint:design-system`、`lint:uat-verdict` 通过，其他条目有警告。`check-e2e-ledger.mjs` 通过，但脚本未检查 REQ-0163 的缺行。
- 全仓 `typecheck` 仍有 4 个 REQ-0163 审查范围外的错误，位于 `server/admin/live-discovery.ts`、`server/live-tables.ts` 和 `src/components/onboarding/Step2UploadManifest.tsx`。
- Docker 套接字拒绝访问，记录中的 demo 端口无法连接。前台浏览器与即时计时尚未取得，测试台保持 NOT RUN。

## v1.2 修订后前台浏览器复验

真实前台 Chrome，视口 1440×900，合同路由 `/admin/agents/:userId、/admin/agents`。干净候选 `48893597` 在本机隔离 Docker 规模档验证。 [arp-r1 计时与回执](../qa/uat/suites/admin-role-picker-paginate-all/runs/2026-12-02-codex-arp-r1.md)

| 元素判定 | 复验结果 | 用例 |
|---|---|---|
| E1：通过 | 详情首访到后页角色完整可选 | ARP-01、ARP-05 |
| E2：通过 | 待定时有加载态，无假失效 | ARP-05 |
| E3：通过 | 详情显示失败原因并可原位重试 | ARP-05、ARP-07 |
| E4：通过 | 健康后页绑定保持选中，真缺失和无效分别显示对应状态 | ARP-01、ARP-03 |
| E5：通过 | 保存保留主操作，重试在角色区 | ARP-03、ARP-05、ARP-07 |
| E6：通过 | 异常角色绑定和未校验的权限修改受阻，普通资料可保存 | ARP-03、ARP-07 |
| E7：通过 | 新建弹窗打开后进入角色加载 | ARP-05 |
| E8：通过 | 第 2 页等待时无部分角色选项 | ARP-05 |
| E9：通过 | 新建弹窗显示失败原因，原位重试后保留草稿 | ARP-05 |
| E10：通过 | 同版本目录拉齐，后页健康角色可选 | ARP-05 |
| E11：通过 | 角色区有次级重试，选角色后可通过主操作完成创建 | ARP-05 |
| E12：通过 | 读取失败时预览不可用，恢复后完成创建并读回角色绑定 | ARP-05 |
