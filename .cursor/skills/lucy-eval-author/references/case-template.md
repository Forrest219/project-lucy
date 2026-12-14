# Canonical v1 Eval 模板

这是可解析的最小示例，示例 source／日期／工具映射应按目标实例替换并冻结；不包含真实业务结果。原事件题保留原参数，参数化题另列。离线示例不填未发现的工具断言；实例绑定后才按下文增加 required_tool。它只记录已确认的精确工具名，不能单独证明业务断言成立。

```yaml
lucy_eval_schema_version: 1
kind: lucy_eval_suite
suite_id: partition_detail_example_v1
domain: partition_detail_example
title: 分区明细任务示例
cases:
  - id: partition-preview-001
    case_type: single_turn
    skill_version: "20261212.1"
    semantic_version: candidate
    question: "查询已确认分区的一行原始明细，不汇总；说明实际来源和是否只是预览。"
    explanation: "从当前源定义确认字段和日期格式，独立对账请求列及多重集；不以计数或 MAX 代替明细。"
    expected_source: semantic_layer
    trace_required: true
    notes: "先绑定实际 tools/list；客户端带前缀时冻结完整映射，未知别名不得通过。"
```

## 增量断言

| 任务 | 必须额外核对 |
|---|---|
| 原始明细 | 原列序、类型及值，多重集重复次数，NULL／空串不混合；无排序前 N 行比较合法子集 |
| 预览围栏 | requested／effective limit、真实 workloadClass、实际数组和披露；预览不宣称完整 |
| 取全 | 可见工具、原来源资格、每批 batchId 去重、resumeToken 续取、分区累计、complete=true；unsupported 为原目标未完成 |
| 权限 | 未授权拒绝有效，同环境合法身份仍能完成对应主路径 |
| 业务口径 | 单位、分母、可加性、JOIN 基数及必要过滤；数值来源与适用范围明确 |

canonical parser 通过只证明导入形状；现有 runner 是否识别上述业务断言另留运行证据，不新增未实现的 assertion 类型冒充已执行。只有题目依赖 Wiki 时才补 context_required.keys。

## 有实际工具发现后才增加的片段

仅在目标实例实际 tools/list 已发现 lucy_query，且选定 runner 接受该精确映射时，向相应 case 增加以下片段；客户端带前缀时先冻结服务器名→客户端完整调用名的映射。没有实例时保留待验证，不复制示例名伪造发现。

```yaml
tool_assertions:
  - type: required_tool
    value: lucy_query
    reason: "已绑定实例的真实数据查询必须有成功工具结果。"
```

## 注记与执行约束

canonical v1 parser 不保留顶层 metadata／safety_contract；本模板不把它们作为导入后的安全合同。作者 revision、Lucy 候选、宿主、材料摘要和只读要求写在配套审阅说明，实际只读／权限由 Lucy Proxy 已有工具合同与运行身份裁决，执行器／适配器还需单独核验，文字只读注记不产生门禁。

| 项目 | 当前证明方式 |
|---|---|
| suite 形状、case 类型与问题 | 当前 canonical parser；不执行任何业务查询 |
| 精确工具调用 | 实例 tools/list＋已验证 runner 的调用与成功结果配对；未运行则 NOT RUN |
| 多重集、重复／NULL、rowCap、complete 终态 | 三线回归驱动和独立真值，或明确人工证据；不新增未实现的 YAML assertion 冒充执行 |
| 权限与合法主路径 | 相应真实身份负控及合法对照；正确 unsupported 与原取全目标分列 |

noop 适配器的 SKIPPED、parser 接受或进程退出0都不表示业务 PASS。
