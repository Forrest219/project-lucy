# UAT-SUITE-MCP-ROW-CAP-DISCLOSURE — MCP 行数围栏披露与分批取数

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-MCP-ROW-CAP-DISCLOSURE` |
| 总账 | REQ-0221 |
| 合同版本 | Spec／Plan v0.4（S2 终稿） |
| 关联 | [Spec](../../../../specs/lucy-20261209-mcp-row-cap-disclosure-spec.md) · [Plan](../../../../plans/lucy-20261209-mcp-row-cap-disclosure-plan.md) · [正文](../../../../backlog/entries/REQ-0221-mcp-row-cap-disclosure-and-batched-fetch.md) |
| 环境 | 隔离本机 Docker（独立 compose 项目与卷，不触碰 demo 数据卷）；真实纯 MCP；interactive 与 integration 两枚令牌；不要求浏览器 |
| 验收面 | `suite-faces.json`：`faces=[mcp]`、`tier=strict` |
| 结果 | **NOT RUN**（S2｜v0.4 终稿已确权（委托人 2026-12-09 明示「授权定稿」，无 Codex 终审；v0.4 三轮评审后未再复审）；未获开发授权。套件已登记，尚未执行。登记≠执行。≠ 功能合同收口；≠ 可上线） |

## 夹具与执行前置

开发授权获得后在隔离本机 Docker 构造。以下均为必做夹具；缺任一项，依赖它的用例记 BLOCKED，整套不得 PASS。令牌只存本机私有位置，跑次中只写令牌标签。

| 代号 | 定义与独立 oracle | 缺失时 |
|---|---|---|
| ID-I | `workloadClass=interactive` 的问数身份，可见并有权查询夹具来源 | 整套 BLOCKED |
| ID-G | `workloadClass=integration` 的问数身份，同上 | RCD-02 BLOCKED |
| P-A | 外部表四分区夹具，行数 500／1000／5000／20000，`id` 唯一；已发布单列主键 `id` | 整套 BLOCKED |
| P-C | 已发布复合键的来源（两列组成唯一键） | RCD-06 复合键臂 BLOCKED |
| P-N | 未发布可信行标识的来源（颗粒度仅为全列自动生成） | RCD-06 无键臂 BLOCKED |
| P-W | 宽行临界夹具：响应体积可调到 REQ-0119 字节背压阈值上下两侧 | RCD-07 BLOCKED |
| R | 行策略夹具：一条行策略与期望可见行集合，使授权视图行数小于请求上限 | RCD-03 授权视图臂 BLOCKED |
| O | 独立 oracle：数据库直查有序主键序列与按页切片、行数与重复业务值，不取自被测接口返回值 | 整套 BLOCKED |
| H | `ksxc` 载体，隔离配置，可导出工具调用日志 | RCD-05 BLOCKED（RCD-08 的服务端握手取证不依赖 H） |
| B | 基线镜像（同夹具），用于零退化与改前对照 | RCD-01、RCD-06、RCD-07、RCD-09 BLOCKED |

## 必做用例

| 用例 | Spec | 判据摘要 |
|---|---|---|
| RCD-R0 | 前置 | 记录镜像 ID、gitSha（含 dirty 标记）、KTX 版本、MCP 地址、各身份标签与 `workloadClass`；Docker healthy 且 health 数据真实 ready |
| RCD-01 | SC-01 | ID-I 以**原始 JSON-RPC** 在 P-A 的 5000 行分区请求 `limit=5000`：返回 1000 行；`answer_verifiability.rowCap` 在三载体一致（`requestedLimit=5000`、`effectiveLimit=1000`、`clamped=true`、`returnedRows=1000`、`mayHaveMore=true`）；`_meta.lucy.guardrails` 与 `_meta.lucy.result` 与 B 同请求逐项相等；另以合规 `limit=1000` 请求：`clamped=false`、`mayHaveMore=true` |
| RCD-02 | SC-02 | ID-G 在 P-A 的 20000 行分区请求 `limit=2500`：`clamped=false`、`returnedRows=2500`、`mayHaveMore=true`；请求 `limit=10000` 于 5000 行分区：`returnedRows=5000`、`mayHaveMore=false` |
| RCD-03 | SC-03 | 500 行分区 `limit=1000`：`returnedRows=500`、`mayHaveMore=false`、无 `batchHint`；R 使授权视图仅 500 行而请求 5000：`clamped=true`、`mayHaveMore=false`；聚合查询带 `rowCap` 且无 `batchHint`；聚合触顶 `mayHaveMore=true` 且无分页指令；上游标记截断（受控注入）而返回行数小于上限：`mayHaveMore=true`；返回行数不可得且无截断标记：`null`；`rowCap` 计算被注入失败：请求成交、块内为 `{mayHaveMore:null}`；截断标记存在而行数未知：`true` 且无游标指令 |
| RCD-04 | SC-04 | 倒序首屏臂：ID-I 先以 `id` 降序取一页，再按提示从首屏升序重新开始，最终序列与 O 逐项一致；游标主臂：ID-I 按 `batchHint` 在 P-A 的 5000 行分区游标分批：5 个数据页各 1000 行加 1 个空终止页；每页主键序列与 O 预先计算的切片逐页相等，合并后无重复无遗漏；前 5 页 `mayHaveMore` 不为 `false`；`batchHint` 引用的字段限定为来源限定名，游标值取自上页最后一行原值 |
| RCD-05 | SC-05 | 两个分区合计超过上限同查：`mayHaveMore` 不为 `false`；H 在新指导实际下发（RCD-08 已证）下 3 次尝试内不把截断结果声称为完整，改为分区分别查询或分批取数；最终主键序列与 O 逐项一致；含重复业务值的行被保留；跨分区去重计数与全局 Top-N 以原跨分区查询得到与 O 一致的值，不被拆分求和、也不被放弃（核对调用轨迹与最终答案）；预算耗尽后按既有继续流程处理或如实报告部分结果。3 次内未达成记 FAIL，并另报纯 MCP 子集结果 |
| RCD-06 | SC-06 | P-N 明细仍返回既有 `detail_true_rows_unavailable`，无 `rowCap`、无放行（与 B 同请求相等）；P-C 响应 `batchHintUnavailable="composite_key"`；ID-I 对应用 R 的授权与行策略结果与 B 一致；检索 `rowCap` 中无数据值、无不可见字段名、无被过滤行数；受控令结构化载体缺失与非对象，块降级为 `omitted_not_object`；同名键冲突按既有失败路径 |
| RCD-07 | SC-07 | 分别记录上游原始 body、逻辑字段（单载体 ≤600、三载体 ≤1800 字节）与最终 wire 增量；超长标识符臂降级为 `batchHintUnavailable="identifier_too_long"`；P-W 在背压阈值前后两侧：行为与 B 的错误合同一致；ID-I 减小 `limit` 后同一游标重试成交，失败页不计入结果 |
| RCD-08 | SC-08 | 先以不依赖 H 的原始 MCP 握手捕获服务端下发文本，再用 H 复核；在候选镜像上捕获 `initialize.result.instructions`，完整、基础及回退路径均含新增指导；`data-qa-instructions.md`、`staticCoreRuleLines`、Spec 09、`mcp-reference.html`、answer-verifiability Spec §5 口径一致；`CLAUDE.md` 未被写入数据问答规则。服务端未下发新指导记 FAIL；原始握手不可用才记 BLOCKED（H 不可用只影响 Agent 行为复核） |
| RCD-09 | SC-09 | `lucy-r1-mcp-contract-smoke` 必过项全绿（延续 REQ-0205 已知失败记录，原样报告）；`tools/list` 与 B 无差异；对未知可选字段容忍的旧解析脚本全部成功。未声明 `outputSchema`，不验证封闭 schema 客户端 |

## 执行与 oracle

1. 先 R0，再 RCD-01 至 RCD-04 与 RCD-06 的 Day-0 部分，随后 RCD-08、RCD-05、RCD-07、RCD-09。长时间与高压用例排在第二梯队，不抢先。
2. 期望行数、有序主键序列与逐页切片由脚本按 O 独立计算，不从被测接口返回值复制。
3. RCD-01 至 RCD-04 在同一夹具与同一数据快照下执行；数据快照变化时重跑，不放宽判据。
4. 对比用的查询必须带确定排序，未指定全序的请求不比较返回顺序。

## 判定纪律

- 修前基线可记 FAIL（证明缺陷存在，即 `rowCap` 缺失）；Code Review 或单测不得写成 PASS。
- RCD-04 任一页主键序列与 O 不等即 FAIL。
- RCD-05 载体缺席或不可用记 BLOCKED，不得改用脚本冒充载体；载体可用而未达成记 FAIL。
- RCD-06 的无键负控一旦出现放行即 FAIL，不得为让用例通过而改动 REQ-0183 合同。
- 基建夹具未就绪时，对应用例记 BLOCKED，不得改为可选。
- 任一必做 FAIL／BLOCKED 保留，整套不得 PASS／PASS WITH GAP。

## 跑次

尚无。
