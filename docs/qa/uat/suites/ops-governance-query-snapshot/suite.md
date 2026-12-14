# UAT-SUITE-OPS-GOVERNANCE-QUERY-SNAPSHOT — 治理统计查询快照绑定

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-OPS-GOVERNANCE-QUERY-SNAPSHOT` |
| 总账 | **REQ-0230** |
| 合同版本 | Spec／Plan `v0.1-draft`；开发台阶段以 Spec 为准 |
| 起草登记 | `S1`；仅文档套件草案，后续阶段以 Spec 头部为准 |
| 关联 | [Spec](../../../../specs/lucy-20261212-ops-governance-query-snapshot-spec.md) · [Plan](../../../../plans/lucy-20261212-ops-governance-query-snapshot-plan.md) · [需求正文](../../../../backlog/entries/REQ-0230-ops-governance-source-silent-wrong-data-without-source-name.md) |
| 环境 | 本机隔离 Docker compose，显式项目名；最低充分档 **lean**；真实纯 MCP 代理入口；Owner API 仅搭建授权夹具；无 WebUI 必做臂 |
| 验收面 | `faces=[mcp]`、`tier=strict`；`mip linked`（见下节）；登记不代表执行 |
| 结果 | **NOT RUN**；当前仅获 Spec 套件起草授权，未获运行代码开发授权，本套件尚无跑次 |

## 合同边界

本套件验证 `lucy_query` 对治理投影源的源识别、单代快照绑定与失败语义，包含省略源名的合法调用仍能在纯 MCP 成交。所有数字先与独立夹具真值比较，再比较显式／省略源名两种写法；两种产品输出相等不能单独证明正确。

本套件只将真实 MCP 直连、局部故障注入和并发绑定不变量纳入功能合同。真实 Agent 的 O1／O2／O9 重复问答与完整 `ops-askable` 回归属于候选版本发布取证建议，不能作为本套件收口硬出口，也不能用它们替代以下直连断言。

## 必做用例

| 用例 | Spec | 判据摘要 |
|---|---|---|
| UAT-OGQS-R0 | 前置 | 记录候选／改前镜像、Git 身份、KTX 版本、compose 项目与卷、MCP 地址、夹具档、治理源注册名单、独立真值和冷启动证明 |
| UAT-OGQS-01 | SC-01 | 无快照冷启动，原事故三源的首个查询均省略源名，结果与独立真值逐格一致；另验合法空集合成功 0；遍历当次注册治理源，不能先显式查询暖机 |
| UAT-OGQS-02 | SC-02 | 至少三代含值变化、旧代同时存在；各代裸／显式查询只读当前绑定代；保留卷重启后首次裸查询仍正确，不依赖清库或 GC |
| UAT-OGQS-03 | SC-03 | `sourceName`／`source_name`／`source`／`table` 与 `connectionId`／`connection_id`／`connection` 的既有受支持写法等价；治理窗口、trust、focus 和普通行过滤不丢失、不泄漏至上游 |
| UAT-OGQS-04 | SC-04 | 唯一治理源引用能解析并成交；冲突、多源与无法解析按合同拒绝且不读底表，提示能在同一纯 MCP 会话经显式钉选重试成交 |
| UAT-OGQS-05 | SC-05 | 任何客户端快照筛选均拒绝（含当前代）；删除后同身份重试成功；未支持的 OR 形状正常拒绝，不得绕过服务端绑定返回旧代／合计 |
| UAT-OGQS-06 | SC-06 | 物化失败、绑定／过滤注入失败不成功返回 0、旧代或多代合计；无半份发布；解除故障后同 Token 正常成交 |
| UAT-OGQS-07 | SC-07 | ops 既有授权、无权拒绝、非治理业务源和 legacy ops 源行为与改前一致；不因 source 前缀越权 |
| UAT-OGQS-08 | SC-08 | 两个不同治理窗口并发绑定，另有同窗刷新；每个在途读者只读自己的代；成功／失败／取消均释放绑定，GC 不误删在途代 |
| UAT-OGQS-09 | SC-09 | 真实 MCP 直连耗时／错误率改前／改后同指纹对照；引用 MIP 方法与对应真实跑次，缺证据记 BLOCKED，不豁免；整体 Agent 性能另归发布取证 |

详细步骤见 [cases.md](cases.md)，夹具与真值边界见 [fixtures.md](fixtures.md)。

## 性能关联

`mip linked`：真实 MCP 直连耗时／错误率对照引用 [UAT-MIP-04／05／06](../mcp-inquiry-performance/cases.md) 的全尝试分母、预算和可比指纹方法，以及相应真实 MCP lane 跑次。按 [MIP fixtures](../mcp-inquiry-performance/fixtures.md) 适用的档位、场景与样本规则执行，不另造性能分母或预算。完整 Agent 性能与 Agent 问答链属于独立发布取证，不强塞本功能出口。

当前 UAT-OGQS-09 与关联 MIP 跑次均为 **NOT RUN**。链接只定义待验证路径；未映射题目预算档、无可比基线或实际跑次缺失时按 MIP 规则记 `BLOCKED`，不能以局部 RTT 记录或单测冒充性能验收。

## 执行顺序与判定

1. Day-0 优先：R0 → 01 → 02 → 03 → 07，先覆盖案发现场与合法主路径。
2. 随后执行 04 → 05 → 06 → 08，完成反例、故障恢复与并发绑定；性能 09 按关联 MIP 触发档执行。
3. 每条记录完整请求、响应、独立期望、执行时序、耗时与关联 request ID；敏感值脱敏，凭据不落报告。
4. 任一必做用例 FAIL／BLOCKED 均保留，整套不得 PASS／PASS WITH GAP。只读代码与单测不能代替真实 MCP 跑次。
5. 本套件不验证 WebUI 页面；后续实现若新增页面可见行为，须补前台浏览器及分列计时，不能直接沿用本套件声明页面已验。
6. 会话结束 `docker compose -p <项目名> -f deploy/compose/<文件>.yml down`，保留 named volume；弃用测试数据需另作明确清理决定。

## 跑次

尚无跑次。执行后在本目录 `runs/` 落盘，并由测试台 INDEX 登记真实结果。

## v0.45 设计增量边界（2026-12-12）

当前测试骨架映射基础SC-01–SC-09；Spec／Plan新增SC-10–SC-13仅为后续验收设计，待执行授权前补齐测试台映射，本轮未执行。目标计划标签不代表运行实现、UAT通过或历史版本回补结论。
