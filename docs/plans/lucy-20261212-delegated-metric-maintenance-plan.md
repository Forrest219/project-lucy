# 指标日常维护职责分授与受控状态变更 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 | Plan |
| 版本 | v0.3 |
| 日期 | 2026-12-25 |
| 状态 | S2｜终稿已确权（v0.3，2026-12-25 二轮源码级独立终审裁决 READY，见[独立终审记录](../reviews/2026-12-25-req0253-s2-independent-review.md)）；设计冻结，未获本功能运行开发授权；未执行 UAT |
| 本次优化计划版本 | v0.45.0 |
| 本次优化批次 | P0 |
| 授权边界 | 委托人批准 0.45 第二批套件补齐缺口并终稿确权；本次不实现、不启动环境、不执行 UAT，未获 S3 开发授权。下列施工与验证均是后续计划 |
| 验收 | [Spec](../specs/lucy-20261212-delegated-metric-maintenance-spec.md) SC-01–SC-08；全部未执行 |

## 目标

指标日常维护职责分授与受控状态变更；承接CIO／系统运维／数据Ops／Explorer的场景，保留原合法主路径和既有已收口合同。

## 开工前置

1. 独立终稿确权、明确运行开发与验证授权；计划版本不是开工口令。
2. 核对相关Spec现值、候选代码／配置与旧协议面，冻结适配和回滚边界。
3. 最低充分夹具lean、复用已有卷；已有S4／S5历史证据不冒充本增量证据。
4. **上游代码落地前置**：先等 `REQ-0251`（含 `admins.yaml` `duty_policy`、独立站点端点能力注册表与 241 条路由分类；WebUI-only 能力不塞入 MCP `TOOL_REGISTRY`）与 `REQ-0262` Wave P0（连接 ID 规范化）就绪；在 `.ktx-ui/audit.sqlite` 新增跨面共享操作表 `shared_operations`/`shared_operation_plans`，主键统一采用 `(instance_binding, account:<account_uid>, op.metric.maintenance, idempotency_key)`（对齐 `request-actor.ts:123-127`）。
5. **存储与路由改造前置**：改造 `metrics.ts`（`binding-options`/`health` 切 `loadSourceMapSnapshot()`、排除 `platform-telemetry`/`lucy-ops`、`healthCache` 主体隔离、`PUT` 防省略 `binding` 误清、`config_change_log`）与 `metric-store.ts`（跨进程文件域锁 + `fsync` + `metric-catalog-generation.json` + `.metric-move-<operation_id>.json` 与 `shared_operations` 交叉对账及 `.corrupt` 受控恢复入口）；未取得局部故障证据前不得激活 `enforced` 新写面。

## 后续实施步骤（本次不执行）

1. 冻结0.42／legacy的实际API、Schema、导入和未完成基础差异；0.45仅在已确认的enforced策略代启用。列清原合同验收编号，不用MC-Gxx占位掩盖缺口，不吞并基础存储／Excel合同。
2. 按Spec完整矩阵设计所有不存在／draft／certified／deprecated／删除转移，以及正文＋状态＋绑定＋移动复合差异；逐目标完整授权。为只持draft.update、仅生命周期动作、完整合法复合能力分别设置正负身份。
3. 将所有读面接到同一scope投影：列表items/domains/counts/errors、详情、health及binding-options；计数／搜索先取授权全集。候选明确metric上下文和source.metadata范围；缺候选不阻断合法unbound草稿，保存回包不能成为读泄露口。
4. 固定原路由dryRun位置及冲突规则、preview.operation_id、确认header、单个强If-Match和新建If-None-Match条件。普通草稿只加自动生成的幂等key，不增加强制预演往返或人工审批。
5. 对接0252共享operation和稳定key。原列表／详情的operation_id query先分派receipt，再查当前指标；已完成PUT或DELETE重放先查旧操作、当前授权及指纹，不再次用旧revision与已变更对象CAS。pending／恢复中不得另起key重复执行。
6. 先持久认领与意图再产生文件效果，后确认目录代与终态；三处局部故障分别设计：认领后未写、目标已写／源未删、全部效果成立／终态未写。读者不见半移动，重启恢复核对before/after摘要，合法接手者和受影响范围恢复入口必须可达。
7. 原metrics页面按实际身份投影动作，走Excel草稿、纠错、绑定、状态维护与复读；预演失效保留表单并在原入口重验，未知结果提供同operation查回，删除成功不靠404判断。不新增导航、分页Tab或MCP维护工具。
8. 设计前台浏览器计时及同窗普通问数对照，逐条挂SC-01–08。完整运行、故障注入、造数与浏览器验证只在后续另获授权时执行；本轮全部停留在设计。

## 验收设计的重点证伪

| 验收 | 后续独立证据，不在本轮执行 |
|---|---|
| SC-01／02 | 账号UID与不同scope的指标／来源正反样本；目录计数、健康冲突、候选和原文哨兵均不能越界；Owner只有发权身份时不能执行指标维护，自授合法范围后可用 |
| SC-03 | 生命周期矩阵逐格及复合差异；POST直接certified、撤回认证、draft废弃、deprecated正文维护、状态＋正文＋绑定／移动分别命中准确能力集合 |
| SC-04／05 | 跨域两键和每行导入授权；半移动／新冲突／撤权／引用代次变化负控。原I/O部分成功与授权越界整批零写是不同类型，不能互相替代 |
| SC-06／07 | dryRun→operation_id→CAS→认领→效果→回执的字段链；成功PUT旧revision重放、成功DELETE后receipt、同key换action、同计划换key、丢回包／重启与三处故障；撤权后的receipt.read只读不继续写 |
| SC-08 | 原UI的合法维护与拒绝恢复均完成，E1–E9全覆盖；浏览器与API、人工与机器处理时间分列，同窗MCP问题由独立参考数证明成交 |

每组证据同时保留候选、有效策略代、目标规范键、scope与操作ID；不能只以两个产品读数相等证明正确。若基础存储协议或合法恢复入口尚未具备，保持具体缺口，不伪造可运行命令、自动恢复或PASS。

## 验收

按Spec SC-01–SC-08逐项记录正反结果、实际身份／范围／候选及请求关联，未知不能冒充通过。工程门禁和功能合同出口分别保留，整候选旅程归发布取证。无运行代码的本轮只做strict文档校验、术语与链接检查。

## 浏览器验证

- 路由：/metrics
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9
- 证据：未执行

## 完成定义

本次交付为可评审的Spec／Plan与v0.45.0标签，既有阶段与测试结果不抬升。未来开发完成须有相同候选上的合同出口、必要局部故障证明和真实用户入口证据，方按治理推进阶段；本条收口不表示可上线。

## 风险

- 新约束截断旧合法路径：先预检、提供同部署实况可达迁移／恢复，并纳入正反SC。
- 重命名或模板混淆真实权限：能力／对象完整匹配，旧新协议与持久状态对账。
- 设计文档被当成已实现：本轮无代码、无UAT，未来证据单独登记，不补写PASS。
