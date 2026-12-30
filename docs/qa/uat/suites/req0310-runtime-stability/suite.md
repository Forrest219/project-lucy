# UAT-SUITE-REQ0310-RUNTIME-STABILITY — 大目录问数、管理并发与索引切换的服务连续性

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-REQ0310-RUNTIME-STABILITY` |
| 总账 ID | REQ-0310 · P0 · v0.45.1 · LUCY-043 |
| 合同回链 | [Spec v1.1](../../../../specs/lucy-20261224-req0310-runtime-stability-spec.md) · [Plan v1.1](../../../../plans/lucy-20261224-req0310-runtime-stability-plan.md) · [终审](../../../../reviews/2026-12-30-v0451-contract-review.md) |
| 当前判定 | **PASS** · v1.1 S5 功能合同已收口（[2026-12-30 跑次](runs/2026-12-30-req0310-s5-arm64/report.md) · [S5 收口](../../../../reviews/2026-12-30-req0310-s5-closure-record.md)；8h 夜间与正式 MIP 归发布取证，≠ 可上线） |
| 历史判定 | v1.0 · v0.44.2 · S3，原开发授权与历史专项证据限原范围，RS-00～13 整套 NOT RUN |
| 必做面 | lean 故障注入、scale 双入口、真实前台 + API + 纯 MCP · strict · mip linked |
| 用例与夹具 | [用例](cases.md#upgrade-0451) · [夹具](fixtures.md#upgrade-0451) · v1.1 · RS-00～13 + RS-14～16 |

**2026-12-30 稳定性增补**　S-M 研发验收使用 4 GiB。日间按原业务规模、权限、时延、恢复与审计要求逐项验收，完成后直接交接。REQ-0310 / RS-16 的[连续 8 小时混合负载](cases.md#night-observation)另排夜间独立观察，不占用日间研发验收窗口。升级前分列复核日间结果与夜间证据，保留历史跑次及首败。夜间观察 NOT RUN，未授权云端部署。

## 本版前置与判定

以产品合同和合成夹具为依据，另含合同负控与性能对照。管理人员重建索引时，业务用户仍能读取已授权定义并继续问数，进程能区分负载停顿与受控排空。限隔离测试环境。基线与候选固定身份类别、入口、数据快照和配置，逐笔记录原任务、状态、语义真值、耗时及调用成本。对照为上一版本，候选留完整 SHA、镜像摘要、运行版本和策略代。换身份、改参、修正配置和替代路径单列，不能覆盖首败。

原 RS-00～13 全保留，增量 RS-14～16 必做。按实际改动核验。本项含共享准入、执行或全局热路径，须关联受影响的专项 MIP 实测。本版性能要求优先于下方旧说明。失败记 FAIL，仅缺前提或证据记 BLOCKED，未执行记 NOT RUN。归档到本套件 runs/ 下独立批次，保留首败和同条件复验。证据脱敏，禁止凭据、客户明细或原始 SQL。专属 Compose 项目与卷，结束后 down 保卷，撤销临时凭据。不以本版结果重写原版跑次。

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
