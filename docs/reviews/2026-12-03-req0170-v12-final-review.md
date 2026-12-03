# REQ-0170 v1.2 文档终审

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-03 |
| 审阅人 | Codex CLI |
| 授权 | 委托人明确批准“修订，定稿”；仅文档，不含开发授权 |
| 对象 | [Spec v1.2](../specs/lucy-20261203-enterprise-admin-ops-consumer-roles-spec.md)、[Plan](../plans/lucy-20261203-enterprise-admin-ops-consumer-roles-plan.md)、[UAT](../qa/uat/suites/enterprise-admin-ops-consumer-roles/suite.md)、REQ-0170 与三台镜像 |
| 结论 | 文档合同定稿，S2，待开发授权；不表示功能合同收口、UAT PASS 或可上线 |

## 审阅基线与限制

分支 lucy-v0.40。只读追查当前源码并修订本套件文档，保留工作区既有改动。未修改运行代码，未执行构建、Docker、数据库操作、MCP 或浏览器测试。新增字段、双文件恢复、局部 gate 和 MIP Admin 身份适配均为待开发合同，不是当前实现事实。

## H1–H4 闭合核对

| 项 | 现行事实／原缺口 | v1.2 合同与验收出口 |
|---|---|---|
| H1 | `publish-coordinator.ts:33` 定义同项目发布锁；`admin/access-config.ts:359` 包装共同窗口、`:67` 保存单文件恢复点、`:86` 提供启动恢复；`auth/admins-store.ts:392` 目前走独立 auditedWriteFile；`config-audit-intents.ts:54` 按 access 文件路径检测 pending。现有机制不能直接证明双文件事务已实现 | Spec §4.5.1 固定唯一 coordinator、父 config_change_log 行、原恢复点扩展与同一恢复入口，禁止嵌套成功意图／第二日志；§4.5.2 定义私有双文件载荷、UID／代次、摘要和吊销核验、pending 一律回退、终态前后清理及不可判定 gate。Plan 步骤 6 与完成定义、AOC-14／15 验每一窗口和旧格式兼容 |
| H2 | SC-06 只限制默认资格；Ops 可显式创建宽 Role，AOC-05 原仅写窄 Role 例外 | AOC-05 改为显式窄／宽授权，并验证同数据范围不等于系统绑定／凭据管理资格。Spec §4.4 继续明确不承诺数据职责硬隔离，不新加 REQ 或扩大范围 |
| H3 | §4.5／SC-19 已要求操作者与主体分别归因，但未强制跨 Admin 夹具 | §4.5.2、SC-19、AOC-11 强制 Admin A 操作 B，actor≠principal，核对操作／代次／结果；现有审计面可查。主动推送／邮件、双人审批集外，不虚构通知能力 |
| H4 | Plan 按波次消费 SC-20，原 AOC-19 却是捆绑整行 | SC-20a／b／c 对应 AOC-19a／b／c；W-A 仅验 a，b／c 保留 NOT RUN。Plan 和 UAT 分波结果合同要求逐子项列授权、证据、未执行项，不能整行假 PASS |

## 合同级交互设计六问

本表评审设计合同，依据是规范性元素与动作约束；不将运行界面、真实前台耗时或 UAT 判为通过。

| 问题 | 设计结论 | 依据与开发后验证 |
|---|---|---|
| Q1 主任务是否直接可达 | 通过 | Spec §8.1、E1／E6／E8／E13 指定现有 Agent 详情内绑定、Token 页确认领取；无需另建 Role 或新导航。AOC-10 与 19b 验前台可达 |
| Q2 primary 与“不做”是否一致 | 通过 | 交互合同明确每 action group 至多一 primary，E6／E13 的取消不提交、不签发。开发必须按蓝图 §1 的 PageHeader 动作≤3，至多一 primary；AOC-10 验取消无副作用 |
| Q3 空／错／0 条是否明确 | 通过 | E2／E4／E9／E11 规定解释与重试；0 条、部分不适用有单对象／事务终态原因；待恢复不显示成功。AOC-10／14／15 覆盖 |
| Q4 决定信息是否足够 | 通过 | E7／E14 展示主体、Agent、全局范围、安全边界、期限与吊销影响；§8.1 要求影响说明在确认前可见。AOC-10／11 核对不可省略 |
| Q5 原语是否复用 | 通过 | 采用现有表单、确认面与 `webui/docs/design-system/25-new-page-blueprint.md` §1／§2.3／§4，主表单与危险区分离，删除／撤销用 ConfirmDialog danger＋impactItems，不新增视觉模式。设计系统 lint 与浏览器验证在开发后执行 |
| Q6 术语是否登记 | 通过 | Spec §10 登记三档及附属主术语，W-A 才同步正式术语标准；不宣称标准已被修改 |

## 验证与遗留边界

- 文档门禁：本轮 lint:spec-suite 通过（strict 违规 0、三台勾连违规 0；全库 legacy 告警 37 项）；对本套件未跟踪文件额外直接运行形态／交互合同检查，连同相对链接、SC-01–20、SC-20a／b／c 与五处 S2／v1.2 镜像一致性检查均无问题。git diff --check 通过；不把机器检查当作运行证明。
- Suite 继续 NOT RUN；Plan 浏览器证据继续“未执行”。
- 性能合同保留 SIMPLE_WARM／DENIAL_NO_QUERY_WARM 的既有 Consumer 对照及独立 admin_bound 分组。当前缺 baselines/LATEST.json 正式接受指针；需同身份基线具名接受后另跑候选，首次样本仅 SEED_ONLY，缺项时性能验收 BLOCKED。此为开发后验收前置，不伪造已通过证据。
- 不发布、提交或推送；运行代码须委托人另行开发授权。
