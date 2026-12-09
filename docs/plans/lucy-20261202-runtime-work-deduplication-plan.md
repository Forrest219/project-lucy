# Lucy 运行路径的重复计算与读取治理 Plan

| 元数据 | 内容 |
|---|---|
| 文档名称 | Lucy 运行路径的重复计算与读取治理 |
| 文档类型 | Plan |
| 版本 | v1.1 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Codex |
| 委托人 | xingchen |
| 基于材料 | [配对 Spec](../specs/lucy-20261202-runtime-work-deduplication-spec.md)；[REQ-0171 实施计划](lucy-20261202-control-data-plane-decoupling-plan.md)；[REQ-0172 实施计划](lucy-20261202-wide-role-cartesian-elimination-plan.md)；[v0.1 草案评审](../reviews/2026-12-03-req0173-v01-spec-review.md) |
| 适用范围 | 0.40 运行路径去冗余、同镜像验证与既有合同回归 |
| 输出位置 | docs/plans/lucy-20261202-runtime-work-deduplication-plan.md |
| 稳定 ID | REQ-0173 |
| 状态 | S4｜实现已落地，待验收（v1.0，[Codex CLI 独立终审](../reviews/2026-12-03-req0173-v1-final-review.md)）。后端／脚本静态代码与独立 CR（[S4-B0](../reviews/2026-12-05-s4-b0-static-code-review.md)、[CR-T5b](../reviews/2026-12-05-s4-b2-t5b-static-cr.md)）已 PASS；v1.1 增量（SC-09 至 SC-13 与 RWD-FUP-01，统一架构合同 §10 W1a）：开发授权已获得（委托人 2026-12-09：「批准后续的任务，建议暂时不重建 docker，只做 code review, 结束后再统一做 docker 重建验证，迭代」），本 Plan「X-11 控制面冻结」 控制面冻结经 Codex CLI 终审通过后开工；WebUI／Docker／统一验证后置；≠ UAT PASS；≠ 功能合同收口；≠ 可上线。 |
| 授权边界 | 按[总实施计划](lucy-20261203-v040-architecture-integration-plan.md)在 `lucy-v0.40` 实施和验收，KSXC CLI 分任务开发，Codex 审查与监督。v1.1 增量 W1a：委托人 2026-12-09 授权在 `lucy-v0.41` 当前工作树实施，逐单元独立代码审查；Docker 重建与验证在全部单元合入后统一进行。 |
| 验收 | [UAT 套件](../qa/uat/suites/runtime-work-deduplication/suite.md) · [执行用例](../qa/uat/suites/runtime-work-deduplication/cases.md)，覆盖 Day-0 与 SC-01 至 SC-08 |

## 目标

沿用 Lucy 现有 MCP 与 WebUI 入口，消除规模下的同代重复构建、重复读取、逐项全量扫描及重复数据库访问。用按代次共享的目录、按请求共享的解析结果及真实对照固定正确性和性能边界。

## 开工前置

配对 Spec 完成终稿确权并取得开发授权后，在 `lucy-v0.40` 独立工作树和 REQ-0171 隔离 Docker 项目推进。复用已有隔离镜像、端口、数据卷与测试身份，沿用本机 KSXC 分任务和逐项审查方式。同机正式跑次与开发分时。

各任务开工前冻结 Git SHA、镜像摘要、已集成的 171／172 变更、夹具、资源档、冷暖条件与固定请求。基线与候选应只有当次受测的 173 增量。遇到共享代码或目录证据，先在任务表记录单一文件负责人、已审查接口和基线，串行合入。T01 复用 172 B-2 的发布证据合同及现有发布基线／按摘要读取入口，记录实际共用的生产模块。没有成套可验证证据的场景照常验严格重验分支，共享构建的正式分项挂具体 `BLOCKED`。不以 171／172 的整套完成作为开工门槛。

按 [候选能力矩阵](../qa/uat/suites/runtime-work-deduplication/suite.md#候选能力矩阵) 预检每个构建。正式候选须具备 RWD-D0 所需写能力和本轮分项实际使用的 WebUI／API／MCP 入口。当前只读分进程校准候选仅收集可达读路径的探索证据，不能替代正式候选。T07 和 T08 的 Ops 场景分别点验两项工具、正式 Role 的精确连接授权以及所有者签发的测试凭据。隔离卷可沿用满足 REQ-0161 合同的既有 Role 或当期正式种子。分进程候选须验证每项工具公共 MCP 到控制面实际落盘及回执，入口缺失按涉及用例逐项记 `BLOCKED`，可写兼容载体的独立证据单列。

## 实施顺序

| 工作单元 | 依赖及修改入口 | 验证与集成出口 |
|---|---|---|
| T00 基线复现 | 跑 RWD-R0，冻结配对档、操作与独立时钟。记录源码筛查的实际计数、200 Schema 两类真实源和 500 Agent 审计窗口的配对基线 | 留存原始证据、源端完整计数和监测配置。缺失的真实源或样本按具体分项登记 |
| T01 MCP 问数护栏 | `webui/server/proxy/query-guardrails.ts`、`source-ambiguity.ts`、`mcp-proxy.ts`。复用 172 B-2 已验证发布证明，绑定 171 激活与撤权围栏，分别接入普通加载和恢复后严格重验 | SC-01。兼容载体／WAL，20/20 同代冷调用，合法重试、跨 Schema 和连接同名、发布指针先换但终态未确认、持久与激活回执分离、在途撤权、取消及旧代迟到。真实纯 MCP 通过 |
| T02 语义依赖解析 | `webui/server/semantic-identity.ts` 及 `publish-impact.ts` 等调用方。阶段内复用规范路径和解析或失败事实，锁内按当前证据核验 | SC-02。每阶段共享 Manifest 的读取与解析尝试分别计数，测试闭包、共享 Overlay 冲突、改盘、坏文件、删除和跨 Schema |
| T03 MCP 目录描述 | `webui/server/proxy/source-descriptions.ts`。冻结原回退和归因金样本，健康与损坏 Overlay 都走同一次反向索引 | SC-03。200 个健康 Overlay、损坏分支均零全扫，真实 `lucy_catalog` 的描述、范围和提示等价 |
| T04 启用表页面 | `webui/src/pages/connections/TableWhitelist.tsx` 和 `webui/src/lib/enabled-table-identity.ts`。复用既有规范化和运行回执，用集合一次应用批量操作 | SC-04。1,500／3,000 规模计数，SQL Server 名称、异常目录、反选、确认保存和前台证据；承接 REQ-0158／0162 |
| T05 外部目录 | `webui/server/live-catalog.ts`、`catalog-show.ts` 及连接页既有刷新入口。接入单连接、探测绝对截止、当前轮次回执及旧请求取消，保留队列代次隔离 | SC-05。健康真实源与同源慢基线配对，1 次直连返回 200 Schema 完整计数；前台点击到结果或重试反馈上限 185 秒。验证清理、晚到隔离、缓存与合法重试 |
| T06 使用概况完整明细 | `webui/server/admin/governance-observability.ts`。完整 API 与排行分路，冻结窗口、Default Usage Call 行量与分布 | SC-06。500 Agent、至少 40 个冷响应，验证精确 P95、冷耗时与事件循环门、同窗审计写和排行零 P95 SQL |
| T07 Ops 批量 | `webui/server/ops/ops-ktx-batch.ts`、`ops-source-batch.ts`。计划、执行及恢复以各自的当前输入复用并计数，组内目标走索引 | SC-07。两种真实 MCP 入口分别验证授权、漂移、一次写入、重放、组内恢复和分组审计 |
| T08 局部并压验收 | T01–T07 与通过 Day-0 的同一基线／候选。用 RWD-08 固定 173 的治理和问数负载 | SC-08。受影响操作正确、纯 MCP 成交、回执收敛与相对性能各自判定。最终镜像与 REQ-0171／0172 可交叉关联跑次 |

首批为 T01–T04，第二批为 T05–T07。不同任务复用现有自动化的正常入口，专项计数和负控绑各自阶段。权限和问数的回归结论通过后再合并任务，最后统一构建候选。

## v1.1 增量：W1a（统一架构合同 §10）

对应 Spec v1.1 的 SC-09 至 SC-13 与需求池 RWD-FUP-01。W1a 开工前，下方「X-11 控制面冻结」须经 Codex CLI 终审通过（合同 §12）。每个工作单元先写失败测试，再改实现，改完过独立代码审查。Docker 重建与正式跑次在全部单元合入后统一进行，不逐单元重建。

| 工作单元 | 修改入口 | 单元验证 | 正式验收 |
|---|---|---|---|
| T09 同代目录单飞 | `webui/server/proxy/catalog-cache.ts`：L2 未命中按 L2 键登记在途构建，同键并发请求共享一次；失败或旧代构建按实例条件移除；调用方取消只结束本次等待。增加计数 `catalogPayloadBuilds` | 同 Agent 同代 10 个并发冷调用构建 = 1；失败后同键重试重新构建；一个订阅者取消不影响其余；代次变化后不复用旧构建 | SC-13 |
| T10 启用表目录摘要 | `webui/server/enabled-tables.ts` `schemaDirDigest` 改用 `metaSignature`（size、mtimeMs、ino、ctimeMs），与 `catalog-yaml-cache.ts` 同口径 | 同长度改写并拨回 mtime 后缓存失效（修复前失败） | RWD-FUP-01；SC-11 F1／F2 读侧 |
| T11 治理读 SQL 有界 | `tokens.ts`、`admin/agent-statistics-queries.ts`、`admin/agents.ts`、`admin/audit.ts`、`admin/agent-statistics-display.ts`：最近使用改为按用户＋令牌前缀走索引 `LIMIT 1`；`config_change_log` 加 `(target_id, ts)` 索引；统计预取三档合并 | 固定夹具上改前／改后输出逐字段等价；`EXPLAIN QUERY PLAN` 走索引、无无界窗口 | SC-12 |
| T12 整份文档去重 | Agent／角色写路径共享同一已解析快照；WAL 读端整份渲染与规范摘要按 WAL 修订号 memo；GET 不做冷证明重算 | 单次写入整份处理计数 ≤ 2；同修订号渲染与摘要各 1 次；`test:equivalence` 通过；锁内次序与 `previewProof` 不变 | SC-09 |
| T13 冷启动分批 | `commitSplitReadOnlyPolicy`、`reloadCatalog` 分批让出事件循环；编译后 manifest JSON 按源 sha256 命中，校验不符回到 YAML；`yaml-parse-async.ts` 设 `resourceLimits` | 篡改／截断 JSON 回到 YAML 且结论一致；就绪不提前 | SC-10 |
| T14 已提交目录索引 | 新模块 `webui/server/catalog/catalog-index.ts`：`CatalogIndex`、`committedCatalogIndex()`、`strictCatalogRevalidate()`、来源冻结状态；HTTP 读取路径 200 冻结状态，动作路径 D 类 503 `CatalogIndexUnavailable`；同进程（兼容载体）MCP 消费 | 按下方冻结稿逐条故障注入（F1–F8 与状态转换） | SC-11（控制面与兼容载体分项） |

REQ-0171 W1c（I-171-CAT）在 T14 定出 `CatalogIndex` 类型后进行，见 REQ-0171 Plan。分进程数据面消费属 W1b，不在本增量。

### X-11 控制面冻结（待 Codex CLI 终审）

**权威与粒度。** 目录索引的输入是语义层下 `**/_schema/*.yaml` 的实际字节，与 `buildSourceMapFromDisk`（`webui/server/proxy/acl.ts:422-486`）及 KTX 读取的文件集合相同。每个 Manifest 文件是一个证明单元，记录 `{relPath, sha256, verifiedAt}`；来源状态取其所在文件的状态，「只冻结受影响来源」即只冻结该文件声明的来源。stat、mtime、watcher 只触发重验，不用于续期。发布证明快路径仅在 `assessPublishReuse` 返回 `enabled`（`webui/server/publish-authority.ts:776-800`）时启用；现行部署无围栏校验器，W1a 一律按宿主可改树处理，发布证明快路径登记为后续项，不作已实现主张。

**类型。**

```text
CatalogIndex {
  generation: number            // 本进程单调递增
  digest: string                // sha256(按 relPath 排序的 relPath + 文件 sha256)；冻结沿用的文件按上一代 sha256 计入
  sourceMap: SourceMapState     // 由同一组字节构建，version = sourceMapDigest(forward)
  files: Map<relPath, { sha256, verifiedAt, sources: forwardKey[] }>
  periodMs: number              // 提案 60_000，X0 校准
}
committedCatalogIndex(now) -> { state: "unavailable" }
                            | { state: "ready", index, sourceState(forwardKey) }
sourceState = { state: "available" }
            | { state: "frozen", reason, retryAfterMs }
reason ∈ proof_expired | change_detected | revalidation_failed | invalid_content
```

**状态转换（控制面）。**

| 触发 | 处理 | 结果 |
|---|---|---|
| 周期到点（`periodMs`）或 stat／watcher 事件 | 读全部文件字节并算 sha256 | 见下三行 |
| 全部摘要与已提交一致 | 这些文件 `verifiedAt = now` | 续期，不换代，不通知数据面换代 |
| 有文件新增、删除或摘要不同 | 这些文件立即标 `change_detected`，用刚读到的字节逐文件构建候选，校验解析结果、`compileError` 与重复来源 | 校验通过的变更整体原子替换为新代次（generation + 1）。解析失败的文件，以及跨文件重复来源名的冲突双方，标 `invalid_content`：沿用上一已提交代次的条目并保持冻结（不提供业务数据），其余文件照常换代或续期 |
| 单个文件读失败（权限、符号链接越界、读时变化） | 该文件标 `revalidation_failed`，同样沿用上一代条目并保持冻结 | 其余文件照常续期或换代；该文件不阻塞其他文件的变更激活 |
| 文件列表整体失败 | 不续期任何文件 | 到期后逐文件按 `proof_expired` 冻结 |
| 读取时 `now > verifiedAt + 2 × periodMs` | 该文件按 `proof_expired` 冻结，同时触发一次严格重验 | 惰性判定，不依赖定时器；重验时延提案 ≤ 30 s |
| 冻结来源被请求 | 触发严格重验（与在途重验合并） | 重验激活后原请求以原参数重试成交 |

**并发与迟到。** 同时只有一个重验在途；新的触发若在在途重验开始之后发生，则排一次尾随重验，否则加入在途（与 `runtime/latest-coalescer.ts` 同口径：调用后才开始，无陈旧窗口）。每次重验在开始时记下 `generation`，提交时若当前代次已变，丢弃结果，不覆盖更新代次。

**重启。** W1a 不持久化目录索引。控制面启动在就绪前完成首次严格构建；完成前 `committedCatalogIndex()` 为 `unavailable`，就绪判定沿用 `readyz` 真实语义，不因分批提前为真。数据面在重启窗内的行为属 W1b。

**消费出口。** 控制面与兼容载体同进程的请求经 `committedCatalogIndex()` 判来源状态：HTTP 读取路径（目录 GET、`templates/batch`、Agent／角色预览、`preview-row-policy`、角色删除预检 `dryRun:true`）对冻结来源返回 200 与 `{state:"frozen", reason, retryAfterMs}`，不签发确认对象与 `previewProof`；动作路径在鉴权与已登记操作重放之后返回 D 类 503 `CatalogIndexUnavailable`；纯 MCP 返回 JSON-RPC 错误 `data.reason: catalog_index_unavailable:<reason>`、`data.retryable: true`。分页写出与冻结同时发生（合同 X-11 r8 AX7／r9 AX8）属预览缓存，随 W2 冻结，W1a 不实现分页预览缓存。

**故障注入清单（单元与集成测试，W1a 内全部通过才算本项冻结生效）。** F1–F8 照 Spec SC-11 原文；另加：续期但摘要不变（不换代、`verifiedAt` 前移）；证明到期（列表失败持续两个周期后冻结，恢复后续期解冻）；重验进行中再改写（尾随重验得到最新字节）；迟到重验结果（旧代结果被丢弃）；单文件冻结时同连接其他文件的来源照常可用；尚无已提交索引时接口整体 `unavailable`。

## 验收

每个改后镜像重建成功并核验摘要后，先按 RWD-D0 做约 5–10 分钟的前台浏览器和纯 MCP 快验。保留规模，在干净写窗加一张表或一个 MCP 工具并确认保存，检查保存回执、运行态和纯 MCP 问数，并跑受影响入口最短合法路径。Day-0 判定后再启动长时间或高频验证。

按 [cases.md](../qa/uat/suites/runtime-work-deduplication/cases.md) 执行 RWD-R0、RWD-D0 与 RWD-01 至 RWD-08。分时使用同一规模与输入。浏览器在各页采导航到关键内容可用和动作到结果可见，API 单列。外部目录按入队、探测起跑、关闭连接和结果到达记时。完整 API 按固定审计窗口分布统计冷响应、稳定性与并发审计提交。正式证据写入具名跑次，按用例登记 PASS、FAIL 或 BLOCKED。

## 浏览器验证

- 路由：/publish/workbench、/connections/enabled-tables、/connections、/admin/usage
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16、E17、E18、E19、E20、E21、E22、E23、E24、E25、E26、E27、E28、E29、E30、E31、E32、E33、E34、E35、E36
- 证据：未执行

## 完成定义

在 `2C/2Gi` 隔离 `target-3m` 栈通过 Day-0 与 SC-01 至 SC-08，各任务原始计数、功能对照、前台时钟和纯 MCP 证据齐全。`4C/8Gi` 探索单列。共享最终候选时，在测试台关联 171／172 和发布取证的具名跑次。171 的系统故障窗和高压吞吐门由 171 或相应发布取证判定。

## 风险

- 目录换代交错时，旧构建可能覆盖新值。对照订阅撤权、生成中发布、旧代迟到和取消后重试。
- 共享文件解析可能吞掉损坏状态或偏离发布基线。保留阶段内校验、提交前新事实与恢复审计，验证共享 Overlay 和磁盘变更。
- 大表索引可能把不同的别名合并，P95 SQL 可能增加 SQLite 临时排序。以身份、别名和顺序等价拦截前者，以冷响应回退门、事件循环门、执行计划、RSS 和并发审计检测后者。
- 外部目录的一次总截止会约束慢源。保留空队列健康源的全量成功测量，并分别验证排队、超时、权限、超限和配置换代，确认合法重试可达。
