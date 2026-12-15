# 隐藏字段后仍可发现可见来源信息

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Spec / v1.0 |
| 日期 / 稳定 ID / 台账号 | 2026-12-14 / REQ-0272 / 无 |
| 终审 | [2026-12-14 定稿记录](../reviews/2026-12-14-hive-detail-final-review.md) |
| 目标版本 | [v0.42.3](../releases/v0.42.3-scope.md)（不入既有核心分母） |
| 架构对齐 | AUTH-03 · AUTH-06 · AUTH-08 · MCP §6.2 |
| 夹具档 | Docker lean，复用已核验数据卷，新增身份与故障小批量自建 |
| 阶段 | S4.1 |
| 状态 | S4.1｜v1.0 开发授权已获得，候选验收中 |
| 关联 | [需求](../backlog/entries/REQ-0272-visible-source-discovery.md) · [测试台](../qa/uat/INDEX.md) · [套件](../qa/uat/suites/hive-detail-recovery/suite.md) · [Plan](../plans/lucy-20261214-visible-source-discovery-plan.md) |

## 问题与决策

[HDP-11](../qa/uat/suites/hive-partition-upgrade/runs/2026-12-14-hive-detail-simulation/evidence/discover.log) 中隐藏 start_pv 后来源读取两次失败，另一表与同表日期仍能查询。恢复字段后读取恢复。继承 [REQ-030-012 D20–22、SC-21](lucy-20261107-semantic-source-field-exposure-spec.md)，补充可证明安全的成功路径。

现有 applyDiscoveryTrim 在第一个列数组成功时返回，未覆盖所有嵌套 YAML 形态。此为排查线索，先在合成数据上捕获失败分支，禁止把猜测当作已确认的泄露。

## 闭口层级

- 层级：功能合同
- 本条承诺：只隐藏一列时，合法用户仍能从来源说明选取其余可见字段并通过纯 MCP 查询。
- 本条出口：DS-01–DS-05 及对应自动化、同候选隔离复验和测试台证据。对照[模拟基线](../qa/uat/suites/hive-partition-upgrade/runs/2026-12-14-hive-detail-simulation/report.md)。
- 不在本条出口：真实环境升级、现场根因确认、发布放行、其他合同的完整验收。
- 上线关系：本条收口不表示可上线。

## 输出合同

1. 先执行对象授权。连接、Schema、来源、当前发布视图与暴露摘要必须一致，保留完整授权分支和行域。缺失或不唯一时拒绝。禁止用全局同名表、缓存旧正文或未发布文件兜底。
2. 保留现有 sourceName、yaml 形状及原生列数组。对标准返回、JSON 文本、结构化结果及 Hive 直连响应使用同一可见模型。JSON 与 SSE 按请求 ID 解包再编码，禁止跨事件拼接原文。无裁剪且授权完整的旧载荷保持兼容。
3. 需要裁剪时仅重建已知结构。以可信字段清单为准，保留可见字段顺序、名称、类型及已证明安全的语义。按依赖闭包处理派生列、度量、分段、关联和示例。引用不明的可选项整项省略。自由文本、注释、样例值不能按关键词替换后透传。安全粒度由 REQ-0271 投影，不得截短复合键充当新键。
4. 所有输出副本从同一模型生成。未知必需载体、重复键、危险 YAML 标签、别名展开超限、来源冲突、无法证明完整裁剪时返回 field_exposure_unavailable。禁止异常处理恢复原 body。无可见列时仅返回已获准来源身份、空列和无可用字段提示，不能承诺可执行。候选须验证既有消费端可解析空列。

DS-05 必须用冻结的旧 live_client.py 和真实宿主复测空列。原生列数组返回空数组，YAML 表达相同空集合。不得自动补全或提示可以查询全部字段。资产与客户端断言见联合用例。

## 核心流程（伪代码）

```text
authorizeObjectOrDeny(request)
view, exposure = pinCurrentSourceAndExposure(request)
envelope = decodeBoundedResponseOrDeny(request.id, response)
if exposure.requiresTrim:
    model = resolveTrustedColumnsAndDependencies(view, envelope)
    visible = projectAllowlistedModel(model, exposure)
    envelope = rebuildAllCarriersOrDeny(envelope, visible)
    assert noUnclassifiedCarrier(envelope)
recheckPolicyLeaseAndGenerationOrDiscard()
send(envelope)
```

裁剪失败只记录形态枚举和失败阶段。不得写原载荷。复用现有缓存隔离和发送屏障，禁止每次全库扫描。

## 验收判据

| 编号 | 必须观察到的结果 |
|---|---|
| DS-01 | 隐藏 start_pv 后连续两次读取成功，字段及依赖均不可见。直接选 dt 返回 5 行重复日期，另一表说明可用。恢复后原字段可见可查。 |
| DS-02 | 点名隐藏字段的解释与实查均拒绝且无上游执行。未授权表沿用原授权拒绝。行策略不因拥有可见列而放宽。 |
| DS-03 | 分别覆盖 YAML、列数组、双载体、多段文本、JSON、SSE 与 Hive 直连。用唯一哨兵搜索全部输出、错误与诊断，验证无漏出和可见字段无误删。 |
| DS-04 | 坏台账、错代、恶意或未知形状、并发撤权均无原文回退。恢复证明后同参成功。全可见、零可见和同名跨库分别验证。 |
| DS-05 | 目录示例与初始化示例复用同一暴露判定。原有无裁剪调用不增加前置工具，旧客户端可消费。 |

## 受影响画像

依据[画像规范](../governance/user-personas.md)按最差子面判定，以下为设计预期。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据 | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 整表说明不可读 | 可选合法列并直接查询 | 问数面 ↑／报告面 ＝，整体 ＝ | DS-01。固定报告 URL 未改 | — |
| P2 治理方 | 依赖裁剪难核对 | 可核对隐藏列与引用 | 语义口径面 ↑／权限授权面 ＝，整体 ＝ | DS-03。角色与行策略配置未改 | — |
| P3 运维方 | 读取失败原因混淆 | 区分载体异常与拒绝 | 运行观察面 ↑／交付运维面 ＝，整体 ＝ | DS-04。安装与恢复入口未改 | — |
| P4 管理层 | 原管理报表与角色范围 | 沿用 | 口径质量面 ＝／业务结果面 ＝ | 未改管理看板指标或对外报告 | — |

## Terminology Compliance

This feature follows [Lucy Product Terminology Standard](../../webui/docs/00-product-terminology-standard.md).

New terms: 无新增产品名。沿用来源粒度、原始明细、语义维护包和追踪 ID。协议枚举只用于机器判定。

## 交互合同豁免

- 原因：仅调整代理回包和受控诊断，不改变用户可见 WebUI 表面。
- 不改变：页面、导航、现有操作和角色入口。

## 修订记录

2026-12-14 · v1.0 完成联合设计复核，按委托人授权冻结功能合同与验收条件。

2026-12-14 · v0.3 补齐 SSE 与 Hive 直连真实链路判据。

2026-12-14 · v0.2 第一轮补齐空列、旧消费端及多载体验收。

2026-12-14 · v0.1 根据前线报告与隔离模拟建立增量合同，待评审。
