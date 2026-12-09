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
| 状态 | S4｜实现已落地，待验收（v1.0，[Codex CLI 独立终审](../reviews/2026-12-03-req0173-v1-final-review.md)）。后端／脚本静态代码与独立 CR（[S4-B0](../reviews/2026-12-05-s4-b0-static-code-review.md)、[CR-T5b](../reviews/2026-12-05-s4-b2-t5b-static-cr.md)）已 PASS；v1.1 增量（SC-09 至 SC-13 与 RWD-FUP-01，统一架构合同 §10 W1a）：开发授权已获得（委托人 2026-12-09：「批准后续的任务，建议暂时不重建 docker，只做 code review, 结束后再统一做 docker 重建验证，迭代」），T09 至 T13 代码已落地并经独立代码审查（SC-09 本期只交付读路径，写路径另列 RWD-FUP-03）；T14a、T14b（SC-11 目录冻结）按委托人 2026-12-09 裁定移出 W1a，另起波次，记 REQ-0173 后续项 RWD-FUP-04；WebUI／Docker／统一验证后置；≠ UAT PASS；≠ 功能合同收口；≠ 可上线。 |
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

对应 Spec v1.1 的 SC-09 至 SC-13 与需求池 RWD-FUP-01。下方「X-11 控制面冻结」须经 Codex CLI 终审通过（合同 §12）；委托人 2026-12-09 裁定该门禁只约束 T14a、T14b，T09 至 T13 不依赖 X-11，可先开工。委托人 2026-12-09 再裁定：T14a、T14b 移出 W1a，另起波次（RWD-FUP-04），W1a 交付 T09 至 T13。每个工作单元先写失败测试，再改实现，改完过独立代码审查。Docker 重建与正式跑次在全部单元合入后统一进行，不逐单元重建。

| 工作单元 | 修改入口 | 单元验证 | 正式验收 |
|---|---|---|---|
| T09 同代目录单飞 | `webui/server/proxy/catalog-cache.ts`：L2 未命中按 L2 键登记在途构建，同键并发请求共享一次；构建开始时记下目录纪元与权限代次，完成时任一已变则不写回 L2（现状按完成时的纪元写键，`catalog-cache.ts:389-392`）；失败构建按实例条件移除；调用方取消只结束本次等待，共享构建不随单个订阅者取消。增加计数 `catalogPayloadBuilds` | 同 Agent 同代 10 个并发冷调用构建 = 1，结果与单次构建逐字节等价；失败后同键重试重新构建；一个订阅者取消不影响其余；构建中途换代时旧结果不写入新键、换代后的请求不加入旧构建 | SC-13 |
| T10 启用表目录摘要 | `webui/server/enabled-tables.ts` `schemaDirDigest` 改用 `metaSignature`（size、mtimeMs、ino、ctimeMs），与 `catalog-yaml-cache.ts` 同口径。只服务启用表展示 GET（`index.ts:2760`），不作鉴权 | 同长度改写并拨回 mtime、同名删除重建两种情形下缓存失效且展示结果更新（修复前失败） | RWD-FUP-01。SC-11 F1／F2 由 T14 字节核验取证 |
| T11 治理读 SQL 有界 | `admin/tokens.ts`、`admin/agent-statistics-queries.ts`、`admin/agents.ts`、`admin/audit.ts`、`admin/agent-statistics-display.ts`：最近使用改为按用户＋令牌前缀走索引 `LIMIT 1`；`config_change_log` 加 `(target_id, ts)` 索引；统计预取三档合并 | 固定夹具上改前／改后输出逐字段等价；`EXPLAIN QUERY PLAN` 走索引、无无界窗口；统计预取请求数断言 | SC-12 |
| T12 整份文档去重（读路径） | WAL 读端整份渲染与规范摘要按 `PRAGMA data_version`、策略修订号与访问配置摘要 memo，返回隔离副本；三页 GET 不做冷证明重算。写路径共享已解析快照与 `revoked_tokens` 读取有界按委托人 2026-12-09 裁定移至后续项 RWD-FUP-03 | 同修订号渲染与摘要各 1 次；三页 GET 冷证明重算 = 0；`test:equivalence` 通过；锁内次序与 `previewProof` 不变 | SC-09 |
| T13 冷启动分批 | 分批：`commitSplitReadOnlyPolicy` 的角色重绑沿用既有切片让出（`webui/server/proxy/acl.ts:1956-1966` `touchCompileRoleSlice`）；新增 `coldStartSliceSpent`（`webui/server/admin/yield-slices.ts`，同步段达编译切片预算一半即让出一次宏任务；摘要前的全量键排序用同文件的分批归并排序 `sortColdStartSliced`，顺序与原排序一致），用于 `buildSourceMapFromDisk` 单份 Manifest 的表遍历与 source map 摘要（`sourceMapDigestSliced`，输出与同步版逐字节一致），以及 `reloadCatalog` 的 Manifest 表遍历、每连接表集汇总、由启用表推导 schema 与启用表核对；只在达到预算时才 await。监听前仍等全部完成，就绪语义不变。source map 发布按构建序号防倒序：较早开始、较晚完成的构建不覆盖已发布的较新映射；只有成功构建推进发布序号，较晚开始而先失败的构建不挡住较早的成功构建（`acl.ts` `loadSourceMap`）。按 schema 的重载把启用表筛选并入分批遍历。编译后 manifest JSON：`webui/server/compiled-manifest-store.ts`，目录 `<项目根>/.lucy-access/compiled-manifests`（与 WAL 库同目录，0700 且属主核对，不符即停用），文件 0600，首行头部记源 sha256 与载荷 sha256，两者都核对通过才命中，否则回到 YAML 解析；单文件 ≤ 64 MiB（写前拒绝），运行期按条目数 ≤ 4096、总字节 ≤ 256 MiB 淘汰最旧：写入串行排队，每次写临时文件前先预留额度，文件删除成功才扣账（含写失败后的临时文件；删不掉的临时文件按自身名称继续占额度，淘汰时重试删除），腾不出空间即跳过落盘；序列化前先做有界预检（对象被重复引用——即 YAML 别名共享——或按字符串与键的转义后 UTF-8 字节逐段累计、超过单文件上限即停止计量并不编译，读取照常返回已解析的 YAML 值；缓存停用时不请求编译）；大文件（≥ 128 KiB）的 JSON 序列化与往返等值校验在 YAML worker 内完成，命中时的 JSON 解析同样交给 worker，主线程只做摘要与读写；启动时清理残留临时文件；只用于 `_schema/` 下的 Manifest，JSON 往返不等值的结果不落盘；控制面冷启动入口启用。YAML 解析 worker 设 `resourceLimits.maxOldGenerationSizeMb`，默认 2048 MiB，`LUCY_YAML_WORKER_MAX_OLD_GENERATION_MB` 可覆盖（委托人 2026-12-09 裁定），超限时该次解析失败并换新 worker。进程级 `--max-old-space-size` 优先于 `resourceLimits`（Node 24.13.1 实测：带该参数时 worker 堆上限等于主线程，2048 与 16 均不生效）；Docker 控制面带 `--max-old-space-size=${LUCY_V8_OLD_SPACE_MIB:-384} --max-semi-space-size=8`（`scripts/runtime/run-split-test-plane.sh:32`），该限制分别作用于主线程与 worker 各自的 V8 isolate（实测堆上限各 408 MiB），委托人 2026-12-09 裁定沿用，不另起解析进程。常驻 YAML 缓存按路径与解析模式分键（`catalog-yaml-cache.ts`，委托人同日裁定修复既有串值）| 篡改或截断 JSON、保留源 sha256 而改写有效 JSON 载荷，三种情形都回到 YAML 且结论一致（另含权限非 0600、符号链接）；同字节第二次读取 YAML 解析计数为 0；循环别名照常解析且不落盘；`.lucy-access` 为符号链接或权限不符即停用；超限报错后下一次解析照常（含带进程级堆参数启动）；分批让出后 source map 版本与目录重载结果不变；旧构建停在摘要阶段、新构建先发布时旧构建不覆盖；较晚开始的构建先失败时较早的成功构建照常发布；分批排序与原排序一致；编译缓存运行期条目与字节预算、并发写入共用额度、删除失败的条目与临时文件仍计入额度、超限条目拒写；大 Manifest 经 worker 落盘并命中；含别名共享的 Manifest（主线程与 worker 两条路径）照常读取且不落盘；同一文件两种解析模式交叉读取互不串值；就绪不提前 | SC-10 |
| T14a 已提交目录索引（控制面；已移出 W1a，见 RWD-FUP-04） | 新模块 `webui/server/catalog/catalog-index.ts`：`CatalogIndex`、`committedCatalogIndex()`、`strictCatalogRevalidate()`、重验调度与来源冻结状态，按下方冻结稿 | 冻结稿故障注入清单逐条通过 | SC-11 控制面分项 |
| T14b 同进程消费出口（已移出 W1a，见 RWD-FUP-04） | 下方「消费出口」所列 HTTP 与同进程 MCP 接入点 | 每个接入点的冻结、同窗健康请求成交与原参数恢复 | SC-11 兼容载体分项 |

REQ-0171 W1c（I-171-CAT）在 T14a 定出 `CatalogIndex` 类型后进行，随 T14 一并后移（RWD-FUP-04），见 REQ-0171 Plan。分进程数据面消费（含 X-10）属 W1b；分页预览缓存与冻结的竞态（合同 X-11 r8 AX7／r9 AX8）属 W2。均不在本增量。

### X-11 控制面冻结（待 Codex CLI 终审；随 T14 移出 W1a）

**移出 W1a 的裁定（委托人 2026-12-09）。** Codex 文档终审进行 19 轮（结论 `inbox/20261209-17*-codex-w1a-x11-r1-result.md` 至 `inbox/20261210-0030-codex-w1a-x11-r19-result.md`，为过程材料）。控制面主体（逐文件两轮字节核验、到期即冻结、两级失效序号、单在途与尾随重验、解析轨迹复核、发送段只在已登记正文间选择）自第 13 轮起各轮均判为成立；未收敛的是同进程目录读取方的逐一列举——2026-12-09 工作树中约 60 个服务端模块引用 `_schema` 路径、约 50 个读取 `ktx.yaml`、`reloadCatalog` 有 11 个调用点。按委托人裁定，T14 另起波次，其门禁改按机制判定：显式列出权威入口（同进程 MCP 工具处理器、鉴权与行策略编译、Agent／角色／行策略模板的预览与写入处理器、启用表与反查展示），并以导入图测试强制——从这些入口出发的导入闭包，除经目录索引模块外不得到达原始目录读取器（含 `_schema/` 直读、`readCatalogYaml`、`readYamlDocument`、编辑诊断类读取器与 `ktx.yaml` 鉴权字段读取），逐点迁移在实施中由该测试发现。第 19 轮未闭合的四项作为该波次输入：MCP 修复提示与歧义探针经编辑器 `listSources`（`proxy/mcp-proxy.ts:100` 导入）及 `proxy/source-join-graph.ts` 直读 `joins`；`ktx.yaml` 的鉴权字段（`enabled_tables`、`schemas`）须按连接纳入证明（`proxy/acl.ts` 经 `readUnifiedConnections`）；连接创建与启用表保存以 `reloadCatalog` 诊断生成目录运行时确认（`index.ts:2639,3002`），须改读严格重验的提交结果；编辑诊断面的核验状态须绑定生成该结果所用的字节摘要，旧历史缺摘要时标 `unverified`。下文保留为该波次的设计底稿。

**权威与粒度。** 目录索引的输入是两部分实际字节：项目根 `ktx.yaml`（取连接集合）与语义层下 `**/_schema/*.yaml`。文件集合与 `buildSourceMapFromDisk`（`webui/server/proxy/acl.ts:422-486`）及 KTX 读取的相同。连接集合以 `ktx.yaml` 为准（`catalog-reload.ts:221-240` 同口径），未在其中配置的连接的 Manifest 不进入索引，来源记 `absent`。每个 Manifest 文件是一个证明单元，`ktx.yaml` 是全局证明单元。stat、mtime、watcher 只触发重验，不用于续期或跳过核验。发布证明快路径仅在 `assessPublishReuse` 返回 `enabled`（`webui/server/publish-authority.ts:776-800`）时可用；现行部署无围栏校验器，W1a 一律走严格重验，受管但缺证明的根同样走严格重验与现有恢复门禁，发布证明快路径登记为后续项，不作已实现主张。

**有界读取入口（两轮共用）。** 内容根身份 = 项目根与语义层目录的 `realpath` 及其 `(dev, ino)`。每轮开始时捕获本轮内容根身份。读每个文件：① 读前重新解析项目根与语义层根的 `realpath` 与 `(dev, ino)`，须与本轮捕获的内容根身份完全一致，文件 `realpath` 必须在根内；② 以 `O_RDONLY | O_NOFOLLOW | O_NONBLOCK` 打开（与 `webui/server/access-store/acl-preparation-file.ts:68` 同口径，被换成 FIFO 等也不会阻塞），句柄上 `fstat` 须为普通文件，记下 `(dev, ino)`；③ 经该文件描述符读出字节并算 sha256；④ 读后再次解析：根的 `realpath` 与 `(dev, ino)` 仍须与本轮内容根身份一致，文件 `realpath` 仍在根内且 `lstat` 的 `(dev, ino)` 与 ② 相同。读前根身份、打开后的 `fstat` 与读后根身份串成该文件的本轮证明；只比较读前读后彼此相同不算通过。任一不符（含父目录换成链接、同路径换根），或越界、非普通文件、读失败，按该文件 `revalidation_failed`；根本身不符则按「根无法验证」处理。

**适用范围：只管 Lucy 同进程出口（委托人 2026-12-09 裁定）。** 本机制的冻结、激活与证据只约束 Lucy 同进程出口，不以 KTX 镜像或执行层状态为前提。KTX 读取项目根下的同级镜像（`webui/server/ktx.ts:134-138` `prepareSemanticLayerForKtx` 经 `syncContentToProjectRoot` 从内容根推送；Docker 中 KTX 以 `--project-dir` 指向项目根启动，`scripts/runtime/docker-entrypoint.sh:827`）。现有同步按 `size + mtime` 跳过（`webui/server/content-mirror.ts:76`），执行层重载回执只核对 `ktx.yaml` 与连接（`webui/server/admin/mcp-runtime-reload.ts:821`）。因此 Lucy 已激活新字节时，KTX 仍可能按旧 Manifest 执行，直到下一次同步，与 HEAD 同等滞后、不构成回归，列为残余风险。镜像按字节校验的定向同步，以及执行层确认已加载同一候选，另登记后续项 RWD-FUP-02，不在 W1a。

**信任边界（委托人 2026-12-09 裁定）。** 能写内容根的一方视同能直接改 Manifest，不作为本机制的防御对象。读前读后两次核对能拦下读期间可观察到的换链、换根与越界；在两次核对之间瞬时换父目录、读完又换回的竞态不在防御范围内（Node 无 `openat`，逐级从根句柄打开只能借 Linux `/proc/self/fd` 实现，开发机不可用），列为残余风险。不经 `catalog-yaml-cache.ts` 的 `metaSignature` 命中，也不经 `loadSourceMap` 的 60 秒 TTL（`acl.ts:398-416`）。

**严格重验（`strictCatalogRevalidate`）。**

1. 首轮：以项目根为锚，先经有界读取入口读 `ktx.yaml`，再从这同一批字节按 `resolveContentPaths`（`webui/server/paths.ts:60`）的现有优先级（环境变量、`paths.content_root`、默认）解析内容根与语义层根，得到本轮内容根身份；不经 `loadContentPaths()` 的缓存（其键不含配置摘要）。随后经有界读取入口读全部 Manifest。次轮同样先重读 `ktx.yaml` 再解析根。
2. 先冻结：与已提交视图比对。「根无法验证」（内容根身份变化或无法解析）或「配置无法验证」（`ktx.yaml` 读失败、解析失败），影响范围无法确定，原子全局冻结：在已提交视图中设置 `globalFrozen`，`sourceState` 先查它，全部来源（含已提交来源、全新连接与全新来源）一律返回冻结；`globalFrozen` 只在第 5 步通过时与按连接、按文件的收窄同一次原子提交清除，第 5 步被拒时保留；`ktx.yaml` 解析成功但摘要变化，按新旧连接集合差冻结受影响连接的来源；Manifest 新增、删除、读失败或摘要不同的文件，冻结其已提交来源。
3. 用首轮的同一批字节解析并构建候选，不再读盘。
4. 次轮复核：重新解析内容根身份、重列文件集合，并经同一有界读取入口重读全部文件、比对 sha256。次轮新发现的不一致，按第 2 步同样规则冻结（根或 `ktx.yaml` 不一致即全局冻结），这些文件本轮不激活、不续期，并排尾随重验。最终查重移到第 5 步，在到期剔除之后进行（见下）。
5. 激活提交：任何激活、续期或解冻的共同前提是两轮的根身份一致、`ktx.yaml` 两轮摘要一致且解析有效。不满足则本轮不激活（首轮无效、次轮转为有效同样不激活，等尾随重验）。满足时，其余文件的换代、续期与解冻原子提交（受「提交保护」约束），全局冻结在此按连接与文件收窄。提交前先经同一到期转换（见「有效视图」）落实到期冻结。每个文件的新 `verifiedAt` 取次轮中该文件字节复核完成的时刻（不取整轮结束或提交时刻）；全局证明（根身份与 `ktx.yaml`）取其次轮复核完成的时刻。提交时按以下次序：① 逐文件剔除已 `now >= verifiedAt + 2 × periodMs` 的候选：已有提交条目的按「有效视图」冻结为 `proof_expired`（保留旧键作冻结定位），首次激活的不激活，均排尾随重验；全局证明已过期则整轮不激活、不续期；② 确定全部须保留旧键的文件（次轮失败、到期剔除、本文件失效序号已变）后，对实际拟提交的「候选条目＋保留的旧键」组合查重直到冲突范围稳定，新发现的冲突按「重复来源名」规则独立原子冻结；③ 其余候选原子提交。

第 2、4 步的冻结，以及构建候选时与第 5 步最终查重发现的跨文件冲突冻结，各自立即原子提交，**与第 5 步的激活提交分开**：冻结一经提交即生效，不随第 5 步被拒而撤回；只有解冻、续期、换代受提交保护约束。

**类型。**

```text
CatalogIndex {
  identity: string              // 本进程启动时生成；重启即不同
  generation: number            // 内容代次，激活字节变化才 + 1
  viewSeq: number               // 视图序号：换代、冻结、解冻 + 1；纯续期（摘要不变、只前移期限）不 + 1
  digest: string                // sha256(内容根身份 + ktx.yaml sha256 + 按 relPath 排序的 relPath 与已激活字节 sha256)
  available: SourceMapState     // 只含可用来源；冻结来源不在其中
  globalFrozen: { reason, since } | null   // 根或配置无法验证，或全局证明到期；查询优先检查
  globalExpiresAt: number       // 全局证明（根身份与 ktx.yaml）次轮复核完成时刻 + 2 × periodMs
  frozen: Map<forwardKey, { reason, relPaths: string[], since }>
  frozenUnknown: Map<connectionId, { reason, relPath, since }[]>   // 无上一代条目的坏文件
  files: Map<relPath, { sha256, verifiedAt, expiresAt, sources: forwardKey[], state, parsed }>   // parsed：已激活字节的 Manifest 解析结果，供出口投影
  periodMs: number              // 提案 60_000，X0 校准
}
CatalogEvidence = { identity, viewSeq, globalSeq, fileSeq }   // fileSeq：该视图中各文件的提交序号
committedCatalogIndex(now) -> { state: "unavailable", retryAfterMs }
                            | { state: "ready", index, evidence, sourceState(connectionId, sourceName) }
sourceState = { state: "available", entry }
            | { state: "frozen", reason, retryAfterMs }
            | { state: "absent" }
reason ∈ proof_expired | change_detected | revalidation_failed | invalid_content | no_committed_index
```

`sourceState` 先查 `globalFrozen`（非空即返回冻结），再查 `frozen`，再查 `available`；MCP 与兼容路径沿用现有引用解析（`acl.ts:544` `resolveSourceEntry`、`acl.ts:2947` `extractTables`：逻辑名、物理表名、省略连接），解析时把冻结条目的旧映射（逻辑名与物理名）与可用条目一起作为候选，按原有连接与限定名规则合并判定：若按原规则会命中或可能命中冻结候选（含裸名、物理名在合并候选中不唯一），走冻结出口或保留既有歧义出口，不得因去掉冻结项而把请求静默绑定到另一健康来源。按原规则（含裸名、物理名、省略连接）在合并候选中唯一命中健康来源、且不可能命中任何冻结候选的请求，原参数照常成交。旧映射只作内部定位，不外露、不参与放行。都没有时，若该连接在 `frozenUnknown` 中有记录则返回冻结（无法证明不存在），否则 `absent`。显式限定连接的引用（如 `A/x`）在离开该连接的查找范围之前先查 `frozenUnknown`：现有解析器在限定连接未命中时会回退到全局唯一名（`acl.ts:582` `resolveSourceEntry`），所以 A 在 `frozenUnknown` 中有记录、且在 A 内未命中时，直接走冻结出口，不回退到其他连接；这次判定计入解析轨迹。`expiresAt = verifiedAt + 2 × periodMs`，判定用 `now >= expiresAt`。

**有效视图。** 主动到期任务、消费兜底与第 5 步激活前共用同一个幂等到期转换：按当前时刻把 `now >= expiresAt` 而尚未冻结的文件原子提交为 `proof_expired` 冻结，`now >= globalExpiresAt` 时原子设置 `globalFrozen`（`proof_expired`）；主动定时器按文件与全局两类期限中最早者排定（`viewSeq` + 1，同时推进到期对象对应的失效序号：文件到期推进该文件的 `fileInvalidationSeq`，全局到期推进 `invalidationSeq`，使已取证未提交的旧候选在第 5 步被拒）。`committedCatalogIndex(now)` 是唯一取视图入口，`now` 取调用时刻，先执行该转换再返回视图与证据。取视图、写出、转发与新写入提交前的证据复核都经这一入口，所以定时器晚跑时，到期后的第一次复核即看到新的 `viewSeq`，旧结果不能越过截止时间写出。鉴权编译只用有效视图的 `available`，冻结来源不参与放行裁决、别名生成或修复提示。

**状态转换（控制面）。**

| 触发 | 处理 | 结果 |
|---|---|---|
| 周期到点、stat／watcher 事件、最早 `expiresAt` 到点（控制面按截止时间主动排定，不依赖请求） | 严格重验 | 见下 |
| 到点时文件已 `now >= expiresAt` 且重验尚未完成 | 先原子冻结该文件来源（`proof_expired`），再重验 | 重验通过后解冻 |
| 文件摘要与已提交一致且次轮复核一致 | `verifiedAt = 该文件次轮字节复核完成时刻`，`expiresAt` 前移 | 续期，不换代 |
| 文件新增、删除或摘要不同 | 第 2 步先冻结；次轮复核一致且解析、校验通过后进入候选 | 与其余文件一起原子提交为新内容代次并解冻 |
| 解析失败 | 该文件 `invalid_content` | 有上一代条目则其全部来源进 `frozen`；没有则记入 `frozenUnknown` |
| 重复来源名 | 候选条目与无法重验文件保留的旧键合在一起，按规范化「连接＋来源名」查重；有冲突则立即原子冻结冲突各方整文件（含其非冲突键），全部键进 `frozen` 并记多方 `relPaths`，`invalid_content`；对剩余条目再查重，直到冲突范围不再扩大。只有无法重验的文件保留旧键作冻结定位；成功复核的文件（含修复、改名、删除）按新声明重算，历史冲突键不阻止解冻 | 跨连接同名不算冲突 |
| 单个文件读失败、越界、次轮不一致 | 该文件 `revalidation_failed` 或 `change_detected` | 同上冻结；不阻塞其他文件提交 |
| 已验证的同一根内枚举失败（根身份两轮一致、`ktx.yaml` 有效，但列目录失败） | 本轮不激活、不续期 | 各文件到 `expiresAt` 由到期转换冻结 |
| 根无法验证或配置无法验证 | 第 2 步全局冻结 | 两轮全局证据通过后在第 5 步按连接与文件收窄 |
| 全局证明 `now >= globalExpiresAt` 且重验尚未完成 | 经「有效视图」原子设置 `globalFrozen`（`proof_expired`） | 全局证明重验通过后在第 5 步按连接与文件收窄解冻 |
| 消费时发现 `now >= expiresAt` | 经「有效视图」先提交冻结，再按冻结出口处理（消费兜底） | 同时请求一次重验；重验时延提案 ≤ 30 s |
| 冻结来源修复 | 下一次严格重验通过 | 移出 `frozen`／`frozenUnknown`，原请求以原参数重试成交 |
| 存在任何失败冻结（读失败、解析失败、根或配置无法验证，含首次重验与已提交后的持续失败） | 控制面按退避自动排重验（提案 1 s 起倍增，上限 30 s），与尾随重验合并，不依赖请求、watcher 或 60 秒周期 | 修复后在退避上限内解冻；无失败冻结时退避复位 |

**提交保护。** 外部失效序号分两级，只由外部事件推进：全局 `invalidationSeq`（根身份或 `ktx.yaml` 的 stat／watcher 事件、无法归属到单个 Manifest 的事件、无法归属到文件的 Lucy 自身写入后显式失效、全局到期任务）；逐文件 `fileInvalidationSeq[path]`（可归属到该 Manifest 的 stat／watcher 事件与显式失效、该文件到期任务）。本轮在第 2、4 步自行提交的冻结只推进 `viewSeq`，不推进任何失效序号，因此不会让本轮自我作废。每次重验开始时记下 `(identity, generation, invalidationSeq)` 与各文件的 `fileInvalidationSeq`。第 5 步提交时，全局三元组任一已变即丢弃本轮全部激活结果（已提交的冻结保留）并排尾随重验；只有部分文件的序号已变时，这些文件本轮不换代、不续期、不解冻，与次轮失败一样保留旧键参与第 5 步②的最终查重，并排尾随重验，其余文件照常提交。因此单个文件持续变更只让它自己按到期冻结，不会耗尽其他文件与全局的证明；同内容代次下的迟到结果也不能清除冻结或续期。同时只有一个重验在途；在途期间的新触发只排一次尾随重验，不加入在途（调用后才开始，与 `runtime/latest-coalescer.ts` 同口径）。

**派生结果的证据绑定。** 由目录派生的结果都携带构建时的 `CatalogEvidence` 与权限代次，且其来源映射取自同一有效视图：`catalog-cache.ts` 的 L1、L2 条目与在途构建（T09；L1、L2 键都加入 `CatalogEvidence`，L1 命中同样按证据判定，`catalog-cache.ts:310-356`），同进程兼容载体的问数护栏目录（跨请求共享消费归 W1b），启用表展示缓存（`enabled-tables.ts` 的 `catalogCache` 条目增加证据，与 T10 的文件签名并存）、角色写路径对已提交 source map 的复用（`admin/roles.ts:294` 的 `getVerifiedCommittedSourceMap` 改取 `committedCatalogIndex()` 并记证据）、草稿预览结果。在既有的输出边界（HTTP 响应写出、MCP 转发前与业务结果输出前、新写入提交前）比对当前证据与权限代次；任一不同即丢弃该派生结果，按原参数在原预算内重算，超出预算时返回对应的可重试状态。每个文件另有提交序号 `fileSeq[path]`，该文件换代、冻结、解冻（含到期冻结）时推进；`globalSeq` 在设置或解除 `globalFrozen` 时推进。MCP 出口（实际转发前、`res.end` 前与发送段）一律先经 `committedCatalogIndex(now)` 取当前视图（即先落实到期冻结）再比对。定向请求（所涉来源由原始引用解析得出）按原始引用对当前视图同步重解析（`acl.ts:582` `resolveSourceEntry` 等现有解析是对视图的同步查表）：解析轨迹与构建时相同，且命中文件的 `fileSeq`、`globalSeq` 与 `identity` 都未变，即证据成立。解析轨迹包括：按原有顺序依次尝试的每个匹配分支（逻辑名、物理名、省略连接等）在视图中的规范化候选集合（含冻结旧映射候选），以及最终命中的分支、来源、所在文件和冻结、歧义出口的判定；任一已尝试分支的候选集合变化，即使最终仍命中同一来源，证据也不成立。无关文件的冻结、解冻或换代不使其失效；新增同名候选会改变相应分支的候选集合而使其失效。全域响应（目录列举、`initialize` 指引、全域元数据）要求当前 `viewSeq` 与构建时全等。期限不逐文件另判：到期由取视图时的到期转换落实为冻结并推进序号，所以正文只含冻结占位的文件（构建前已到期）不会让复核失败，而正文用到其可用内容的文件一到期，复核即失败。缓存条目（L1、L2、启用表展示缓存、角色复用等）的复用仍按 `viewSeq` 全等。冻结、解冻都推进 `viewSeq`，所以同内容代次下的冻结同样使旧派生结果失效。纯续期只前移期限、不推进 `viewSeq`，消费证据保持稳定，跨续期的合法慢请求不因证据变化被丢弃；写出时仍经有效视图按当前时刻检查期限（到期即先冻结、推进 `viewSeq`）与权限代次。凡出口中的 Manifest 派生字段（物理表名、Schema、分区、字段与描述中来自 Manifest 的部分），一律从有效视图投影，不取缓存未命中时独立重读的盘上内容：`catalog-cache.ts:326` 未命中分支中 `loadDescriptionIndexes` 返回的 Manifest 条目只在其字节摘要与有效视图该文件摘要一致时采用，否则该来源按冻结或「描述缺失」返回；启用表展示缓存未命中时，不以扫盘结果生成逻辑名与物理名映射（现行 `enabled-tables.ts` `scanCatalogFromDisk` 直接生成），可用来源的物理表名、Schema、分区等 Manifest 字段一律从有效视图投影，冻结项只给占位（按旧键定位）、不带物理表名；角色写路径的来源映射回退（`roles.ts:294` 的 `loadSourceMapSnapshot({ fresh: true })`）改取有效视图；Agent 编译共享上下文（`admin/agents.ts:1509` `buildSharedCompileContext`，现直调 `buildSourceMapFromDisk`）与行策略模板读取上下文（`admin/routes/row-policy.ts` 模板目录，现独立加载字段目录，见 `:1081` `catalogOfTable`）改取有效视图的已提交文件投影。为此 `CatalogIndex.files` 每个已激活文件保存其 Manifest 的解析结果（表、字段及类型、分区等），投影只取已激活字节的解析结果，不重读盘。旧映射只供冻结定位。Overlay 描述富化不属目录权威，只附加于可用来源，冻结来源不附加。

**重启。** W1a 不持久化目录索引。控制面启动时在就绪前完成首次严格重验；完成前 `committedCatalogIndex()` 为 `unavailable`（`no_committed_index`），就绪判定沿用 `readyz` 真实语义，不因分批提前为真。首次整根列举失败时按退避自动重试直到成功。首次重验中个别文件失败照常冻结，其余来源可用。数据面在重启窗内的行为属 W1b。

**消费出口（T14b）。** 写入处理器一律按 `dryRun !== false` 分流（省略即预检，现行语义见 `admin/agents.ts:2356`、`admin/roles.ts:4110,5095,5346`、`admin/routes/row-policy.ts:869,905`）：预检走读取出口，`dryRun:false` 走动作出口。每个接入点在入口判一次来源状态，并在输出边界按上文做证据复核。

| 接入点 | 冻结来源的出口 |
|---|---|
| `GET /api/connections/:connId/tables`（`index.ts:2760`） | 200；冻结来源给 `{state:"frozen", reason, retryAfterMs}` 占位，同连接其余来源照常 |
| `GET /api/admin/row-policy/templates`（`admin/routes/row-policy.ts:715`）、`POST …/templates/batch`（`:745`） | 200；涉及冻结来源的条目给占位 |
| 预检：Agent 创建与保存（`POST /api/admin/agents`、`PATCH /api/admin/agents/:userId`）；角色创建、保存、复制、删除（`POST /api/admin/roles`、`PATCH`／`DELETE /api/admin/roles/:roleId`、`POST /api/admin/roles/:roleId/copy`）；`POST /api/admin/roles/_preview`；`POST /api/admin/roles/preview-row-policy`（`admin/row-policy-routes.ts:161`）；行策略模板创建与修改（`POST …/templates`、`PATCH …/templates/:name`）；模板候选校验（`POST /api/admin/row-policy/templates/validate`，复用模板预检处理器，`admin/routes/row-policy.ts:827`，返回来源影响与可用于保存的 `candidateDigest`） | 200 与来源级冻结状态；受影响来源省略业务字段，整次不签发确认对象、`previewProof` 与 `candidateDigest` |
| 动作：上一行中实际写入的处理器带 `dryRun:false`（`roles/_preview` 与 `preview-row-policy` 只有读取出口） | 先鉴权，再按已登记操作原样重放既有回执；涉及冻结来源的新写入返回 D 类 503 `CatalogIndexUnavailable` 与 `Retry-After`，零写入 |
| 同进程 MCP，统一规则：凡由 Lucy 进程写出、含来源映射或业务结果的工具响应，一律在实际转发前与实际发送前复核 `CatalogEvidence`，专用出口与 `initialize` 握手无例外。实际发送前：`res.end` 只把正文交给审计缓冲层（`mcp-proxy.ts:9645-9650`），真正发送在 `webui/server/security/response-commit.ts:293` `await ledger.prepare()` 之后、`:309` 起的同步发送段；目录证据在该同步段与现有权限复核一起同步复核（此后不再有异步等待），发送段不改写正文、不重新登记审计：过滤、占位与修复提示裁剪都在 `res.end` 之前完成，发送段只在已登记的正文之间选择。证据成立时发送原正文；不成立时，若已备有备选，则发送备选。备选在 `res.end` 之前与原正文一样完整预构建为「状态码＋响应头＋正文」，响应头按备选正文自行计算 `Content-Length`（现有握手按正文设长度，`mcp-proxy.ts:5402-5404`）；其摘要与原正文在同一次 `ledger.prepare()` 中登记（`security/ledger.ts:39` 的 `PreparedResponseSummary` 增加可选 `alternate: {status, bytes, sha256}`，本期只有 `initialize` 使用）；发送段成对选择响应头与正文。发送备选时，终态 `delivered` 的摘要写入实际发送的 `{status, bytes, sha256}` 与 `variant: "alternate"`（`ledger.delivered` 增加可选的实际发送摘要），审计投影按既有规则取最新事件中的响应摘要字段（`security/projector.ts:187-189`），因此关联实际发送的正文；否则照现有撤权分支（`response-commit.ts:313-318`）发送不含内容的可重试错误，终态 `failed`、原因 `catalog_evidence_changed_after_prepare`。审计持久化失败沿用现有 `audit_prepare_failed` 503 出口（`:298-306`）。各分支在 `res.end` 之前的提前复核保留，只用于尽早拦截与生成修复提示，不代替发送段复核。透传与元数据工具（`entity_details`、`sl_validate`、`dictionary_search`、`discover_data` 等，入口鉴权 `acl.ts:5737` 起）在 `res.end` 前按有效视图拦截或过滤（定向调用按所涉来源判定，全域响应滤掉冻结来源，无法可靠归属来源的结果走可重试出口），发送段按上述定向／全域规则复核。专用出口（除发送段复核外，另按下列各自规则决定拦截或替换的正文）：`lucy_catalog`（含 `catalog-cache.ts` L2 命中后的复核）与兼容别名 `kx_catalog`、`lucy_read_source`、`lucy_query`、`lucy_explain_query`、`lucy_freshness`（`mcp-proxy.ts` 取目录后异步读时间戳，由发送段复核证据）、`lucy_certified_route` 与 `lucy_report_template`（共用写出函数 `respond` 在 `mcp-proxy.ts:6091`，`:6126` 起为门禁拒绝分支；`:6203`、`:6242` 经 `forwardAuthorizedLucyQuery` 转发后由各自分支经 `respond` 写出业务结果；目录证据带到实际转发与发送段复核，错误修复提示中裁掉冻结来源） | JSON-RPC 错误 `data.reason: catalog_index_unavailable:<reason>`、`data.retryable: true`、`data.retryAfterMs`；`lucy_catalog` 与 `kx_catalog` 对冻结来源给占位，其余来源照常 |
| 同进程 MCP `initialize` 动态指引（`mcp-proxy.ts:3098` 写出来源行、物理表名与示例；现有握手复核 `instructionsProof` 只含策略版本、权限快照与 source map 版本，`:2857-2861`） | 来源行与示例取自有效视图，冻结来源不写入；`CatalogEvidence` 并入握手复核：`res.end` 之前不一致即在原预算内重算，来不及重算时沿用基础指引（不含可见范围）；`res.end` 时把基础指引的完整响应（状态码、响应头与正文）作为备选一并交给缓冲层，与原正文在同一次 `ledger.prepare()` 中登记；发送段复核不一致时发送该备选；握手照常成功 |
| 尚无已提交索引 | 读取路径 200 且全部来源按 `no_committed_index` 冻结；动作 D 类 503；MCP 同上可重试错误 |

**出口全集与边界门禁（T14b）。** 上表列出有特殊出口形态的接入点，不是出口全集；全集由下列边界保证。T14a 之后，原始目录加载器只允许在目录索引模块（`webui/server/catalog/catalog-index.ts`）内调用：`buildSourceMapFromDisk`、`loadSourceMapSnapshot`、`getVerifiedCommittedSourceMap`、`getSourceMapDiagnostics`（`proxy/acl.ts`）、`loadDescriptionIndexes`／`loadDescriptionIndexesUncached`（`proxy/source-descriptions.ts`）、`scanCatalogFromDisk`（`enabled-tables.ts`），以及对 `_schema/` 文件的 `readCatalogYamlEntry`（`catalog-yaml-cache.ts`）。其余模块只经 `committedCatalogIndex(now)` 取视图与投影，冻结来源因此在任何出口都只以占位或冻结出口出现。现有直接调用方按此迁移，迁移清单（2026-12-09 工作树核对）：`admin/roles.ts:294-296`、`admin/agents.ts:1511`、`admin/routes/row-policy.ts:1081` `catalogOfTable`、`proxy/policy-snapshot.ts:73`、`proxy/caliber-binding-registry.ts:468`、`proxy/source-ambiguity-gate.ts:614`、`proxy/catalog-cache.ts:295,359`、`proxy/source-descriptions.ts:533`、`proxy/row-policy-catalog.ts`、`runtime/wal-ops-dependency-runtime.ts:149,228`、`ops/ops-ktx-shared-inputs.ts:337`、`enabled-tables.ts:463,547`，以及行策略按表反查 `GET /api/admin/row-policy/views/tables`（`admin/routes/row-policy.ts:950`，列表投影 `admin/row-policy-views.ts:779`）与 `GET …/views/table`（`:982`，单表详情 `row-policy-views.ts:498`）。目录读取方分两类（委托人 2026-12-09 裁定）。权威消费方：同进程 MCP、鉴权与行策略编译、Agent／角色／行策略模板的预览与写入、启用表与行策略反查展示，以及上述迁移清单所列模块（另含 `proxy/query-guardrails.ts`、`ops/ops-source-batch.ts`，后者在实施时按其输出是否进入鉴权或问数复核归类，默认归权威类），一律只经有效视图，冻结来源只以占位或冻结出口出现。编辑与诊断面：语义层编辑器（`semantic-layer.ts`；`GET /api/sources`（`index.ts:1424`）与 `/api/sources/:conn/:schema/:table` 的读取、校验、导入、版本与恢复，`index.ts:1440-1735`）、项目概览 `project.ts` `readUnifiedProject`、Overlay 编辑（`overlay.ts`）、Manifest 追加写入（`schema-manifest-append.ts`）、连接导入范围（`admin/import-scope.ts:157`）与目录重载及其历史（`catalog-reload.ts`，`index.ts:3388`）。编辑与诊断面显示盘上内容，使运维方始终能看到并修复坏文件，但须满足：响应按来源附带取自 `committedCatalogIndex(now)` 的核验状态（`available`；`frozen` 带原因；盘上字节与已激活摘要不同时为 `unverified`）；不签发确认对象、`previewProof` 或 `candidateDigest`；其输出不作为鉴权、问数或证明的输入；编辑器保存按「Lucy 自身写入后的显式失效」推进该文件的失效序号并触发重验。门禁：新增一个边界测试，扫描 `webui/server` 非测试源码，(1) 原始目录加载器只出现在目录索引模块与编辑诊断类模块；(2) 权威类模块不得导入编辑诊断类模块的读取器，也不得经 `readCatalogYaml`（`catalog-yaml-cache.ts:137`）、`readYamlDocument`（`semantic-layer.ts:341`）或直接文件读取访问 `_schema/` 路径；违反任一即失败。读取出口的统一规则：凡经有效视图投影的 HTTP 读取响应，在写出前（最后一次异步等待之后）按上文定向／全域规则复核证据，冻结来源 200 占位、省略业务字段，不签发确认对象、`previewProof` 与 `candidateDigest`；动作路径按上表 503。行策略按表反查沿用现有分页协议，分页预览缓存竞态（AX7／AX8）仍归 W2。

Admin 目录状态接口返回每个文件最近一次成功重验时间与 `expiresAt`（展示改动以 REQ-0172 交互合同为准，本增量只交付接口字段）。

**故障注入清单（单元与集成测试，W1a 内全部通过才算本项冻结生效）。** F1–F8 照 Spec SC-11 原文，其中 F1、F2 分别在首轮之前与两轮之间各注入一次，后者断言被次轮复核拦下、不激活；F6 断言在候选提交之前被拦下；F8 另含只改 `ktx.yaml` 增删连接而旧 Manifest 仍在盘上。另加：跨连接同名时冻结一方，裸名与物理名引用不误绑定到健康一方，显式限定的健康请求照常成交；同窗冻结一个无关来源时，健康来源的裸名、物理名与省略连接引用照常成交；`kx_catalog` 与 `initialize` 动态指引在构建完成后、写出前来源被冻结（拦下或回到基础指引，握手照常成功），修复后照常；`lucy_certified_route` 与 `lucy_report_template` 转发后、写出前来源被冻结（拦下且修复提示不含冻结来源），同窗健康请求照常，解冻后原参数成交；挂起 `ledger.prepare()` 期间来源被冻结或到期（实际发送前拦下，审计摘要与实际正文一致），逐一覆盖透传与元数据工具、`lucy_catalog`／`kx_catalog`、`lucy_read_source`、`lucy_query`、`lucy_explain_query`、`lucy_freshness`、`lucy_certified_route`、`lucy_report_template` 与 `initialize`（使用真实审计存储；客户端完整收到基础指引，`Content-Length` 与正文一致，握手成功；`prepared` 记录含备选摘要，终态事件与审计投影的响应摘要均为备选摘要），同窗健康请求照常；健康来源 B 的定向请求自身挂起 `prepare()`、期间只有不在其涉及文件集内的 A 冻结（B 原参数一次成交，实际正文与 `prepared` 摘要一致）；对照：期间 B 或其解析候选文件冻结（发送不含内容的可重试错误，终态原因 `catalog_evidence_changed_after_prepare`，解冻后原参数成交）；裸名 `x` 原本只命中 B，等待 `prepare()` 期间另一连接新增同名 `x`（重解析变为歧义，发送不含内容的可重试错误；以限定名重试成交）；行策略按表反查列表与单表详情在写出前来源被冻结（200 占位、无物理表名与生效行策略），同窗健康来源照常，解冻后原参数恢复；边界测试在权威类模块新增一处原始加载器调用、编辑器读取器导入或 `_schema/` 直读即失败；语义层编辑器单表读取在来源冻结时照常返回盘上内容并带冻结或未验证状态，修复保存后经重验解冻，期间不签发任何确认；目录重载与历史读取在来源冻结时逐表结果带核验状态、无确认对象；连接 A 首次重验有坏文件（`frozenUnknown`）、健康连接 B 有唯一的 `x`：`A/x` 走冻结出口、不回退绑定到 B，同窗 `B/x` 照常成交，A 修复后 `A/x` 原参数成交；模板候选校验在写出前来源被冻结（200、来源级冻结状态、无 `candidateDigest`），同窗不涉及冻结来源的校验照常；B 的逻辑名与物理名同为 `x`，等待 `prepare()` 期间另一连接新增逻辑名 `x`（解析器会退回物理名分支仍命中 B，但逻辑名分支候选集合已变，复核不成立，发送不含内容的可重试错误）；A 在构建前已到期，再构建并发送 `lucy_catalog`（A 只给占位、B 正常返回，发送段复核通过）；单个 Manifest 在每轮重验期间都产生 watcher 事件、持续跨两个证明周期（该文件按自身到期冻结且旧键仍参与最终查重；其余文件与全局证明每轮照常续期不冻结，纯 MCP 原参数照常成交），根或 `ktx.yaml` 事件与无法归属的事件仍整轮拒绝；合法同源慢查询跨一次纯续期仍一次成交，同窗冻结则被拦下；元数据透传工具（定向与全域各一）转发后、实际发送前来源被冻结（定向拦下、全域滤掉冻结来源、无法归属走可重试出口），同窗健康调用照常，解冻后原参数成交；A 由 `x` 改为 `y`、B 接手 `x`、第 5 步 A 候选先到期而 B 仍有效（A 保留旧键 `x`，最终查重冻结 B 整文件含非冲突键）；全局证明先于文件证明到期且重验未完成、定时器延迟（消费时经到期转换全局冻结，转发与写出均被拦下）；A 在次轮开头复核完成后被改写且事件未送达、其余文件拖过两个周期（A 按自身复核时刻判过期，不续期、不激活，排尾随重验），首次激活情形同样不激活；`lucy_freshness` 取目录后来源被冻结（最终写出前拦下），同窗健康请求照常，修复后原参数成交；Manifest 被换成无写端 FIFO（不阻塞，该文件 `revalidation_failed`，其余健康来源照常续期）；只改 `paths.content_root`、旧目录仍在、连接集合不变（按本轮 `ktx.yaml` 字节解析新根，不再验证旧目录）；只改字段类型、尚未激活时的 Agent 预检、模板批读与写入（输出与写入均用已提交字段类型）；以物理表名、省略连接两种引用访问冻结来源（走冻结出口），同窗健康请求照常，修复后原参数成交；假时钟下无请求、无 watcher 事件，读失败、解析失败、配置无效三种冻结均在退避上限内自动发起恢复重验；读前已换根、读后核对完才换回（读前读后两次核对都落在替代根上，被本轮身份核对拦下）；全局冻结时查询全新连接与全新来源均返回冻结，第 5 步被拒后全局冻结仍在；首次激活与来源已冻结两种情形下，次轮完成后挂起至候选到期再提交（被拒）；A 把声明由 `x` 改为 `y`、B 首轮接手 `x`、A 次轮失败保留旧键 `x`（最终查重发现冲突，B 整文件含非冲突键冻结，激活被拒后冻结仍在）；键相同、只改物理表名、启用表缓存未命中且尚未激活（发现变更之前且证明仍有效时输出已提交值；发现变更后断言冻结占位）；次轮之前把文件换成越界符号链接；读文件期间把父目录换成链接；同路径换根；首轮配置无效、次轮转为有效（本轮不激活）；次轮读完后挂起、消费先触发到期、旧候选恢复提交（被拒）；发现冲突后第 5 步被拒（冲突双方保持冻结）；冲突一方改名或删除后解冻；L1、L2 均未命中而盘上内容尚未激活（冻结项无物理表名、描述或业务字段，健康项照常）；启用表混合响应（同上）；`ktx.yaml` 读失败与解析失败（全局冻结，恢复后收窄解冻）；次轮首次发现变更且第 5 步被拒（该文件保持冻结，不回到旧内容）；延迟定时器、恰在 `expiresAt` 写出旧结果（被拒）；L2 未命中而 L1 命中旧证据（不输出）；stat 不变的同长度改写（直接改字节并还原 mtime）在下一次严格重验即被发现；首轮发现变更后、解析期间到达的并发请求看到冻结而非旧内容；续期但摘要不变（不换代、`expiresAt` 前移）；无任何请求、重验未完成时恰好到期也会冻结；列表持续失败两个周期后冻结，恢复后解冻；重验进行中再改写（尾随重验得到最新字节）；同内容代次的迟到重验结果不能清除冻结或续期；冻结后旧 L2 条目、启用表展示缓存与角色已提交 source map 复用均不再输出；首次启动即有坏文件（该连接按 `frozenUnknown` 冻结，其余连接可用）；首次整根列举失败后自动恢复（假时钟）；坏文件保留旧键而健康候选声明同键（双方整文件冻结，非冲突键也不可用）；跨连接同名不冲突；冻结文件修复后解冻；重启后持续失败再恢复；单文件冻结时同连接其他文件的来源照常可用；尚无已提交索引时读取路径 200 全冻结、动作 503；冻结下预检 200 且无确认、已登记操作原样重放、新写入 503 且零写入。

### UAT 主验收目标修订（委托人 2026-12-09）

以后按新目标验收：**前台 WebUI 配置面在大 Agent 数 × 大启用表／宽 Role 表数下仍可用**；业务表事实行数／仓内数据量不作本条成败主因。合同落点：[suite.md 主验收目标](../qa/uat/suites/runtime-work-deduplication/suite.md#主验收目标委托人-2026-12-09)、[cases.md](../qa/uat/suites/runtime-work-deduplication/cases.md)、[scale-baseline「产品主验收与夹具旁证」](../qa/uat/scale-baseline.md)；机器断言：`check-uat-scale-baseline` 对 T3M 追踪行改为 WARN。另待开发授权的缺口仍以 FUP 为准，优先 **RWD-FUP-07**（同窗多 Agent＋前台）。

### W1a 跑次后续项（RWD-FUP-05 起）

来自 [2026-12-09 W1a 跑次](../qa/uat/suites/runtime-work-deduplication/runs/2026-12-09-w1a-v11/report.md)，按委托人 2026-12-09 裁定以 RWD-FUP 编号登记，不入活跃池、不新增 REQ；各项另待开发授权。

| 编号 | 内容 |
|---|---|
| RWD-FUP-05 | MCP 代理冷激活在目录依赖漂移后熔断且无逃生，`policy-runtime` 仍报健康；有意重启计入熔断窗。属 REQ-0171 范围 |
| RWD-FUP-06 | `target-10k` 冷启后 `commitEffectivePolicy` 编译阻塞控制面（稳态 `readyz` 7／60 超时）；5k 宽角色提交 54 s 且 `runtimeAck=false` |
| RWD-FUP-07 | **P0（配置面子结论）。** W1a：`target-3m` 10 路真实 MCP＋前台同窗触发 `budget_admission_pause`／`budget_rss_replace`，治理读 429，Agent 页 60 s 未自愈。**实测根因（2026-12-09）：** 诊断采集器子进程（~99 MiB）与 `ktx admin runtime status`（~110 MiB）瞬时叠加，叠加监督器单次采样即替换（合同要求连续 2 次＋≤90 s 宽限未实现）。**确定方案（阈值 576／640 不变；另待开发授权；委托人 2026-12-09 裁定 A）：** 主闭合＝D＋E 达成 RWD-09§4 **硬门 (a) 零替换**；C 只闭合准入暂停 **429** 自愈（P1-58 v1.3，约 30 s），**不**把 `SERVICE_DRAINING`／`GATEWAY_UNAVAILABLE` 纳入 30 s。顺序 **D＋A → E → C**。A＝暂停／替换事件 `procBreakdown`（≤16）。B2／B3／B4 非本次成因或待定。合同／套件：[REQ-0171](../specs/lucy-20261202-control-data-plane-decoupling-spec.md) §5／§6、[P1-58 v1.3](../specs/lucy-20261119-roles-agent-read-responsiveness-spec.md)、[cases RWD-09 §4](../qa/uat/suites/runtime-work-deduplication/cases.md#rwd-09-整份文档读路径去重sc-09-读路径分项)、[W1a 报告 FUP-07](../qa/uat/suites/runtime-work-deduplication/runs/2026-12-09-w1a-v11/report.md)。**实施约束见下「RWD-FUP-07 实施约束」。** **开发落地与初步实测（2026-12-10，委托人已授权开发；候选镜像 `project-lucy:fup07-dev`，基线 `5bf39e87`＋未提交改动；未提交；阶段／状态未变）：** D＋A＝监督器连续 2 次采样才替换、启动 90 s 宽限内只暂停、事件含 `procBreakdown`≤16，Go 单测通过（含单次尖峰不替换、宽限、明细上限）；E＝诊断采集与 ktx 刷新单槽互斥，槽位忙跳过且保留上次快照，去掉延迟期满强制并行 fork；C＝429 `WORKLOAD_CAPACITY_BUSY` 约 30 s 自动重试（2→3→5 s 后每 5 s），两处 15 s 行程计时对该码重置，Token 页接入同一重试，三页「服务忙碌，正在自动重试…」。**`target-3m`／2C／4Gi 复用卷实测：** KScc 10 路×2＋20 路同窗各配前台三页 3 轮，共 318 个 1 s 采样，进程树峰值 533.6 MiB（supervisor 峰值 548.9 MiB），≥576 MiB 为 0，进程数最多 3，无新的 `budget_admission_pause`／`budget_rss_replace`，代数不变；KScc 全部完成且答案正确，三页无 429。**确定性暂停注入（真实 Chrome 1920×1080）：** 暂停 20 s，三页均显示忙碌提示、429 间隔 2／3／5／5 s，放行后 1.3–2.3 s 自愈、无手动点击；暂停 38 s 超窗，约 33 s 内重试 8 次后回到「任务较多，请稍后重试。」＋「重试」，放行后需手动重试（与裁定 A 一致）。**限制：** 此前两轮 10 路亦未复现暂停（概率触发），本轮零触发只是旁证；未跑 supervisor 真实触发暂停／替换的端到端路径、未跑 target-10k；注入的是 supervisor 暂停标记，非真实 RSS 越线。证据：`inbox/uat-w1a-v11/` 下 `fup07-procs-f7.tsv`、`fup07-events-f7.ndjson`、`kscc-f7c10.json`／`kscc-f7c10b.json`／`kscc-f7c20.json`、`fup07-inject-h20.json`／`fup07-inject-h38.json` 与截图（临时目录，可随时删除；跑次报告正式化前须另存入测试台）。 |

### RWD-FUP-07 实施约束（委托人 2026-12-09 裁定 A；另待开发授权）

1. **口径：** 仅 `429 WORKLOAD_CAPACITY_BUSY` 放宽到约 30 s；替换停服窗的 502／503／断连不扩窗。UAT 主证据是硬门 (a) 零替换；暂停 429 用确定性注入验证 (b)；替换若仍发生只验 `child_ready` 后 60 s 内可恢复（可一键重试），见 [cases RWD-09 §4](../qa/uat/suites/runtime-work-deduplication/cases.md#rwd-09-整份文档读路径去重sc-09-读路径分项)。
2. **落地顺序：**（1）Go 监督器 D＋A：连续 2 次采样 ≥640 才替换、≤90 s 启动宽限（宽限内只暂停不替换）、事件 `procBreakdown`；576 MiB 暂停保持单次采样＋滞回；单测：单次瞬时越 640 不替换。（2）控制面 E：`diagnostic-snapshot` 与 ktx 刷新单槽互斥，`controlAdmissionPaused` 或槽位忙则跳过本轮、保留上次快照，去掉延迟期满强制并行 fork。（3）前台 C：`apiClient`／`displayQueryOptions`／`adminGovernanceListQueries`（tokens 接 `displayRetryFor`）与三页忙碌提示；同步 P1-58 锁定测试与 RTL。
3. **行程超时陷阱：** `DISPLAY_READ_JOURNEY_MS`（15 s）与 roster 有界读的 React Query `signal` WeakMap 目前多在 `isDisplayPendingError` 时清理。实现 30 s 的 `WORKLOAD_CAPACITY_BUSY` 重试时**必须**对应该码同步清理／重置这两处计时，否则约 15 s 会抛 `DISPLAY_READ_TIMEOUT`／`ROSTER_READ_TIMEOUT`，合同窗口只剩一半。
4. **验证：** 注入暂停验三页 30 s 自愈；Docker `target-3m` 重跑 10／20 路同窗多轮（覆盖 60 s ktx 与 10 s 采集器周期），留存 1 s 进程级采样与 `procBreakdown`，核 (a) 与最坏叠加 < 576 MiB。
| RWD-FUP-08 | 并发下问数预算存储不可用（503 `audit_unavailable`）与 `initialize` 指引超时回落 |
| RWD-FUP-09 | 规模检查读旧 `access.yaml`；RWD-12 请求名；RWD-09 组件测试依赖被忽略的 `ktx.yaml`（追踪行 vs `TRACE_MAX_ROWS`：check 已改为 WARN 旁证，文档冲突项关闭） |
| RWD-FUP-10 | WAL 栈 Agent 配置时间线读审计 `config_change_log`，WAL 提交不写该表 |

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

v1.1 增量另需 SC-09 至 SC-13 各自取得 RWD 新编号跑次（UAT 套件修订过审后登记），按 Spec 所列资源档与规模独立判定；W1b、W2 范围的分项记 `BLOCKED`，不以本增量代替。

## 风险

- 目录换代交错时，旧构建可能覆盖新值。对照订阅撤权、生成中发布、旧代迟到和取消后重试。
- 共享文件解析可能吞掉损坏状态或偏离发布基线。保留阶段内校验、提交前新事实与恢复审计，验证共享 Overlay 和磁盘变更。
- 大表索引可能把不同的别名合并，P95 SQL 可能增加 SQLite 临时排序。以身份、别名和顺序等价拦截前者，以冷响应回退门、事件循环门、执行计划、RSS 和并发审计检测后者。
- 外部目录的一次总截止会约束慢源。保留空队列健康源的全量成功测量，并分别验证排队、超时、权限、超限和配置换代，确认合法重试可达。
