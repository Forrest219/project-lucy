# UAT-SUITE-OPS-GOVERNANCE-QUERY-SNAPSHOT — 治理统计查询快照绑定

| 元数据 | 内容 |
|---|---|
| 交付安排 | [2026-12-28 裁决](../../../../backlog/README.md#offline-20261228) v0.45.0 保留已合入修复，专项 UAT 独立跟进，不阻断 20261228-r1 出包。 |
| Suite ID | `UAT-SUITE-OPS-GOVERNANCE-QUERY-SNAPSHOT` |
| 总账 | **REQ-0230** |
| 合同版本 | Spec／Plan `v1.0`；开发台阶段以 Spec 为准 |
| 起草登记 | `S4.1`｜开发授权已获得（2026-12-24）；代码已交付；后续阶段以 Spec 头部为准 |
| 关联 | [Spec](../../../../specs/lucy-20261212-ops-governance-query-snapshot-spec.md) · [Plan](../../../../plans/lucy-20261212-ops-governance-query-snapshot-plan.md) · [需求正文](../../../../backlog/entries/REQ-0230-ops-governance-source-silent-wrong-data-without-source-name.md) · [首轮评审记录](../../../../reviews/2026-12-18-req0230-spec-suite-review.md) · [S2 对抗性评审记录](../../../../reviews/2026-12-18-req0230-s2-adversarial-review.md) · [实现 CR](../../../../reviews/2026-12-24-req0230-implementation-cr.md) |
| 环境 | 本机隔离 Docker compose，显式项目名；最低充分档 **lean**；真实纯 MCP 代理入口（按 `ADJ-004`/`ADJ-005` 覆盖 `canonical` 与 `legacy` profile）；Owner API 仅搭建授权夹具；无 WebUI 必做臂 |
| 验收面 | `faces=[mcp]`、`tier=strict`；`mip local`（见下节）；登记不代表执行 |
| 结果 | **NOT RUN**；2026-12-24 开发授权已获得，代码已交付并完成自 CR；Docker／UAT 按委托人指示暂缓，本套件尚无跑次 |

## 合同边界

本套件验证数据查询工具（按 `ADJ-004` 覆盖规范名 `data_query_run` 与兼容别名 `lucy_query`）对治理投影源的源识别、物理鉴权前置、单代快照绑定与失败语义，包含省略源名的合法调用仍能在纯 MCP 成交。所有数字先与独立夹具真值比较，再比较显式／省略源名两种写法；两种产品输出相等不能单独证明正确。

本套件只将真实 MCP 直连、局部故障注入和并发绑定不变量纳入功能合同。真实 Agent 的 O1／O2／O9 重复问答与完整 `ops-askable` 回归属于候选版本发布取证建议，不能作为本套件收口硬出口，也不能用它们替代以下直连断言。

## UAT 规范遵循

| 要求 | 本套件落点 |
|---|---|
| 套件身份与验收面 | `UAT-SUITE-OPS-GOVERNANCE-QUERY-SNAPSHOT` 已登记 `suite-faces.json`：`faces=[mcp]`、`tier=strict`、`mip local`；INDEX 主行六列，判定以粗体总判定开头。 |
| 用例编号与判定 | R0＋01–09 为必做；`PASS`／`PASS WITH GAP`／`FAIL`／`BLOCKED`／`NOT RUN` 按 [CONVENTIONS.md](../../CONVENTIONS.md) 判定；本套件当前 NOT RUN。 |
| 真实入口 | 真实纯 MCP 代理会话；不以 HTTP smoke、单测或读代码代替 MCP 跑次；无 WebUI 必做臂。 |
| 证据最小项 | 每个跑次保留环境指纹、源全集与覆盖矩阵、独立 oracle、冷启动／旧代证明、脱敏请求响应、最终绑定诊断、故障时序、恢复请求与耗时对照；详见 [fixtures.md](fixtures.md)。 |
| 跑次落位 | `runs/YYYY-MM-DD-<agent>-<short>.md`；无跑次时 INDEX 写 NOT RUN，不生成虚假报告。 |
| 环境生命周期 | 隔离 compose 显式项目名；一次性容器 `compose run --rm`；结束 `down` 保留 named volume，未确认弃用不得 `down -v`。 |
| MIP | `mip local`；OGQS-09 记录 `MCP 计时` 表（场景／对照耗时／候选耗时），缺样本记 BLOCKED；系统 MIP 归版本发布。 |

## 必做用例

| 用例 | Spec | 判据摘要 |
|---|---|---|
| UAT-OGQS-R0 | 前置 | 记录候选／改前镜像、Git 身份、KTX 版本、compose 项目与卷、MCP 地址、夹具档、治理源注册名单、独立真值和冷启动证明 |
| UAT-OGQS-01 | SC-01 | 无快照冷启动，原事故三源的首个查询均省略源名，结果与独立真值逐格一致；另验合法空集合成功 0；遍历当次注册治理源，不能先显式查询暖机 |
| UAT-OGQS-02 | SC-02 | 至少三代含值变化、旧代同时存在；各代裸／显式查询只读当前绑定代；保留卷重启后首次裸查询仍正确，不依赖清库或 GC |
| UAT-OGQS-03 | SC-03 | `sourceName`／`source_name`／`source`／`table` 与 `connectionId`／`connection_id`／`connection` 的既有受支持写法等价；别名冲突、空白／类型非法按既有参数错误拒绝；治理窗口、trust、focus 和普通行过滤不丢失、不泄漏至上游；同 key 缓存语义有可观察断言 |
| UAT-OGQS-04 | SC-04 | 唯一治理源引用能解析并成交；冲突、连接别名冲突、多源、跨连接与无法解析按合同拒绝且不读底表，提示能在同一纯 MCP 会话经显式钉选重试成交；非正式载体保持既有形状错误优先 |
| UAT-OGQS-05 | SC-05 | 客户端在 measures／dimensions／filters／segments／order_by 任一位引用内部 `snapshot_id` 均拒绝（含当前代与未限定字段）；删除后同身份重试成功；未支持的 OR 形状正常拒绝，不得绕过服务端绑定返回旧代／合计或回显内部 ID |
| UAT-OGQS-06 | SC-06 | 物化失败、绑定／注入／合取断言失败不成功返回 0、旧代或多代合计；无半份发布；失败出口释放绑定；解除故障后同 Token 正常成交；审计原因码不被脱敏成外部文本 |
| UAT-OGQS-07 | SC-07 | ops 既有授权、无权拒绝、非治理业务源和 legacy ops 源行为与改前一致；另一连接同名源不被误作 lucy-ops 治理源；不因 source 前缀越权 |
| UAT-OGQS-08 | SC-08 | 两个不同治理窗口并发绑定，另有同窗刷新；每个在途读者只读自己的代；成功／注入失败／断言失败／取消／错误均释放绑定，GC 不误删在途代 |
| UAT-OGQS-09 | SC-09 | 真实 MCP 直连耗时／错误率改前／改后同指纹对照；保留适用预算或明确 comparison-only，并有本套件真实跑次；缺证据记 BLOCKED，不豁免；整体 Agent 性能另归发布取证 |

详细步骤见 [cases.md](cases.md)，夹具与真值边界见 [fixtures.md](fixtures.md)。

## 性能关联

`mip local`。仅修复单源治理查询绑定，未改快照算法、缓存 key／TTL 与既有授权裁决；新增 per-query bind／release 只复用既有 `readerBindings`，无跨请求放大。SC-08 以局部 MCP 并发对照验证绑定不串代／不误删；OGQS-09 按[局部计时约定](../../CONVENTIONS.md)记录冷暖、拒绝、合法恢复、错误率和重建开销。

当前 UAT-OGQS-09 为 **NOT RUN**。缺真实局部样本或可比对照记 BLOCKED。系统 MIP 归版本发布。

## 执行顺序与判定

1. Day-0 优先：R0 → 01 → 02 → 03 → 07，先覆盖案发现场与合法主路径。
2. 随后执行 04 → 05 → 06 → 08，完成反例、故障恢复与并发绑定；性能 09 随前述各组记录对照。SC-10–13 按「v0.45 增量映射」随 01／02／04／06／07／09 记录，不另开未定义用例。
3. 每条记录完整请求、响应、独立期望、执行时序、耗时与关联 request ID；敏感值脱敏，凭据不落报告。
4. 任一必做用例 FAIL／BLOCKED 均保留，整套不得 PASS／PASS WITH GAP。只读代码与单测不能代替真实 MCP 跑次。
5. 本套件不验证 WebUI 页面；后续实现若新增页面可见行为，须补前台浏览器及分列计时，不能直接沿用本套件声明页面已验。
6. 会话结束 `docker compose -p <项目名> -f deploy/compose/<文件>.yml down`，保留 named volume；弃用测试数据需另作明确清理决定。

## 跑次

尚无跑次。执行后在本目录 `runs/` 落盘，并由测试台 INDEX 登记真实结果；报告须含独立 oracle、负控矩阵、最终绑定诊断与 `MCP 计时` 表。未执行前保持 NOT RUN。

## v0.45 增量映射

基础 SC-01–SC-09 由 R0＋01–09 承接；v0.45 增量 SC-10–SC-13 不再另开未定义用例，统一落到以下证据槽。未执行前保持 NOT RUN，目标计划标签不代表运行实现、UAT 通过或历史版本回补结论。

| 增量 SC | 承接用例 | 证据槽 |
|---|---|---|
| SC-10 | UAT-OGQS-01 step 7、UAT-OGQS-02 step 6、UAT-OGQS-09 step 6 | 改前／改后同请求、同身份、同夹具指纹；冷空、非空、三代不同数；省略来源首呼不先暖机 |
| SC-11 | UAT-OGQS-04 step 7、UAT-OGQS-06 step 6 | 冲突／未解析／禁止内部字段按回执修正后原身份成交；快照失败恢复后原请求成交；未授来源不泄露 |
| SC-12 | UAT-OGQS-01 step 6、UAT-OGQS-06 step 6 | 受控失败与真实空结果的 isError、原因码、审计分类分列；禁止靠清表、强制单代或重启达到真值 |
| SC-13 | UAT-OGQS-07 step 5、UAT-OGQS-09 step 7 | 授权治理身份统计正确；未授权治理与业务源对照保持；记录冷暖、错误率、人工介入，不用减少工具数替代正确性 |
