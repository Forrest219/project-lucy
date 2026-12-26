# UAT-SUITE-REQ0310-RUNTIME-STABILITY

| 字段 | 内容 |
|---|---|
| 套件 ID | UAT-SUITE-REQ0310-RUNTIME-STABILITY |
| 合同与状态 | v1.0 · S4.1 · BLOCKED，[候选交接与用例分项](../../../../reviews/2026-12-27-req0316-split-and-0310-handoff.md) |
| 关联需求 | [REQ-0310](../../../../backlog/entries/REQ-0310-runtime-stability.md) · [Spec](../../../../specs/lucy-20261224-req0310-runtime-stability-spec.md) · [Plan](../../../../plans/lucy-20261224-req0310-runtime-stability-plan.md) |
| 验收面 | webui、api、mcp，strict，mip linked |
| 最低环境 | 隔离 Docker，局部 lean，容量与复现 scale，性能按 [UAT-MIP](../mcp-inquiry-performance/suite.md) 专项夹具 |
| 执行文件 | [用例](cases.md) · [夹具与判据](fixtures.md) · [版本门禁](../../../../releases/v0.44.2-scope.md) |

## 2026-12-27 功能候选交接

- [RS-00、11 双路径校准运行方法及首败](runs/2026-12-27-dual/report.md)。使用独立 Nginx、直连和同一判定器，保留换代与故障负控。
- [RS-05、06、08、09 隔离故障注入](runs/2026-12-27-lean/report.md)。按各分项判定。
- [RS-12 目录组件矩阵](runs/2026-12-27-catalog/report.md)。四档文件数及固定文件数跨字节上限，未覆盖全部真实问数与 ACL 组合。

## 开发验证入口

- 在 webui 下用 `node --import tsx scripts/req0310-catalog.mts 3400 10` 运行单档 RS-12 目录实验。分别替换为 200、2000、3400、5000，每次冷启动独立进程，三轮。每轮首笔后串行、四并发各十次。输出时间为整组耗时，计数为组内总量，只用于目录阶段对照。
- RS-11 判定器负控用 `node --test scripts/uat/__tests__/req0310-continuity.test.mjs`，真实退出记录用 `node --test scripts/runtime/webui-exit-monitor.test.mjs`。已登记到 workflow-contracts。
- 已构建专属镜像后，在仓库根目录设置专属 LUCY_SQLITE_DEMO_COMPOSE_PROJECT、LUCY_SQLITE_DEMO_IMAGE、LUCY_SQLITE_DEMO_WEBUI_HOST_PORT、LUCY_SQLITE_DEMO_PROXY_HOST_PORT，使用 `LUCY_SQLITE_DEMO_SKIP_BUILD=1 LUCY_SQLITE_DEMO_CONTINUITY_SECONDS=300 npm run smoke:p0:sqlite-demo`。该模式限定本机回环、独立空卷，测试完成后 down 保留卷。以每秒三项探针、授权管理读和六行合计 600 的合成聚合共同判定，另验明细、行权限、越权及只读保护。聚合按每 30 笔一个独立监测任务预排，同一身份初始化及关闭 MCP 会话，末段不足 30 笔按实际长度。沿用默认问询预算，拒绝及会话故障记失败，禁止跳过或重试。
- 上述入口为 lean 开发验证。覆盖范围不含完整 Q8、代理、轮转日志对账、正式 MIP 或发布长测。任何一项失败都要保留首败，并核查停栈结果。

### Linux 批量落盘与加速 Q8 回归

使用本地已构建的候选镜像，在仓库根执行以下命令。先设置 `LUCY_SQLITE_DEMO_IMAGE` 指向本次明确的镜像。两个宿主端口可按上面的环境变量改为其他空闲端口。

```sh
LUCY_SQLITE_DEMO_IMAGE="${LUCY_SQLITE_DEMO_IMAGE:?请指定本地镜像}" \
LUCY_SQLITE_DEMO_SKIP_BUILD=1 LUCY_SQLITE_DEMO_Q8_ROUNDS=2 \
LUCY_SQLITE_DEMO_WEBUI_HOST_PORT=55248 LUCY_SQLITE_DEMO_PROXY_HOST_PORT=57948 \
npm run smoke:p0:sqlite-demo
```

每次用随机专属项目、回环端口和新卷。结束 down 保留卷。夹具在独立 SQLite 库建 3,440 张表，按真实读取的 12 列模板扩展清单。启用后在同目录连续写入 3,438 个新语义文件并触发真实索引。就绪、存活、健康、心跳及退出计数从写入前每秒采样，结束延迟 11 秒核对。先确认激活代，再保持三条 SSE，按每轮八笔合法问数及四个同身份管理读执行。逐笔核对列和行多重集摘要。可指定 1–8 轮，禁止与 CONTINUITY_SECONDS 同时启用。

此项是 RS-01、04、11 的短时直连回归。单个连接，窄角色仅可见两张业务表，单个管理会话，忽略自然间隔。未覆盖真实网关、四管理员、全量审计、宽角色、慢目录、零变更重建、长时内存判定或 S-M/P、U、R 整体验收。历史版若缺心跳字段，另用外部进程采样器记录原始失败，不能补造观测字段。

## 执行顺序

RS-00 冻结指纹，先用 RS-11 反例验明判定器，随后贯穿各臂采样。RS-01 至 04 先拆分单项和负控，再做混合对照。RS-12 定位目录开销，RS-13 校准三种同栈场景。保留 0.44.1 的成功与失败。RS-05 至 09 在可丢弃副本注入，RS-10 独立实测。RS-00 至 13 均须有结果，正式长测、异地与发布门禁另按范围单执行。

负控清单在跑前锁定 runId、用例、目标代际、请求号或序列号、事件时窗、错误码、期望次数和允许影响。执行时补齐服务端关联号并逐条匹配。禁止把背压、重载、取消、故障注入或明细拒绝归入正向成功。首败优先于证据缺口，同时列明缺口。

按[测试约定](../../CONVENTIONS.md)在本目录 runs/日期-候选标识/report.md 留存结果及证据清单。逐项记录预期、实测、样本数、首败、对照、复验、负责人、时间与结论。附每轮进程时间线、外部状态、结果真值差异、内存序列、权限拒绝、诊断丢弃、浏览器和 API 分列计时、[UAT-MIP 实测](../mcp-inquiry-performance/suite.md)链接和 runId。未执行记 NOT RUN，缺必需身份、环境或证据记 BLOCKED，产品违约记 FAIL。任一必做项未通过均不能声明本补丁已解决现场故障。

每次留存机器可读清单及原始脱敏证据，含 commit、平台镜像摘要、构建与运行编号、重试序号、夹具与负载脚本摘要、各臂时钟、事件游标、预期及实际计数、代理与直连逐笔记录、黑匣子和资源时间序列。记录每件证据的路径、字节数和 SHA-256。受控存储留原件，仓库仅存脱敏报告和可核验引用。重跑另建批次，不能覆写或删除旧失败。

指定测试实例的环境核验见[调查记录](../../../../reviews/2026-12-24-req0310-incident-baseline.md)。其账号仅覆盖管理面，不能替代业务身份、干净构建或新版本验收。

### 2026-12-27 混合校准工具准备

`scripts/uat/req0310-mixed.mjs` 为测试适配器提供以下函数。只用合成数据，执行入口仍需独立核验 RS-00。用 `node --test scripts/uat/__tests__/req0310-continuity.test.mjs` 验证判定器和虚拟时钟；不能据此登记实栈 PASS。

- `armQuestions` 保留 P/R 原八笔。U 以合成唯一键、地区和备注分组，金额改用 SUM，保留重复值、NULL 和行数分布。真实开跑前必须独立对账 SQL、列宽、行域、执行许可与量级。U 受保护明细拒绝另栈验证。
- `naturalCycle` 每轮接收四个独立管理会话适配器（各自校验对应读取及并发连接读）、业务查询、真实初态采集与逐条观测回调。每分钟独立调度一次管理读，组间从完成后计 180 秒，核验重叠。连续三条 SSE、R 臂重建、全程采样与负载下限由外层编排。上游失败与生成器欠载分列。
- `dualSample` 在每秒单调钟触发时并行读直连及代理三探针与心跳、退出增量。把同窗业务观测写入 requests 后交 `checkContinuity`。外部 PID 采样、轮转游标、延迟事件与内存序列另行核对。`checkNegativeControls` 仅核对负控的运行号、用例、目标代际、请求号、错误码、时窗与次数，禁止抵扣正向失败。
- 前轮摸底时为 S3 / NOT RUN。腾讯云旧实例的版本与探针预检、0316 局部回归均不抵扣 RS 或 RG。当时未交接候选，8 GiB 独立 S-M 仍缺。

### 2026-12-27 开发复跑

[Q8 逐轮记录](runs/2026-12-27-q8/report.md) 保留预热发布、明细问数的三次失败和 7b77db53f 的原始直连复测。经委托人明确批准，`detail-grain.ts` 与 `semantic-identity.ts` 将大 YAML 的解析移入已有 Worker，保留逐次校验与发布阶段边界。未完成正式 RS 或 RG 验收。

- `scheduleDualSamples` 每秒独立发起双路径采样，排空在途观察。缺样不赶采。用 `reconcileExitWindow` 按真实退出时间归属并去重迟到记录。
- `matchesCandidate` 校对预先冻结的运行号、提交与镜像标识。对脱敏条目使用 `buildEvidenceManifest` 和 `checkEvidenceManifest` 核对清单、字节数及 SHA-256。文件重算通过只代表证据一致。
