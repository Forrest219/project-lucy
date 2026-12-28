# 数据加工、产品与运行追踪 Spec

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 功能 Spec / v0.2 |
| 日期 / 基线 | 2026-12-28 · Lucy main ecc00558e · Moz main 322c388 |
| 稳定 ID | [REQ-0342](../backlog/entries/REQ-0342-modeling-ui.md) · [开发计划](../plans/lucy-20261228-modeling-observation-plan.md) · [UAT](../qa/uat/suites/req0342-modeling-observation/suite.md) |
| 阶段 | S5 |
| 状态 | S5｜0.45 已撤回 #297，主干暂缓开发。S5 仅记录原隔离配对候选验收。以下为原候选记录。v0.2 终稿已确权（2026-12-28 [独立终审](../reviews/2026-12-28-req0342-spec011-joint-review.md)通过）。菜单已独立确认，开发授权已获得，[隔离联调](../qa/uat/suites/req0342-modeling-observation/runs/2026-12-28-joint/report.md)后已完成[四项复验](../qa/uat/suites/req0342-modeling-observation/runs/2026-12-28-followup/report.md)，隔离配对候选 UAT PASS，发布另行判定 |
| 目标版本 | —（不入既有核心分母） |
| 2026-12-28 范围变更 | 委托人要求完整撤回 [#297](https://github.com/Forrest219/project-lucy/pull/297)，独立确认移除「数据加工」及「数据产品」「加工运行」。保留 `integration/lucy-moz` 和历史证据。下文说明原候选合同，重启须重新确权与授权。详见[撤回验证](../reviews/2026-12-28-req0342-revert.md)。 |
| 台账号 | 无 |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [愿景](../governance/vision.md) §1、§5 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) · [当前导航](../../webui/docs/06-navigation-ia.md) |
| 设计章节 | [页面蓝图](../../webui/docs/design-system/25-new-page-blueprint.md) · [交互状态](../../webui/docs/design-system/16-patterns-states.md) · [表格](../../webui/docs/design-system/11-components-data-grid.md) |
| 架构对齐 | MCP §6.3 · AUTH-06 · 治理面 §2 · ADJ-004 · ADJ-005 |
| 对侧 | project-moz · docs/specs/spec-011-product-run-observation.md · monitor.v1 定稿 · US-036～040 |
| 夹具档／复用 | lean，复用隔离项目已有 named volume，缺失时小批量自建，见[夹具](../qa/uat/suites/req0342-modeling-observation/fixtures.md) |

## 产品取舍

任务：值班人员需要确认哪次刷新失败、当前数据还能用到哪天。治理人员需要追溯送审版本、消费授权及证据。

取舍：联合部署沿用现有 WebUI。建立两个可独立进入的列表，把任务日志放在运行内，消费发布和审计仍由原系统负责。保留无宿主问数及独立生产路径。

可验证结果：从异常提醒一次进入失败步骤，能区分前后两次尝试、回查已授权版本。缺少观察权限或外部断连时原有获权问数与手动发布仍可用。

## 闭口层级

- 层级：功能合同
- 本条承诺：按已确认导航提供受控产品、运行、日志与关联事件查询。保留原有审批及授权边界。
- 本条出口：SC-01～12 的正反用例、真实前台与 API 分列计时、两仓配对验证和独立复核。
- 不在本条出口：生产调度控制、日志全量入库、下载原文、模型编辑、增加查询工具、改授权策略、独立加工后台或跨库抽取。
- 上线关系：本条收口不表示可上线。

## 1. 导航与依赖

2026-12-28 委托人明确确认「新增『数据加工』一级菜单，下设『数据产品』和『加工运行』」。按[设计 §1](../design/design-2026-12-28-modeling-ui.md)在数据接入之后、业务上下文之前放置，原有 7 组 28 项不动，开启且全权时为 8 组 30 项。无新页内分页 Tab。详情高亮父项，搜索、帮助、面包屑和访问统计使用同名。无独立日志中心。确认仅覆盖上述 IA。[离线原型](../design/req0342-modeling-ui.html)用于评审，角色切换器、合成消息和场景切换不进入产品。

沿用 [I1](lucy-20261211-moz-handoff-export-spec.md) 的开关与交接、[I2](lucy-20261211-moz-publish-staging-and-acl-prefill-spec.md) 的隔离批次和授权、[I3](lucy-20261211-moz-freshness-and-unified-journey-spec.md) 的水位。I4 的状态、预览按 REQ-0306 集成候选核实。主干未合入的能力必须以配对提交复验。单独的目录及运行读取可先在合同夹具上验证，缺 I2 时不渲染审批动作，缺 I3 时水位仅按可证来源呈现，缺 I4 时不承诺移交续跑。模块独立于 REQ-0304 加工空间。

### 入口判定

1. modules.data_modeling.enabled 默认 false。关闭时不挂载入口、命令、轮询、能力探测及新增管理数据接口。旧深链仅提供回到系统概览或获权发布记录的出口。已发布资产保留，既有历史审计不删除。
2. 开启后由后端读取 capabilities.v1 既有 operations，仅认可 versions 数组含 monitor.v1 的观察项。逐项检查 observe_products、observe_runs、observe_logs、observe_health 是否 supported。未声明或不兼容时只隐藏对应新增能力，不破坏旧状态和预览。无可见子项则隐藏分组。已支持但暂时断连时保留可读入口和过期提示，不把故障误报为关闭。
3. 观察能力是候选授权粒度，不新增固定角色。访问产品需明确产品范围；运行需产品与运行读权限；日志另需日志权。健康、访问日志、配置审计、权限详情和审批分别校验。两端交集决定结果，禁止由已有问数权限自动推得。现有 owner/operator 身份不自动获得外部日志权，不把 Cookie 作为 MCP 凭据。遵守[权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) 的多通道授权约束。授权映射与显示租期见 §3，部署未配置可信委托时禁用观察能力。

## 2. 页面和管理接口

| 视图 | 主任务和呈现 | 操作与约束 |
|---|---|---|
| 数据产品 | 名称、团队、交接单筛选。产品号、最近加工、当前发布、数据截至、时效，各自带来源。统计授权集合 | 已发布与超时可重叠。计数须由服务端对完整授权集合计算，不能从单页或宿主本地全量推断 |
| 产品详情 | 生效和候选版本并列，分输出列口径、可见血缘、质量证据、最近生产成功、计划、实际水位范围 | 链接到同产品运行、已授权语义资产或对应批次。来源无权时不显示名称、数量、标识或可探测链接 |
| 加工运行 | 按环境、产品、运行、交接、追踪号、时间和状态定位。列开始时间、环境、版本、耗时、状态、首个阻断项 | 默认最近 24 小时，失败优先提醒，列表按时间倒序。点提醒直达该运行首个失败任务的最后失败尝试 |
| 运行详情 | 上方说明业务影响，中间左侧步骤、右侧按尝试显示安全日志。下方时间线串联获权问询、交接、版本、批次与本次运行 | 切换任务或尝试立即取消旧请求并清空旧正文。可按警告与错误筛选、续读和复制追踪号，复制失败留手动选择出口。无重跑或写操作 |
| 概览、调用监控、运维步骤 | 新增范围内待办和可证组件健康、移交及查询耗时、本地重载步骤回链 | 接口调用、一次运行与任务尝试分别统计。计数不明时显示未知，链接必须复用原筛选 |
| 连接概览、启用表范围、语义资产、指标清单 | 展示已核验的接入能力、可见来源、成品引用和水位 | 未建立关联时不猜配，不默认扩大来源或加表权限 |
| 发布工作台、发布记录 | 工作台按精确批次复用 I2 区域，列来源、视图、版本、行权键、质量证据、角色差异和提交主体。历史列审批人、重载和审计状态 | 角色默认不勾选，保持既有预检与确认。缺必要证据仅阻断该批审批。工作台只改变消费发布，不启用调度。批准、驳回、重放沿用 I2 已有合同 |
| 访问日志、配置审计 | 复用问询追踪和本地配置变更，展示有权交接、批次、提交人及审批人 | 没有审计权的用户保留获准运行摘要。已有质量评测继续统计问数评测，不计入加工检查 |

**宿主读接口**　根为 `/api/admin/data-modeling/observe`。同源管理会话 GET /scope、/system、/products、/products/{product_id}、/runs、/runs/{run_id}、/runs/{run_id}/tasks/{task_id}/attempts/{attempt}/logs。其中 /scope 仅供会话范围核验，不向浏览器暴露身份票据。对应 Moz SPEC-011 §2 的 `/monitor/v1` 同名资源。只允许固定上游及参数白名单。类型与运行时校验在适配层统一执行；向浏览器投影受权字段、来源时间、允许动作、下一步和不透明游标。禁止浏览器直连外部引擎。既有 staging 写接口独立，GET 不触发检查、发布或权限更新。

**接口基准**　以 project-moz/docs/specs/monitor.v1.schema.json 为提供方 HTTP 响应形态、monitor.v1.examples.json 为合成向量，专项语义以 SPEC-011 §2～4 为准。宿主按具体操作校验匹配的 Response，专用 errorResponse 校验失败包，不能仅匹配任意一种成功包。不得把 CLI 外层、完整上游响应或 scope 原值直接给浏览器。按查询和资源复核标识、时间、状态及范围。成功与拒绝的 HTTP 状态、result、来源与分页组合按提供方合同，不兼容、字段缺失或越界一律 502 INVALID_RESPONSE。跨部署 version 键按原生 revision_id 或历史 git_sha 互斥匹配，无票据不关联。对侧先上线、宿主先上线和双方同时升级均不得改变旧 SPI。

**读请求约定**　产品列表精确号或名称搜索沿用 SPEC-011。自由文本仅产品搜索使用 X-Observe-Search 头，UTF-8 百分号编码、限 100 字符、只解码一次，原始及编码文本均禁止入日志，宿主不将文本拼到上游 URL。列表只接受白名单参数和不透明游标。运行详情读取具体尝试前须核对任务归属。下钻到发布记录按可验证引用定位，缺精确匹配时保留本页并告知缺口。

**列表合并**　按 product_id、输出引用、版本及可证回执叠加本地消费状态。本地待审批、已发布筛选先取得许可产品快照与批次索引的交集，再筛选、聚合、分页；未能证明完整范围时显示「统计暂不可用」，禁用该计数筛选，产品分页和发布工作台仍可达。禁止逐行回源。单产品按精确引用复核。首期跨产品列表仅支持完整授权快照已在有效期内且本地批次映射完整时计算交集，条件不满足则降级为本人可见的本地待办。不得拉全目录或将未知标零。搜索词仅内存保存，禁止写入 URL、分析埋点或代理日志。详情用部署内唯一的资源引用，返回恢复筛选、滚动和焦点，改身份后清空旧快照。

## 3. 日志、时间与失败语义

**委托与授权版本**　按 SPEC-011 §4.1 的双向 TLS 和单请求短期委托执行。由宿主受管服务签发绑定服务证书、部署、主体、会话、受众、权限范围与 host_epoch 的独立 Bearer 委托（最长 30 秒）。旧 SPI 令牌不具备观察权。提供方逐次核验并以本地 source_epoch 对应策略再裁剪。两端策略各管自己的单调版本，grant、撤权及会话变化均更新对应版本。宿主对每次观察响应校验 deployment_id、subject_ref、host_epoch、source_epoch，授权与查询另外绑定服务端会话和前端请求代次。游标、响应及摘要不得跨范围复用。无范围信息时不返回外部数据。

**撤权时限**　每次交付前重新查当前管理会话与 /scope，要求版本与发起时一致。浏览器仅得到短期视图租期及允许动作。可见时每 3 秒复查 /scope，同身份合并，单次上限 1 秒。显示租期从该次核验发起算最多 5 秒，以单调时间计并扣除往返时间，不因迟到响应延长。无新业务请求也要复查。发现撤权、退出、切换、隐藏立即清除并取消，失联不续租，最迟 5 秒清除受保护内容。恢复可见、页面历史还原或进程休眠恢复必须先遮蔽再重新核验。仅限仍打开的受管视图，不能收回已合法读取的内容。刷新探针不读取日志，不能作为持续全表轮询的理由。外部失联时本地历史审计仅在现有独立本地路由重新授权读取，不复用混合响应。

**运行定位**　以运行证据确定 product_id，并绑定本次 run_id、task_id、attempt 四元组。日志响应含全部四项，缺失或错项均 502，不显示该正文。提供方从最终失败任务中取各自编号最大的失败尝试，按该尝试结束时间、任务 ID 升序确定 failed_task_id，排除已恢复、待重试及跳过的任务。前端核对目标与尝试存在，缺证据仅进运行摘要并说明原因。日志先过滤再续页，按 UTF-8 裁剪，truncated 表示消息裁剪、has_more 表示仍有下一页。筛选变化重开首页。

- 单次问询使用会话与轮次串联 request_id，交接由 handoff_id 对应 job_id，再以可核验关系关联 product_id、revision_id、activation_id、run_id。按 task_id + attempt 定位日志。宿主按 publish_id 和 batch_id 验证发布。trace_id 仅追踪单次跨服务调用，跨天重跑用新号。缺引用显示缺口，禁止按名称、最近时间或同产品号猜配。
- 事件按部署、环境、来源、event_id 去重，保留发生和采集时间。宿主保存最小授权索引和短期摘要，任务正文留在来源。证据冲突分开显示。审批已落盘而回执待补时按原键回查，不重复建批或重发权限。刷新失败只有在确认旧产物仍可读后才能声称可用。
- 分离 card_status、stage、运行 state、schedule_paused、质量检查、消费发布、freshness_state。超时预警以产品规则为准。仅可信 data_as_of 表示数据截至，区分来源同步与成品。checked_at、观测时间和最近生产运行分别标注。未知值保留 unknown。UTC 存储，按用户时区标识显示。沙箱验收不能代替生产成功。
- monitor.v1 数值按 SPEC-011 初始预算。最多 7 天、列表 20/50 项、日志 100/200 行且正文最多 64 KiB。摘要可见时每 30 秒刷新，同一资源单请求，90 秒标旧、超过 10 分钟不提供旧数值。日志仅手动续读。提供方整次 HTTP 上限 3 秒、宿主含鉴权总计 4 秒、浏览器 5 秒逐层超时，子请求按剩余预算裁短。切换筛选、隐藏及卸载时取消或暂停；按授权版本隔离缓存，重登或撤权清除正文、摘要和在途结果。
- 401 核验登录，403 提示能力申请，404 统一「不存在或不可见」，410 区分游标失效和日志过期，429/503 显示安全原因和冷却后手动重读。返回 200 仍须校验版本、result、来源可用性和任务状态。未知协议、异常数据进入局部错误。上游 401 触发宿主复核登录状态，真实会话失效引导登录，否则提示委托失效并联系管理员。禁止自动重发旧凭据。无安全审计回执不得交付日志，仍保留获准摘要和纯 MCP。
- 只呈现源端脱敏且宿主复核通过的纯文本，禁止原始异常、令牌、连接串、SQL 参数、业务行、隐藏指令和 HTML。对日志读取记录主体引用、授权范围、资源、请求号、裁决和耗时；no-store，禁写浏览器持久存储、控制台、外部分析和 URL。日志读取权不授予样本预览权。

## 核心流程（伪代码）

```text
observe(session, route, query):
  if moduleOff: return disabled_without_probe
  ctx = authenticated_session_and_policy_version()
  require current_capability_and_resource(ctx, route, query)
  require validated_parameters_and_cursor(ctx, query)
  start = authorized_scope(ctx)                  # 权威版本，探针本身不递归
  reply = bounded_readonly_get(route, query, scoped_grant(ctx))
  if reply is 401/403/404 or scope changed: deny_and_purge()
  if reply is timeout/429/503:
    view = safe_unavailable_reason_only()       # 不含本地旧记录或上游缓存
  else if reply is other_error:
    view = validated_safe_error_only(reply)
  else:
    require schema_and_scope_and_resource_match(reply, start)
    if logs:
      require product_run_task_attempt_match(reply) and safe_text(reply)
      require persisted_source_and_host_audit_before_delivery()
    view = minimal_allowed_projection(reply, independently_authorized_links(ctx))
  require current_session_epoch(ctx) and active_request_generation()
  if view contains protected data: require current_scope(ctx) == start
  else: discard_all_protected_fields_and_old_state()
  return no_store(view)
on failure: clear_protected_state(); audit_safe_decision(); return safe_error_without_data()
```

## 受影响画像

| 画像 | 变更前 | 变更后 | 判定 | 可核对依据 |
|---|---|---|---|---|
| P1 问数方 | 直接问数或获权后查询成品 | 保留纯 MCP，无需管理会话 | 问数面 ＝／报告面 ＝ | SC-01、09 |
| P2 治理方 | 切换多个记录核实版本与权限 | 同批次核对来源、角色与回执 | 语义口径面 ↑／权限授权面 ↑ | SC-05、06 |
| P3 运维方 | 分散查找每次重试 | 单次进入失败尝试，独立部署可查 | 交付运维面 ＝／运行观察面 ↑ | SC-03、04、10 |
| P4 管理层 | 无法直接判断刷新影响 | 获准范围见真实水位与上次成功 | 口径质量面 ↑／业务结果面 ＝ | SC-02、11 |

## Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

- 数据加工为一级分组。数据产品指受版本治理的加工产物，加工运行指一次执行，任务日志指一次尝试的安全片段，数据截至指有证据的实际水位。
- 页面不出现引擎代号。产品、字段、协议、ID 及专业术语使用 translate="no" 和 notranslate。

## Design System Compliance

### Referenced Specs

- `webui/docs/design-system/10-components-button.md`
- `webui/docs/design-system/11-components-data-grid.md`
- `webui/docs/design-system/16-patterns-states.md`
- `webui/docs/design-system/25-new-page-blueprint.md`

### What This Change Follows

- PageHeader、DataGrid、AsyncRegion、ConfirmDialog 和现有侧栏。列表、双栏和对象详情按蓝图组合，使用既有设计令牌与焦点规范。

### Exceptions (If Any)

- 无。离线原型仅作流程参考。

### Follow-up Needed

- 实施时同步术语、使用统计、帮助与 IA 事实表，按交互六问结论核验真实页面并补前台证据。

## 验收条件

| 编号 | 必须验证的结果 | 联合样例 |
|---|---|---|
| SC-01 | 关闭、老引擎、开启且全权三态菜单准确，关闭零探测，旧深链有出口 | F04 |
| SC-02 | 产品、候选、已发布输出与范围计数一致，未授权来源无泄露 | F05 |
| SC-03 | 两天执行互不覆盖，暂停、排队与失败分列，提醒一次到达失败步骤 | F01 |
| SC-04 | 两次尝试与级别筛选分别可读，空、长行、截断、续读可解释 | F01 |
| SC-05 | 送审和授权主体可追溯，未审批不可读，获批后仅授权人可查 | F02 |
| SC-06 | 回执失联、同键重放、批次版本冲突不误关联合并，不重复建批 | F02 |
| SC-07 | 越权、撤权与迟到响应不泄露，合法身份复查可读，查看行为可追溯 | F03 |
| SC-08 | 游标过期、日志轮转、审计不可写与敏感值分别验证，拒绝不影响摘要 | F03 |
| SC-09 | 断连及恢复不阻断问数、手动发布、已有资产或对侧调度 | F04 |
| SC-10 | 分页、超时、限流、取消和恢复有界，无读触发重跑及自动重试风暴 | F04 |
| SC-11 | 错配水位为未知，旧快照带来源时间，检查与正式运行时间互不代替 | F05 |
| SC-12 | 下列元素逐项前台验证，返回保留状态，键盘可达，页面与接口计时分列 | F05 |

## 交互合同

- 路由：新路由：/modeling/products、新路由：/modeling/products/:productId、新路由：/modeling/runs、新路由：/modeling/runs/:runId、/overview、/ops/calls、/admin/ops-steps、/connections、/connections/enabled-tables、/catalog、/metrics、/publish/workbench、/publish/history、/admin/audit、/admin/config-audit
- 基准页：/catalog
- 一件事：从可见产品定位本次运行、对应日志及消费影响。
- 状态：首访：展示授权范围；空：说明尚未采集或暂无记录的原因；加载：局部占位；错误：安全原因与恢复入口；0 条：清除筛选；成功：展示证据和关联跳转；部分：保留可信区块并标缺失来源
- 主动作：各操作区最多一个 primary，失败时定位步骤，审批时复核影响，不做重跑与自动授权。
- 决定信息：环境、版本、水位、来源时间、证据缺口、角色及影响。
- 术语：本条新增数据产品、加工运行和任务日志，既有入口沿用已登记名称。
- 台账：无新台账
- 状态维度：同一状态维度不得互相否定，运行结果、验收、消费发布和水位分列。

## 元素清单

- E1｜/modeling/products｜首访｜产品列表｜展示获权产品和团队的可见范围
- E2｜/modeling/products｜空｜产品列表｜成功读取但暂无获权产品和团队时说明原因
- E3｜/modeling/products｜加载｜产品列表｜仅为获权产品和团队显示局部占位
- E4｜/modeling/products｜错误｜产品列表｜读取获权产品和团队失败时给安全原因及恢复入口
- E5｜/modeling/products｜0 条｜产品列表｜按名称或交接单检索无结果时可清空条件
- E6｜/modeling/products｜成功｜产品列表｜显示获权产品和团队并可核对来源
- E7｜/modeling/products｜部分｜产品列表｜保留已证实的本地发布状态
- E8｜/modeling/products｜主动作｜产品列表｜查看产品详情
- E9｜/modeling/products｜决定信息｜产品列表｜消费发布与时效分列
- E10｜/modeling/products｜无权限｜产品列表｜提示申请所需能力，隐藏未获权的具体资源
- E11｜/modeling/products/:productId｜首访｜产品详情｜展示可见输出与上游的可见范围
- E12｜/modeling/products/:productId｜空｜产品详情｜成功读取但暂无可见输出与上游时说明原因
- E13｜/modeling/products/:productId｜加载｜产品详情｜仅为可见输出与上游显示局部占位
- E14｜/modeling/products/:productId｜错误｜产品详情｜读取可见输出与上游失败时给安全原因及恢复入口
- E15｜/modeling/products/:productId｜0 条｜产品详情｜按输出定位无结果时可清空条件
- E16｜/modeling/products/:productId｜成功｜产品详情｜显示可见输出与上游并可核对来源
- E17｜/modeling/products/:productId｜部分｜产品详情｜来源缺失时标明未知水位
- E18｜/modeling/products/:productId｜主动作｜产品详情｜查看该产品的运行
- E19｜/modeling/products/:productId｜决定信息｜产品详情｜生效及候选版本
- E20｜/modeling/products/:productId｜无权限｜产品详情｜提示申请所需能力，隐藏未获权的具体资源
- E21｜/modeling/runs｜首访｜运行列表｜展示最近一天的运行的可见范围
- E22｜/modeling/runs｜空｜运行列表｜成功读取但暂无最近一天的运行时说明原因
- E23｜/modeling/runs｜加载｜运行列表｜仅为最近一天的运行显示局部占位
- E24｜/modeling/runs｜错误｜运行列表｜读取最近一天的运行失败时给安全原因及恢复入口
- E25｜/modeling/runs｜0 条｜运行列表｜按产品与环境筛选无结果时可清空条件
- E26｜/modeling/runs｜成功｜运行列表｜显示最近一天的运行并可核对来源
- E27｜/modeling/runs｜部分｜运行列表｜未获得完整范围时不显示总数
- E28｜/modeling/runs｜主动作｜运行列表｜定位失败步骤
- E29｜/modeling/runs｜决定信息｜运行列表｜环境及首次阻断项
- E30｜/modeling/runs｜无权限｜运行列表｜提示申请所需能力，隐藏未获权的具体资源
- E31｜/modeling/runs/:runId｜首访｜步骤与日志｜展示本次任务尝试的可见范围
- E32｜/modeling/runs/:runId｜空｜步骤与日志｜成功读取但暂无本次任务尝试时说明原因
- E33｜/modeling/runs/:runId｜加载｜步骤与日志｜仅为本次任务尝试显示局部占位
- E34｜/modeling/runs/:runId｜错误｜步骤与日志｜读取本次任务尝试失败时给安全原因及恢复入口
- E35｜/modeling/runs/:runId｜0 条｜步骤与日志｜按日志级别筛选无结果时可清空条件
- E36｜/modeling/runs/:runId｜成功｜步骤与日志｜显示本次任务尝试并可核对来源
- E37｜/modeling/runs/:runId｜部分｜步骤与日志｜过期日志不抹除运行摘要
- E38｜/modeling/runs/:runId｜主动作｜步骤与日志｜切换尝试
- E39｜/modeling/runs/:runId｜决定信息｜步骤与日志｜错误码和业务影响
- E40｜/modeling/runs/:runId｜无权限｜步骤与日志｜提示申请所需能力，隐藏未获权的具体资源
- E41｜/overview｜首访｜概览待办｜展示获权加工待办的可见范围
- E42｜/overview｜空｜概览待办｜成功读取但暂无获权加工待办时说明原因
- E43｜/overview｜加载｜概览待办｜仅为获权加工待办显示局部占位
- E44｜/overview｜错误｜概览待办｜读取获权加工待办失败时给安全原因及恢复入口
- E45｜/overview｜0 条｜概览待办｜按待办范围查看无结果时可清空条件
- E46｜/overview｜成功｜概览待办｜显示获权加工待办并可核对来源
- E47｜/overview｜部分｜概览待办｜组件断连不影响现有概览
- E48｜/overview｜主动作｜概览待办｜进入异常列表
- E49｜/overview｜决定信息｜概览待办｜来源时间与可信计数
- E50｜/overview｜无权限｜概览待办｜提示申请所需能力，隐藏未获权的具体资源
- E51｜/ops/calls｜首访｜调用监控｜展示加工接口调用的可见范围
- E52｜/ops/calls｜空｜调用监控｜成功读取但暂无加工接口调用时说明原因
- E53｜/ops/calls｜加载｜调用监控｜仅为加工接口调用显示局部占位
- E54｜/ops/calls｜错误｜调用监控｜读取加工接口调用失败时给安全原因及恢复入口
- E55｜/ops/calls｜0 条｜调用监控｜按工具筛选无结果时可清空条件
- E56｜/ops/calls｜成功｜调用监控｜显示加工接口调用并可核对来源
- E57｜/ops/calls｜部分｜调用监控｜缺少外部运行时保留本地调用
- E58｜/ops/calls｜主动作｜调用监控｜查看请求
- E59｜/ops/calls｜决定信息｜调用监控｜接口耗时与裁决
- E60｜/ops/calls｜无权限｜调用监控｜提示申请所需能力，隐藏未获权的具体资源
- E61｜/admin/ops-steps｜首访｜运维步骤｜展示本地操作步骤的可见范围
- E62｜/admin/ops-steps｜空｜运维步骤｜成功读取但暂无本地操作步骤时说明原因
- E63｜/admin/ops-steps｜加载｜运维步骤｜仅为本地操作步骤显示局部占位
- E64｜/admin/ops-steps｜错误｜运维步骤｜读取本地操作步骤失败时给安全原因及恢复入口
- E65｜/admin/ops-steps｜0 条｜运维步骤｜按操作号搜索无结果时可清空条件
- E66｜/admin/ops-steps｜成功｜运维步骤｜显示本地操作步骤并可核对来源
- E67｜/admin/ops-steps｜部分｜运维步骤｜丢行有提示
- E68｜/admin/ops-steps｜主动作｜运维步骤｜查看批次
- E69｜/admin/ops-steps｜决定信息｜运维步骤｜本地重载结果
- E70｜/admin/ops-steps｜无权限｜运维步骤｜提示申请所需能力，隐藏未获权的具体资源
- E71｜/connections｜首访｜连接概览｜展示可见连接能力的可见范围
- E72｜/connections｜空｜连接概览｜成功读取但暂无可见连接能力时说明原因
- E73｜/connections｜加载｜连接概览｜仅为可见连接能力显示局部占位
- E74｜/connections｜错误｜连接概览｜读取可见连接能力失败时给安全原因及恢复入口
- E75｜/connections｜0 条｜连接概览｜按连接查找无结果时可清空条件
- E76｜/connections｜成功｜连接概览｜显示可见连接能力并可核对来源
- E77｜/connections｜部分｜连接概览｜未探测时标未知
- E78｜/connections｜主动作｜连接概览｜核对接入能力
- E79｜/connections｜决定信息｜连接概览｜接入与加工能力分开
- E80｜/connections｜无权限｜连接概览｜提示申请所需能力，隐藏未获权的具体资源
- E81｜/connections/enabled-tables｜首访｜启用表范围｜展示获权表的可见范围
- E82｜/connections/enabled-tables｜空｜启用表范围｜成功读取但暂无获权表时说明原因
- E83｜/connections/enabled-tables｜加载｜启用表范围｜仅为获权表显示局部占位
- E84｜/connections/enabled-tables｜错误｜启用表范围｜读取获权表失败时给安全原因及恢复入口
- E85｜/connections/enabled-tables｜0 条｜启用表范围｜按表查找无结果时可清空条件
- E86｜/connections/enabled-tables｜成功｜启用表范围｜显示获权表并可核对来源
- E87｜/connections/enabled-tables｜部分｜启用表范围｜不可见来源不泄露
- E88｜/connections/enabled-tables｜主动作｜启用表范围｜查看来源范围
- E89｜/connections/enabled-tables｜决定信息｜启用表范围｜是否可参与加工
- E90｜/connections/enabled-tables｜无权限｜启用表范围｜提示申请所需能力，隐藏未获权的具体资源
- E91｜/catalog｜首访｜语义资产｜展示获权资产的引用的可见范围
- E92｜/catalog｜空｜语义资产｜成功读取但暂无获权资产的引用时说明原因
- E93｜/catalog｜加载｜语义资产｜仅为获权资产的引用显示局部占位
- E94｜/catalog｜错误｜语义资产｜读取获权资产的引用失败时给安全原因及恢复入口
- E95｜/catalog｜0 条｜语义资产｜按资产搜索无结果时可清空条件
- E96｜/catalog｜成功｜语义资产｜显示获权资产的引用并可核对来源
- E97｜/catalog｜部分｜语义资产｜失联时保留语义资产
- E98｜/catalog｜主动作｜语义资产｜查看关联产品
- E99｜/catalog｜决定信息｜语义资产｜来源及数据截至
- E100｜/catalog｜无权限｜语义资产｜提示申请所需能力，隐藏未获权的具体资源
- E101｜/metrics｜首访｜指标清单｜展示指标对应产物的可见范围
- E102｜/metrics｜空｜指标清单｜成功读取但暂无指标对应产物时说明原因
- E103｜/metrics｜加载｜指标清单｜仅为指标对应产物显示局部占位
- E104｜/metrics｜错误｜指标清单｜读取指标对应产物失败时给安全原因及恢复入口
- E105｜/metrics｜0 条｜指标清单｜按指标查找无结果时可清空条件
- E106｜/metrics｜成功｜指标清单｜显示指标对应产物并可核对来源
- E107｜/metrics｜部分｜指标清单｜缺少映射时保留原指标
- E108｜/metrics｜主动作｜指标清单｜查看指标来源
- E109｜/metrics｜决定信息｜指标清单｜口径和版本
- E110｜/metrics｜无权限｜指标清单｜提示申请所需能力，隐藏未获权的具体资源
- E111｜/publish/workbench｜首访｜发布工作台｜展示加工待审批次的可见范围
- E112｜/publish/workbench｜空｜发布工作台｜成功读取但暂无加工待审批次时说明原因
- E113｜/publish/workbench｜加载｜发布工作台｜仅为加工待审批次显示局部占位
- E114｜/publish/workbench｜错误｜发布工作台｜读取加工待审批次失败时给安全原因及恢复入口
- E115｜/publish/workbench｜0 条｜发布工作台｜按批次定位无结果时可清空条件
- E116｜/publish/workbench｜成功｜发布工作台｜显示加工待审批次并可核对来源
- E117｜/publish/workbench｜部分｜发布工作台｜缺证据只阻断该批次
- E118｜/publish/workbench｜主动作｜发布工作台｜复核范围
- E119｜/publish/workbench｜决定信息｜发布工作台｜角色、行权键和证据
- E120｜/publish/workbench｜无权限｜发布工作台｜提示申请所需能力，隐藏未获权的具体资源
- E121｜/publish/history｜首访｜发布记录｜展示已处理的批次的可见范围
- E122｜/publish/history｜空｜发布记录｜成功读取但暂无已处理的批次时说明原因
- E123｜/publish/history｜加载｜发布记录｜仅为已处理的批次显示局部占位
- E124｜/publish/history｜错误｜发布记录｜读取已处理的批次失败时给安全原因及恢复入口
- E125｜/publish/history｜0 条｜发布记录｜按版本查找无结果时可清空条件
- E126｜/publish/history｜成功｜发布记录｜显示已处理的批次并可核对来源
- E127｜/publish/history｜部分｜发布记录｜待补回执单列
- E128｜/publish/history｜主动作｜发布记录｜查看关联审批
- E129｜/publish/history｜决定信息｜发布记录｜审批主体及重载
- E130｜/publish/history｜无权限｜发布记录｜提示申请所需能力，隐藏未获权的具体资源
- E131｜/admin/audit｜首访｜访问日志｜展示获权问询的可见范围
- E132｜/admin/audit｜空｜访问日志｜成功读取但暂无获权问询时说明原因
- E133｜/admin/audit｜加载｜访问日志｜仅为获权问询显示局部占位
- E134｜/admin/audit｜错误｜访问日志｜读取获权问询失败时给安全原因及恢复入口
- E135｜/admin/audit｜0 条｜访问日志｜按交接单定位无结果时可清空条件
- E136｜/admin/audit｜成功｜访问日志｜显示获权问询并可核对来源
- E137｜/admin/audit｜部分｜访问日志｜无运行权时隐藏跳转
- E138｜/admin/audit｜主动作｜访问日志｜查看交接步骤
- E139｜/admin/audit｜决定信息｜访问日志｜请求号及权限裁决
- E140｜/admin/audit｜无权限｜访问日志｜提示申请所需能力，隐藏未获权的具体资源
- E141｜/admin/config-audit｜首访｜配置审计｜展示消费授权变更的可见范围
- E142｜/admin/config-audit｜空｜配置审计｜成功读取但暂无消费授权变更时说明原因
- E143｜/admin/config-audit｜加载｜配置审计｜仅为消费授权变更显示局部占位
- E144｜/admin/config-audit｜错误｜配置审计｜读取消费授权变更失败时给安全原因及恢复入口
- E145｜/admin/config-audit｜0 条｜配置审计｜按批次查找无结果时可清空条件
- E146｜/admin/config-audit｜成功｜配置审计｜显示消费授权变更并可核对来源
- E147｜/admin/config-audit｜部分｜配置审计｜外部断连仍有本地审计
- E148｜/admin/config-audit｜主动作｜配置审计｜核对授权差异
- E149｜/admin/config-audit｜决定信息｜配置审计｜提交和审批主体
- E150｜/admin/config-audit｜无权限｜配置审计｜提示申请所需能力，隐藏未获权的具体资源

## 交互评审

- Q1 主任务能否从页头和主工作区开始，而不必先读 Spec：通过
- Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突：通过
- Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因：通过
- Q4 决定信息是否足够；截断或隐藏时能否看见原因：通过
- Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节：通过
- Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance：通过
