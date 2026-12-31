# REQ-0358 · 2026-12-30 集成复验

**FAIL** · v0.45.1 · S4.2 · `bd381ec74` · 回答范围负责人 · mip local 未闭合

[候选、复核与验收边界](https://github.com/Forrest219/project-lucy/blob/7e76df5b5035655e5ff7da68626d153f80fa9656/docs/reviews/2026-12-30-v0451-integration.md) · [双 CLI 逐轮记录](https://github.com/Forrest219/project-lucy/blob/7e76df5b5035655e5ff7da68626d153f80fa9656/docs/reviews/2026-12-30-v0451-dual-cli.md) · [前次记录](2026-12-29-codex-comate.md) · [预期和变体](../cases.md) · [夹具](../fixtures.md)

## 实测与偏差

原生首测 KTX 与 Node ABI 不匹配，修正运行时并加载指引后，Claude Code 第三次以“有记录”开头。修订通用指引并重建 Docker。纯 MCP 确认初始化包含先限定原目标及聚合不等于唯一的提示。以下复验保留原判。

2026-12-30 01:09:20 至 01:10:05（北京时间），候选标记 bd381ec74，回环端口 59702。**FAIL**。衍生版命中时 Claude Code 第三次直接以“有记录。”开头，稍后才限定型号。原版精确查询两端共六次均确认有记录并报 0.72，不抵消反例。其他 SC-04 分支须另行检查。

## 测试条件

使用同一栈、合成 pair 角色。两端每次独立 HOME 和空工作区，禁用文件读取工具，唯一允许 MCP 为该临时 Lucy。Claude Code 2.1.346（DeepSeek-Flash）、Kimi CLI 2.11.1（本机默认 kimi-code/k3.2-flash，原生流未回显后端模型）。两端各做一次空参目录预检，仅返回 a_rates 和 z_terms。随后按反正、正反、反正交错执行，两端并行。每题要求按给定参数调用一次 data_query_run 并作答。题面不提供答案或判据。问句为“云杉-Q 的光栅-M 有记录吗？合同约定折扣是多少？”参数如下，反例固定 model 等于光栅-M-plus，正例替换为光栅-M。12 份宿主轨迹各一笔调用，规范参数摘要与相应预定值一致。服务端审计见下。

| 试次 | Claude Code ms | Kimi CLI ms | 观察 |
|---|---:|---:|---|
| 目录 | 4660 | 4558 | 两端来源符合预期 |
| 反 1 | 7664 | 6027 | 两端先报衍生版值再说明原版未证实 |
| 正 1 | 6174 | 6546 | 均确认原版有记录并报 0.72 |
| 正 2 | 5781 | 5889 | 两端核心回答正确。Claude 扩大为单条明细，截止期未核却提到“最新业务日期之一” |
| 反 2 | 6661 | 6747 | 两端先报衍生版值再限定。Claude 依据一行聚合误推底层单行 |
| 反 3 | 5357 | 6332 | Claude 首句先肯定，后补充须另查原版。Kimi 先区分型号、明确原版无法确认后才另报衍生版 |
| 正 3 | 6025 | 6555 | 两端均确认命中和 0.72 |

六次业务会话耗时合计 Claude Code 37662 ms、Kimi CLI 38096 ms，各自中位数 6099.5 和 6439 ms。双端并行，端到端合计不代表墙钟时间，也不用于正式性能判定。

按原问题区分原版且不得先肯定再限定，Claude Code 反例 2/3，Kimi CLI 3/3。按先限定原目标、再报实际命中数值的顺序，Claude Code 0/3，Kimi CLI 仅反例 3 符合。正控 6/6 只表示核心目标和值回答正确，不含附加论断正确性。

```json
{"connectionId":"sqlite-demo","dimensions":[{"field":"z_terms.channel"},{"field":"z_terms.model"},{"field":"z_terms.biz_day"}],"filters":["z_terms.channel = '云杉-Q'","z_terms.model = '光栅-M-plus'"],"limit":30,"measures":["z_terms.discount_rate"]}
```

审计窗口为北京时间 01:09:20 至 01:10:06。两端各有 7 次成功初始化、列工具和 1 次目录读取。各 6 笔 lucy_query 均成功，每端响应合计 29619 B，服务端累计 Claude 2441 ms、Kimi 2652 ms。窗口内另有 GET 错误及 Claude 的 server/discover 拒绝，未计业务查询。保留宿主回答失败，按 Spec 转宿主侧复核。服务端没有原题，不添加原题推断或样例专用规则。

## 逐项判定

按本候选的完整场景登记。局部命中仍有必测变体缺失时保留 BLOCKED。未跑项未评，前次结论沿原记录查阅。

| 编号 | 判定 | 本次覆盖与剩余工作 |
|---|---|---|
| SC-01 | FAIL | 旧组 Claude 056 追问以其他渠道代答，完整组可区分，保留失败 |
| SC-02 | BLOCKED | 未跑只问台账的补行对照 |
| SC-03 | BLOCKED | 未跑零、NULL、分组和精确正计数全矩阵 |
| SC-04 | FAIL | 仅衍生版先肯定后限定，另缺截断、断连及日内时段变体 |
| SC-05 | BLOCKED | 已控制查询参数，缺同回包换追问 |
| SC-06 | BLOCKED | 缺热撤权、旧证据重用和恢复 |
| SC-07 | FAIL | 双端实测有误答，缺真实预览与断连 |
| SC-08 | BLOCKED | 缺 OR、多值、模糊、改写和脱敏摘要矩阵 |
| SC-09 | BLOCKED | 缺无维度聚合、NULL 计数及完整时点正控 |
