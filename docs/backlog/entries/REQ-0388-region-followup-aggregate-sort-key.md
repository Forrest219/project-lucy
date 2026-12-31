# REQ-0388 区域追问中 Agent 生成未声明的聚合排序短名

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0388 |
| 类型 | 问数体验观察，来自 REQ-0376 验收 |
| 阶段 | S0｜暂不独立立项，已以既有问数指导文案收敛并复验（PR #355）；若真实业务仍频繁复现再进入 S1 |
| 优先级 | 待评估，不入既有核心分母 |
| 目标版本 | — |
| 授权边界 | 2027-01-01 委托人批准暂不独立立项，授权将三处既有问数指导与工具参数说明文案作为独立小改动落地（PR #355，不改权限、不改 REQ-0284 排序护栏、不并入 REQ-030-113）。 |
| 跟进 | 问数代理维护者维护工具说明与指导文案，MIP 套件维护者复验。责任按模块登记，未指定个人 |

## 来源与背景

- 任务来自 [P1-54 原题 QB-FOLLOW-02](../../../scripts/e2e/contracts/mcp-upgrade-journeys.yaml#L355)。只读用户在同一会话询问 2025 年 11 月销售额、区域拆分、各区利润率。用户没有要求排序。样本来自合成验收环境，未推算客户发生率。
- 现象：[首轮证据](../../qa/uat/suites/self-identity/runs/2027-01-01-req0376.md)、[正反序对照](../../qa/uat/suites/self-identity/runs/2027-01-01-req0376-attribution.md)与[受控反序复验](../../qa/uat/suites/self-identity/runs/2027-01-01-req0376-controlled.md)显示，模型在 `measures` 正确选择了 `superstore_orders.total_sales`（或 `superstore_orders.profit_margin`），却在 `order_by` 中写未声明的短名 `total_sales`（或 `profit_margin`），触发 [REQ-0284](REQ-0284-orderby-dimension-alias-and-error-envelope-consistency.md) 的 `invalid_arguments` 分组排序保护。主干与 REQ-0376 候选均出现同一现象；改正后可取数，但额外多一次工具调用。候选另一次未限定来源的聚合表达式与确定性问数时延差均不计入本项。
- 根因定位（2027-01-01）：
  1. canonical 角色感知握手下发的是 [mcp-proxy.ts](../../../webui/server/proxy/mcp-proxy.ts) `databaseQueryGuide()`，而非 `data-qa-instructions.md` 正文。该函数明确指出了 `measures` 用 `source.measure`、`segments` 用 `source.segment`，唯独未提及 `order_by`。
  2. `order_by` / `orderBy` 的 `inputSchema.description` 原文写为 `source.column, measures[].name`，易误导模型将字符串度量 `source.measure` 截短为 `total_sales`。
  3. [tool-registry.ts](../../../webui/server/mcp/tool-registry.ts) `data_query_run` 描述未写明排序字段须重复完整 `source.measure`／`source.dimension`、勿写未声明短名。

## 2027-01-01 既有指导收敛与反序对照复验（PR #355）

仅调整上述三处既有提示与工具参数说明文案（另同步 [data-qa-instructions.md](../../../webui/config/data-qa-instructions.md) 保持 legacy 一致），**零权限放宽、零分组规则改动**，以同环境、同数据卷、同校准只读身份（`uat_compat_p154_readonly`）、Claude Code 2.1.346 + DeepSeek-Flash 在 `FOLLOW_REGION_WARM` 上执行对照复验：

| 组别 | 窗口与顺序 | 旅程通过 | 逐轮答案正确 | 排序短名被拒次数 | 结论 |
|---|---|---:|---:|---:|---|
| 基线（未改文案） | C01、C02、B03、B04 | 3 / 12（25%） | 36 / 36 | 9 次（同轮反序 B03=1/3、B04=1/3） | 存量高频复现 |
| 仅改 `data-qa-instructions.md`（安慰剂对照） | G01、G02 | 0 / 6（0%） | 18 / 18 | 6 次 | 证实 canonical 握手不下发该文件正文 |
| 补齐三处既有指导文案（V2） | V01 → B03 → V02 → B04（V01+V02） | **6 / 6（100%）** | **18 / 18** | **0 次** | 6 会话 12/12 次聚合排序均写出完整 `superstore_orders.total_sales` / `superstore_orders.profit_margin`，墙钟 21.4–31.4s；与合并基线 Fisher 精确检验双侧 p = 0.009 |

负控核对：`hasUnprovenAggregateOrder` 对 `measures: ["superstore_orders.total_sales"]` 配 `order_by: [{"field": "total_sales"}]` 仍严格返回拒绝，配完整 `superstore_orders.total_sales` 放行，[REQ-0284](REQ-0284-orderby-dimension-alias-and-error-envelope-consistency.md) 护栏未放松。

## 后续触发条件（何时升级 S1）

- 维持 **S0**，不独立立项，不并入 [REQ-030-113](REQ-030-113-query-argument-normalization.md)（113 负责唯一来源自动补全与多来源歧义修复，不承担结果别名猜测）。
- 仅当真实业务问数或版本候选完整 MIP 在上述文案生效后，仍频繁出现未声明聚合排序短名拒绝且影响体验时，再按 [先验证问题，再扩大投入](../../governance/DEVELOPMENT.md#problem-validation) 升级 S1。进入版本候选时由 MIP 负责人按原合同复测，失败仍按原门禁处置。

[常青需求池](../README.md) · [受影响的功能验收](../../qa/uat/suites/self-identity/cases.md) · [问询性能判据](../../specs/lucy-20261123-mcp-inquiry-performance-baseline-spec.md#L152)
