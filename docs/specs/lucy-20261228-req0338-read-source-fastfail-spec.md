# REQ-0338 读取来源失败时的确定性快速失败 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0338 读取来源失败时的确定性快速失败 Spec |
| 文档类型 | 产品功能 Spec |
| 版本 / 日期 | v1.0 / 2026-12-28 |
| 稳定 ID | REQ-0338 |
| 需求台 | [REQ-0338](../backlog/entries/REQ-0338-read-source-fastfail.md) · P2 · 目标版本 `—` |
| 阶段 | S5 |
| 状态 | S5｜2026-12-28 功能合同已收口。按委托人授权，SC-01～03 及合法恢复通过后由 S3 经 S4 验收推进 S5，保留 P2，未排入版本 |
| 测试台 | [UAT-SUITE-REQ0338-READ-SOURCE-FASTFAIL](../qa/uat/suites/req0338-read-source-fastfail/suite.md) · [纯 MCP 跑次](../qa/uat/suites/req0338-read-source-fastfail/runs/2026-12-28-lean-mcp/report.md) |
| 授权边界 | 委托人批准修复「读取来源不存在时的反馈文案被通用信封覆盖」；不放宽任何权限或 fail-closed 语义 |
| 适用域 | 产品取舍、架构 |
| 对齐依据 | [需求正文](../backlog/entries/REQ-0338-read-source-fastfail.md) · [MCP 总纲](../design/design-2026-12-11-mcp-capability-architecture-spec.md) · [权限与授权总纲](../design/design-2026-12-12-permission-authorization-architecture-spec.md) |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-03 |
| 基于材料 | Lucy KSC MCP 直接探针（2026-12-28）：`data_schema_get` 传入不存在的 `sourceName` 时 `reason=source_not_found` 正确，但正文为通用「请求条件不完整／目标不唯一」。**更正**：首轮场景测试记录的「768,027 tokens、尝试直连数据库」未能复现——该转录被其他会话污染，且当时客户端处于审批被拒模式；干净重跑同一问题仅消耗 39,276 tokens 并给出正确答案。本条因此降级为文案确定性问题，不再声称行为失控 |
| 输出位置 | `docs/specs/lucy-20261228-req0338-read-source-fastfail-spec.md` |

## 闭口层级

- 层级：功能合同
- 本条承诺：当 `data_schema_get`／`lucy_read_source` 因来源不存在或无权访问而失败时，响应正文必须包含明确的「该来源不存在或不可访问」修复指引，并说明继续调整参数无法解决。
- 本条出口：SC-01–SC-03 对应单测与代理级断言全部通过；功能合同收口 ≠ 可上线。
- 不在本条出口：新增来源搜索能力；列出完整可用来源清单；修改 ACL／字段曝光／行策略判定；修改 `data_query_run` 的既有拒绝文案；WebUI 改动。
- 上线关系：本条收口不表示可上线。

## 产品取舍

任务：问数 Agent 读取来源失败后，需要知道如何查找当前角色可用的来源。
取舍：按 2026-12-28 的 P2 裁定，仅恢复专属提示，继续隐藏未授权对象，不新增搜索或纠错能力。
可验证结果：SC-01～03 验证错误码、处置提示与未授权表名保密，合法来源仍按当前角色读取。

## 1. 背景与问题

真实场景测试中发现：`data_schema_get` 传入不存在的 `sourceName` 时，响应的 `reason` 已正确为 `source_not_found`，但正文被渲染成通用 `input` 信封：

> 本次问询的请求条件不完整，或无法唯一确定目标。……请补全或修正请求条件……若目标仍不唯一，请指明要查询的数据来源。

该文案暗示「目标不唯一、再精确一点即可」，而事实是「该来源不存在」。文案与事实不一致，可能把调用方引向无意义的参数调整。

**影响范围更正**：干净重跑显示，Agent 面对不存在的表通常不会走到 `data_schema_get`，而是通过目录／指标／知识库检索后直接给出正确结论（39,276 tokens）。因此本条的实际影响是「文案不准确」，不是「行为失控」；早前记录的失控现象归因于被污染的测试过程，不作为本条依据。

对照：`data_query_run` 对不存在的来源会明确返回「请改用当前角色已授权的来源：…」，属于正确的快速失败。差异来自渲染路径——`respondGuardStop` 传入的专属 `repair` 文案被通用信封覆盖。

## 2. 修复内容

| 编号 | 改动 | 位置 |
|---|---|---|
| F-1 | 渲染失败信封时保留调用方提供的专属修复文案（沿用既有 `visiblePrefix` 机制） | `webui/server/proxy/mcp-proxy.ts` `respondGuardStop` |
| F-2 | `SOURCE_NOT_FOUND_MESSAGE` 改为确定性表述：说明来源不存在或无权访问，并明确「继续调整过滤条件或参数无法解决」 | `webui/server/proxy/read-source-resolution.ts` |

不改变任何拒绝条件、原因码或权限判定。

## 3. 核心流程（伪代码）

```text
on read_source_failure(resolution):
  if resolution.status == "source_not_found":
      repair = "未找到与请求匹配的语义来源，或该来源不在当前角色的授权范围内。"
              + "请先调用 lucy_catalog 查看当前角色已授权的来源后重试；"
              + "若目录中确无该来源，继续调整过滤条件或参数无法解决，请改用其他可用来源。"
  else:
      repair = existingRepairFor(resolution.status)      # 其余状态文案不变

  body = renderFailureBody(envelope, { reason }, { visiblePrefix: repair })
  #                                  ^^^^^^^^^^^^^^^^^^^^^ 关键：专属文案不被通用信封覆盖
  audit(outcome="denied", decisionReason=resolution.status)
  return body
```

**不变式**：`visiblePrefix` 只前置文案，不改变 `reason`、`data`、审计字段与拒绝语义。

## 4. 验收标准

| 编号 | 验收项 | 判定 |
|---|---|---|
| SC-01 | `data_schema_get` 传入不存在的 `sourceName` → `isError=true`、`reason=source_not_found`，正文含「未找到与请求匹配的语义来源」 | 必过 |
| SC-02 | 同一响应正文含「继续调整过滤条件或参数无法解决」，且不含误导性的「请补全或修正请求条件」作为唯一指引 | 必过 |
| SC-03 | 既有拒绝路径回归：未授权表仍返回 `source_not_found`、`errorDetail=target_acl_denied`，隐藏表名不出现 | 必过 |

## 5. 不在本条出口

- 列出完整可用来源清单（`data_query_run` 已有该能力，本条不复制）。
- 新增来源模糊搜索或自动纠正。
- 修改任何权限、曝光、行策略或 fail-closed 判定。

## 6. 风险

| 编号 | 风险 | 处置 |
|---|---|---|
| R-01 | 专属文案与通用信封同时出现，正文变长 | 接受；`visiblePrefix` 是既有模式（`filter_pushdown`、`measures_required` 同样使用） |
| R-02 | 文案变更影响既有断言 | 已跑 `mcp-proxy-acl`、`req0282-read-source-resolution`、`query-guardrails`、`mcp-proxy-trace` 回归 |

## 7. S5 收口记录

2026-12-28，[PR #286](https://github.com/Forrest219/project-lucy/pull/286) 代理 ACL、来源解析、查询护栏和代理追踪四组测试 65/65 通过，类型检查通过。[Day-0](../qa/uat/suites/req0338-read-source-fastfail/runs/2026-12-28-lean-mcp/report.md) 复现主干通用文案覆盖问题，候选标准名与兼容名均恢复专属指引。SC-03 以完整拒绝响应、代理内原因和脱敏审计摘要核实。成功响应中关联元数据的独立观察见 [REQ-0339](../backlog/entries/REQ-0339-read-source-join-visibility.md)，本合同未修改该路径。
