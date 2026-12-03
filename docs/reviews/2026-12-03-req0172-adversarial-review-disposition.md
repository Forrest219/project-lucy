# REQ-0172 v0.3 对抗审查与复核处理记录

| 元数据 | 内容 |
|---|---|
| 文档类型 | Review Disposition |
| 版本 | v0.3 |
| 日期 | 2026-12-03 |
| 作者 | Codex |
| 范围 | [Spec](../specs/lucy-20261203-customer-authoring-skills-spec.md)／[Plan](../plans/lucy-20261203-customer-authoring-skills-plan.md)／[Cases](../qa/uat/suites/customer-authoring-skills/cases.md) |
| 审查来源 | 本轮委托人提供的 REQ-0172 adversarial review 意见全文；仓库尚未定位该独立报告文件，不声称已读取另一份原件 |
| 结论 | v0.3 已按复核意见修订，保持 S1；正式六问未评，设计自查另列。待冻结清单、独立复核、终稿确权和开发授权；文档处理不等于运行问题已关闭 |
| 本轮验证 | [v0.3 原始输出](2026-12-03-req0172-v03-validation.md)；[v0.2 历史输出](2026-12-03-req0172-v02-validation.md) 保留，不追写其脚本或结果；均无模型／浏览器／CI 执行 |


> **编号映射（2026-12-03／TB-N1／N2，后注）：** 客户作者 Skill 草稿 `REQ-0172-customer-authoring-skills` → **REQ-0180**；作者扩展兼容 `REQ-0173-authoring-skills-extended-compatibility` → **REQ-0181**；完整配置助手 `REQ-0174-ops-full-config-assistant-mcp` → **REQ-0182**。正式池／主列车 `REQ-0172`＝宽角色、`REQ-0173`＝运行去重不变；总计划 `REQ-0174` 仍＝整实例恢复指代／待入池。本审阅正文保留当时撞号证据；下列路径已指到改号后文件，不构成对新编号的既往确权。
## 逐项处理

| ID | 原意见 | 文档处理与核对位置 | 当前证据边界 |
|---|---|---|---|
| C1 | 四画像全 ↑ | Spec §7：P1／P4＝；P2／P3 为目标 ↑／定稿态待验，SC-16 明确仅非回归 | 没有实测收益，不能提升为已增强 |
| C2 | 无实物排除历史包仍可过迁移 | 固定方案 B：仅仓库维护源→新包；GAP-01 仍未取证；SC-11 出分母，REQ-0173 单独跟踪 | 不再声称本条覆盖历史客户平滑升级 |
| C3 | 仅 /help 交互合同漏高频面 | 扩为五路由 E1–E45：语义预检、Wiki 空／全角色与覆盖 ACL、Skill 发布、正式 Role 工具保存、帮助；六问设计自查如下 | 前台及计时全部未执行，不能写 UI 已通过 |
| C4 | runner／匹配未冻结 | Spec §4.5 固定新 runner、当前平台 canonical Eval＋摘要绑定 sidecar、七条精确映射、成功结果＋服务端对应及六组失败；公共 runner 不改、不用于 PASS | 新 runner 尚未实现；必须另取真实平台导入回执，不能让自定义 kind 只在新脚本中假通 |
| I1 | 单源无持续机证 | SC-02 必做文件集合／SHA：本地、打包、CI 同一只读检查器；三类漂移负例；测试门禁 SOT 计划登记 | 命令及 CI 尚未实施，未来必须交实际结果 |
| I2 | 分母膨胀 | A 11 项固定；SC-04／11／12／13／14 转 REQ-0173；保留原号，B 不记 A 的 SKIPPED／PASS | A 通过不能称整个升级项目完成 |
| I3 | 抄标记可过 SC-08 | Spec §4.6 固定四行数据、两阶段查询、过滤／维度／顺序、结构指纹和 27.5%；三类错误口径须区分 | 标记只辨版本，缺成功查询证据必失败 |
| I4 | 改夹具冒充源码触发 | SC-12 归 REQ-0173，后继须源码路径＋符号映射、改变真实源码副本触发 | A 的源／副本一致性不冒充源码契约自动防失修 |
| I5 | MIP exempt 越界 | Spec §6.1 固定任务 diff 白名单；白名单外先修订，运行面改动撤销豁免补 MIP；验收面表同步 | 其他任务脏改动不混入本条归属 |
| I6 | Day-0 角色词表不定 | §6.2 固定三个普通正式 roleId 和三个消费者，Day-0／CAS-10 修改 cas_no_channel | 不用站点身份、系统模板、lucy_config 或未来角色替换 |
| I7 | instructions／initialize 后门 | 白名单禁止 data-qa-instructions、Proxy／initialize；CAS-16 双路径序列比较“简单题不强制／可选 SOP 可成交” | 未改运行指引，不以非回归包装收益 |
| M1 | 发版 vs 候选漂移 | Spec／Plan 元数据分列：目标版本未排发版；0.40.0 仅验证基线，正式镜像／revision 单独冻结 | 不把当前分支名或探查 HEAD 当兼容认证 |
| M2 | verifyUse 易被读成自动运维 | 改 operatorUatChecklist 并写明验收人员执行；作者包只生成本地候选，不创建 Role、授权、发布或恢复 | 不导出自动写入能力 |
| M3 | lint 无原始输出 | v0.1 的通过叙事由本次具名验证记录取代；原始输出和退出码附录链接 | 不倒填旧输出，不主张浏览器／模型／CI 已跑 |
| M4 | visibility 迁移反例缺失 | CAS-05 单列 W1–W6，visibility-only／显式 ACL／覆盖保留／全／空／陈旧预检逐一验证 | 当前只是测试合同，均 NOT RUN |

## v0.3 复核事项

| ID | 事项 | 本轮处理及证据边界 |
|---|---|---|
| R1 | /help 通用状态误套管理页；裸写六问通过 | E25–E30 改为公开阅读、无缓存首载异步区域／失败重试、页头元数据及目录定位；不主张 ACL、预检或写入回执。E44–E45 内容硬合同保留。正式 Q1–Q6 回置未评，自查依据与正式通过隔离 |
| R2 | handbook／历史别名缺专行 | 对齐 Spec §3 第6项及源码证据表 E10（不是交互元素 E10）：保留现有四作者名；lucy-semantic-layer 只标手册提及且仓库不可验证，不认定现行别名、不生成冒充兼容的同名入口。手册点名缺失脚本须在实际新包存在后才可发布新命令说明；工程根 skills 及复制 AGENTS／CLAUDE 是历史布局线索，Wave A 不自动迁移、不覆盖。CAS-01／15 核对新包、手册与获取说明，GAP-01 仍未取证 |
| R3 | B 仍同居 cases.md 的操作风险 | 保留来源编号，但 Suite／Plan／Cases 要求开跑前逐一核对 11 个 A 编号，禁止扫描全部标题调度；误纳 B 先停止纠正，不能以跳过项改变分母。B 需自己的独立套件 |
| R4 | CAS-16 题型与阶段码撞名 | 改为 FACT-BASELINE／SOP-OPTIN；阶段仍使用治理 S1，不再用阶段码作题型名 |
| R5 | is_refund 的 false 类型未钉死 | Spec §4.6 固定语义 boolean、JSON boolean false 和类型敏感指纹；字符串 false、0、null、缺值不满足夹具。E14 说明当前 Proxy 将 eq＋false 变成等号＋SQL FALSE，不能泛称平台拒绝所有其他类型 |
| R6 | 确权冻结事项 | §9／Plan 明确确权时须非空冻结：责任人、获包位置／渠道及制品、宿主与依赖版本、镜像摘要／revision。当前未填实值，不能用 latest 或分支名替代，不能据此宣称已可确权 |

## 六问的设计自查（非正式评审结果）

以下仅是 v0.3 设计文本与当前源码的静态核对依据。Spec 正式六问值为“未评”，本表不填写或代理“正式通过”，也不构成终稿确权或真实前台结果。

| 问项 | 设计判断依据 | 运行验证 |
|---|---|---|
| Q1 | 四管理页有明确输入／确认任务；/help 无会话公开阅读和目录定位，不需正式 Role | NOT RUN；正式评审未评 |
| Q2 | 管理页沿用现有 action group；/help 只有既有 secondary 返回概览及目录链接，不强加 primary 保存动作 | NOT RUN；不符基准时先复核合同／范围 |
| Q3 | 管理页按各自预检／写入状态；/help 仅验无缓存首载 pending、失败重试、正文成功，搜索及缓存重取失败不在主张内；零授权单列 E34 | NOT RUN；正式评审未评 |
| Q4 | E31–E43 覆盖物理绑定、预检摘要、零／全角色、覆盖差异、冲突、普通 Role 及工具保存确认 | NOT RUN |
| Q5 | 既有 /skills 为基准；不新增控件或视觉模式，既有抽屉／预检流程保留 | NOT RUN |
| Q6 | 业务 Wiki／业务 Skill／Schema Manifest 沿用标准；作者包术语在本 Spec 登记，字段原拼写 | NOT RUN |

直接源码锚点：[Wiki 预检](../../webui/src/components/WikiUploadPreflight.tsx#L128)、[Wiki 授权抽屉](../../webui/src/components/WikiAccessDrawer.tsx#L120)、[Skill 保存预检](../../webui/src/pages/skills/SkillList.tsx#L520)、[Role 保存入口](../../webui/src/pages/admin/RoleDetail.tsx#L1316)、[真实路由](../../webui/src/app/App.tsx#L574)。这些只证明检查所依据的实现位置，不作为 UI 已通过证据。

本轮增补源码：[Help 首载／阅读分支](../../webui/src/pages/HelpCenter.tsx#L320)、[Help 元数据与动作](../../webui/src/pages/HelpCenter.tsx#L338)、[AsyncRegion 延迟与重试](../../webui/src/components/AsyncRegion.tsx#L42)、[公开访问](../../webui/src/app/App.tsx#L669)、[布尔字面值](../../webui/server/proxy/mcp-proxy.ts#L1699)、[filter 归一](../../webui/server/proxy/mcp-proxy.ts#L1771)、[handbook 历史布局与命令](../SYSTEM_HANDBOOK.md#L2469)。

## 保持开放

待独立复核 v0.3 和正式交互六问；责任人、获包方式、宿主／依赖与镜像摘要／revision 在确权时冻结，缺实值保持 S1。历史客户包仍无实物，REQ-0173 未开独立 Spec／UAT；作者生成、导入、授权写与浏览器仍未执行。
