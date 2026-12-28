# 读取来源时按权限显示关联定义

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 产品缺陷修复 Spec / v1.0 / 2026-12-28 |
| 阶段 | S4.2 |
| 稳定 ID | REQ-0339 · P1 · 目标版本 `—` · 不入核心分母 |
| 状态 | S4.2｜v1.0 终稿已确权，2026-12-28 获授权并实施，[UAT 返工](../qa/uat/suites/req0339-read-source-join-visibility/runs/2026-12-28-lean-mcp/report.md)，SC-10 未通过 · [REQ-0341 联合复验](../qa/uat/suites/mcp-inquiry-performance/runs/2026-12-28-req0341/report.md)仍未通过 SC-10 |
| 独立终审 | [2026-12-28 R2 通过](../reviews/2026-12-28-req0339-s2-independent-review.md) · 遗留阻断 0 |
| 授权边界 | 2026-12-28 委托人批准 P1 独立立项、排查、设计及终稿确权。同日获 S3 四批开发及验收授权，通过后才收口 |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [愿景](../governance/vision.md) §1、5、6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) · [权限总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) |
| 架构对齐 | AUTH-02 · AUTH-03 · AUTH-06 · AUTH-08 · AR-05 · MCP §6.3 |
| 需求与证据 | [正文](../backlog/entries/REQ-0339-read-source-join-visibility.md) · [根因及三组对照](../reviews/2026-12-28-req0339-baseline.md) |
| 验收 | [UAT-SUITE-REQ0339-READ-SOURCE-JOIN-VISIBILITY](../qa/uat/suites/req0339-read-source-join-visibility/suite.md) · SC-01～10 |
| 实施计划 | [Plan](../plans/lucy-20261228-req0339-read-source-join-visibility-plan.md) |

## 产品取舍

任务：问数方通过纯 MCP 读取授权来源，识别可用关联和关联键，继续合法问询。
取舍：逐条核验关联，只隐藏无法证明可见的定义。保留主表和合法关系，不引入新授权、不要求用户切换到管理端。
可验证结果：同一订单来源按三种授权分别保留 0、1、2 条关联。直接拒绝、合法恢复和撤权后重读见 SC-01～10。

## 闭口层级

- 层级：功能合同
- 本条承诺：标准 `data_schema_get` 和兼容 `lucy_read_source` 的成功响应中，关联定义及其副本只能披露当前身份可见的目标和引用字段。
- 本条出口：SC-01～10 全部通过，保留改前失败、实测跑次与相应门禁证据。仅凭静态审查、单测或整段删光不收口。
- 不在本条出口：SQL 执行授权、跨源计算、目录新增能力、配置发布规则、人工自由文本的全局识别、上游 KTX 源码和 WebUI 改版。关联可见不授予查询权。
- 上线关系：本条收口不表示可上线。

## 1. 缺陷和适用边界

[调查记录](../reviews/2026-12-28-req0339-baseline.md)中，成功读取 A 的两个响应载体始终携带 B、C 两条关系。目录和直接读取遵循授权。原因是普通下行核验了主来源及其字段，未把关系引用的对象纳入相同裁决。影响包括关系目标、条件中的表名和字段名。没有证明行数据越权。

以权限总纲 v1.0 的完整分支、行域、字段与撤权规则为准。MCP v0.10-draft 仅引用已批准的注册表及兼容边界，不据草稿扩权。沿用 REQ-0282 的来源解析、REQ-0278 的受限元数据白名单及 REQ-0338 的拒绝反馈。无工具增删、配置迁移、导航或浏览器交互变更。

## 2. 输出合同

1. **同一次读取的事实。** 主来源先照旧完成规范化和 ACL。以当前身份、有效权限、连接、规范 schema／来源、字段曝光、语义发布代及撤权屏障组成请求内上下文。复用 `CoherentReadSourceBundle` 的索引和同代语义资料。不可把 `fullInventory`、管理员身份、模板、目录命中或物理表启用当成关联授权。护栏关闭时不得跳过投影。无既有快照时一次性取得等价同代事实，取不到时按第 6 条处理。
2. **判定单位为一条关系。** 仅处理主来源本地同代定义能证明的直接关系。按现行语义解析规则绑定 `to` 和 `on` 的每一个引用到唯一对象，限定同连接，完整身份由连接、schema、语义来源和物理表共同确定。不得靠字符串包含、裸表名匹配、选择第一个候选或推断一个跨连接关系。禁止递归展开目标的关系。数组及已支持的映射形态分别保序，映射键、关系名及 `on`、`sql`、`expr` 中的引用都属于披露内容。仅保留既有协议支持、与同代定义对应且能完整绑定的形式，多个条件成员必须全部合规。不得把发布校验的词元提取当成运行授权。
3. **授权和字段。** 主来源和每个目标分别满足现有读取来源的完整工具与对象授权，允许不同角色各自完整获授，禁止拆维度拼权。沿用 Agent 限制、行域合成与字段曝光。只有普通模式下双方都能披露关系且所有键均可见才放行。行域受限的主来源仍走原白名单，目标仅有受限元数据时不新增关系披露。对已裁列但引用键均可见的普通关系正常保留。任何未授权、停用、缺失、歧义、隐藏键、未知表达式、额外未绑定引用或定义不一致均整条省略，不退回裸条件。
4. **最小输出。** 受信任的本地关系提供规范名称和已验证条件，按既有协议保留必要的关系类型及有界枚举来源，不透传未经核验的扩展、标签、注释或原始文本。不得借此补发上游未提供的关系。相同关系只裁决一次，按原相对顺序保留。空关系移除 `joins`，不附被过滤数量、目标、原因或占位。无关联来源保持原成功语义。
5. **全部副本共同生成。** 在现有字段投影之后、任何响应提交之前，从同一安全模型重建所有出现的 `content[].text` 内 JSON／YAML、`structuredContent`、直接对象及已支持的嵌套副本。只输出协议允许的元数据，去掉原关系片段、未知副本、YAML 注释、锚点残留及可回显关系的扩展。两个载体关系列表冲突时仅保留共同可证部分，主对象冲突则拒绝。禁止只改第一段文字、把未解析载体原样发出或在上下文增强、追踪、缓存命中后重新拼回原文。独立编写的非关系说明不做任意名称替换。
6. **失败与合法恢复。** 单条关系证据不足时仅移除该条。无法证明关系集合但主来源可安全重建时返回无关系的有效主来源。主来源、授权一致性或完整载体无法证明时沿用既有安全错误（投影异常用 `field_exposure_unavailable`，受限模式沿用 `scoped_metadata_projection_failed`，撤权沿用原屏障），不得输出原文。用户仍能查授权目录，重试合法来源或直接进行允许的单表问询。隐藏关系不产生可枚举的不同错误。审计只记安全结果与内部固定分类，不新增未授权标识、条件、原始载荷或高基数标签。

## 核心流程（伪代码）

```text
read(request):
  ctx, main = existingResolveAndAuthorize(request)
  if denied: return existingDenial()
  raw = existingMetadataRead(main)
  model = typedDiscoveryAfterFieldAndRowProjection(raw, ctx)
  if unsafeMainOrUnparseableRequiredCopy(model): return safeFailure()
  visible = []
  for edge in commonDirectEdges(model.copies, ctx.localDefinition):
    bound = bindUniqueObjectsAndAllKeys(edge, ctx)
    if !bound or !canDiscloseRelation(main, bound, ctx): continue
    if !allTargetsAllowedForRead(bound, ctx) or !allKeysVisible(bound, ctx): continue
    visible.append(rebuildKnownFields(bound))
  body = rebuildAllCopiesAndFinalize(model, visible)
  if !safe(body): return safeFailure()
  return existingFencedCommit(body, ctx)  # 失效即作废，重验必须重算投影
```

不在循环内发工具调用、查数据库、逐条读盘或重建目录。按请求缓存已解析对象与字段判定，不跨身份复用最终结果。共享的基础事实沿用已有代际隔离。发布等待、重授权或重试后丢弃旧投影。涉及的主来源与关系目标均纳入授权依赖。最后一次上下文追加之后，有限响应的通用发送屏障必须覆盖最终正文与所有衍生副本，撤权成功后不得释放旧结果。对长度、深度和别名展开采用有界解析，超过既有预算按第 6 条处理。

## 3. 受影响画像

按[四画像](../governance/user-personas.md)核对。

| 画像 | 判定 | 变化与核对 |
|---|---|---|
| 问数方 | ↑ | 从看到不可用关系变为只见合法关系，单表与双表入口可继续使用，SC-01～04 |
| 治理方 | ↑ | 已配置对象和字段边界约束关联披露，SC-05、06 |
| 运维方 | ＝ | 不引入新配置与日志敏感内容，SC-08、10 |
| 管理层 | ＝ | 无新增授权或报表变更，可用性由 SC-03、09 佐证 |

## 4. 验收标准

[用例及证据矩阵](../qa/uat/suites/req0339-read-source-join-visibility/cases.md)为执行细则。以下全部必过。

| 编号 | 通过条件 |
|---|---|
| SC-01 | 只授权 A，读取 A 成功，完整响应无 B、C 的关系标识、条件和仅属于目标的字段 |
| SC-02 | 授权 A+B，仅 B 保留，可见关系的条件、方向、类型正确 |
| SC-03 | 授权 A+B+C，双关系完整保序，无关系来源、原有字段和合法问询可用 |
| SC-04 | 两个工具名、规范和物理名称入口结果一致，直接拒绝不变，目录与重读恢复成功 |
| SC-05 | 分角色完整授权与拆分拼权、受限行域及两端字段曝光正反对照正确 |
| SC-06 | 同名歧义、未知目标、不可证明的条件与复杂载体不误放，合法邻接关系不被误删 |
| SC-07 | 所有副本、异常载体、无快照路径均无原文回退，合法成功或固定安全失败符合 §2 |
| SC-08 | 并发身份、缓存、撤权与发布重验不混代，审计和衍生输出无新增泄露 |
| SC-09 | KTX、Hive、行域白名单与既有拒绝回归，Hive 元数据调用保持零 JDBC |
| SC-10 | 调用次数、成本和门禁达标，完成纯 MCP Day-0 及适用性能验证 |

## 5. 夹具与风险

最低充分档为本机 Docker `lean` 2C/4Gi，复用隔离卷或小批量自建。普通功能验证不使用万表。因涉及权限热路径，按 [MIP 分级](../governance/spec-and-ledger-governance.md) 强制关联受影响场景的[专项 MIP](../qa/uat/suites/mcp-inquiry-performance/suite.md)，执行档位依其合同。任一必做证据缺失均不得收口。
