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
| 状态 | S4｜实现已落地，待验收（v1.0，[Codex CLI 独立终审](../reviews/2026-12-03-req0173-v1-final-review.md)）。后端／脚本静态代码与独立 CR（[S4-B0](../reviews/2026-12-05-s4-b0-static-code-review.md)、[CR-T5b](../reviews/2026-12-05-s4-b2-t5b-static-cr.md)）已 PASS；v1.1 增量（SC-09 至 SC-13 与 RWD-FUP-01，统一架构合同 §10 W1a）：开发授权已获得（委托人 2026-12-09：「批准后续的任务，建议暂时不重建 docker，只做 code review, 结束后再统一做 docker 重建验证，迭代」），T09 至 T12 代码已落地、单元测试与独立代码审查迭代中（SC-09 写路径口径待委托人裁定），T13 未开工；T14a、T14b 待本 Plan「X-11 控制面冻结」经 Codex CLI 终审通过后开工（委托人 2026-12-09 裁定该门禁只约束 T14）；WebUI／Docker／统一验证后置；≠ UAT PASS；≠ 功能合同收口；≠ 可上线。 |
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

对应 Spec v1.1 的 SC-09 至 SC-13 与需求池 RWD-FUP-01。下方「X-11 控制面冻结」须经 Codex CLI 终审通过（合同 §12）；委托人 2026-12-09 裁定该门禁只约束 T14a、T14b，T09 至 T13 不依赖 X-11，可先开工。每个工作单元先写失败测试，再改实现，改完过独立代码审查。Docker 重建与正式跑次在全部单元合入后统一进行，不逐单元重建。

| 工作单元 | 修改入口 | 单元验证 | 正式验收 |
|---|---|---|---|
| T09 同代目录单飞 | `webui/server/proxy/catalog-cache.ts`：L2 未命中按 L2 键登记在途构建，同键并发请求共享一次；构建开始时记下目录纪元与权限代次，完成时任一已变则不写回 L2（现状按完成时的纪元写键，`catalog-cache.ts:389-392`）；失败构建按实例条件移除；调用方取消只结束本次等待，共享构建不随单个订阅者取消。增加计数 `catalogPayloadBuilds` | 同 Agent 同代 10 个并发冷调用构建 = 1，结果与单次构建逐字节等价；失败后同键重试重新构建；一个订阅者取消不影响其余；构建中途换代时旧结果不写入新键、换代后的请求不加入旧构建 | SC-13 |
| T10 启用表目录摘要 | `webui/server/enabled-tables.ts` `schemaDirDigest` 改用 `metaSignature`（size、mtimeMs、ino、ctimeMs），与 `catalog-yaml-cache.ts` 同口径。只服务启用表展示 GET（`index.ts:2760`），不作鉴权 | 同长度改写并拨回 mtime、同名删除重建两种情形下缓存失效且展示结果更新（修复前失败） | RWD-FUP-01。SC-11 F1／F2 由 T14 字节核验取证 |
| T11 治理读 SQL 有界 | `admin/tokens.ts`、`admin/agent-statistics-queries.ts`、`admin/agents.ts`、`admin/audit.ts`、`admin/agent-statistics-display.ts`：最近使用改为按用户＋令牌前缀走索引 `LIMIT 1`；`config_change_log` 加 `(target_id, ts)` 索引；统计预取三档合并 | 固定夹具上改前／改后输出逐字段等价；`EXPLAIN QUERY PLAN` 走索引、无无界窗口；统计预取请求数断言 | SC-12 |
| T12 整份文档去重 | Agent／角色写路径共享同一已解析快照；WAL 读端整份渲染与规范摘要按 WAL 修订号 memo，提交窗读点保持新读；三页 GET 不做冷证明重算；`revoked_tokens` 读取有界 | 单次写入整份处理计数 ≤ 2；同修订号渲染与摘要各 1 次；三页 GET 冷证明重算 = 0；`revoked_tokens` 单次读取行数有界；`test:equivalence` 通过；锁内次序与 `previewProof` 不变 | SC-09 |
| T13 冷启动分批 | `commitSplitReadOnlyPolicy`、`reloadCatalog` 分批让出事件循环；编译后 manifest JSON 写在私有数据目录（目录 0700、文件 0600，与 WAL 库同一信任边界，不放在宿主可改的项目根），内嵌源文件 sha256 与 JSON 载荷 sha256，两者都核对通过才命中，否则回到 YAML 解析；`yaml-parse-async.ts` 设 `resourceLimits` | 篡改或截断 JSON、保留源 sha256 而改写有效 JSON 载荷，三种情形都回到 YAML 且结论一致；就绪不提前 | SC-10 |
| T14a 已提交目录索引（控制面） | 新模块 `webui/server/catalog/catalog-index.ts`：`CatalogIndex`、`committedCatalogIndex()`、`strictCatalogRevalidate()`、重验调度与来源冻结状态，按下方冻结稿 | 冻结稿故障注入清单逐条通过 | SC-11 控制面分项 |
| T14b 同进程消费出口 | 下方「消费出口」所列 HTTP 与同进程 MCP 接入点 | 每个接入点的冻结、同窗健康请求成交与原参数恢复 | SC-11 兼容载体分项 |

REQ-0171 W1c（I-171-CAT）在 T14a 定出 `CatalogIndex` 类型后进行，见 REQ-0171 Plan。分进程数据面消费（含 X-10）属 W1b；分页预览缓存与冻结的竞态（合同 X-11 r8 AX7／r9 AX8）属 W2。均不在本增量。

### X-11 控制面冻结（待 Codex CLI 终审）

**权威与粒度。** 目录索引的输入是两部分实际字节：项目根 `ktx.yaml`（取连接集合）与语义层下 `**/_schema/*.yaml`。文件集合与 `buildSourceMapFromDisk`（`webui/server/proxy/acl.ts:422-486`）及 KTX 读取的相同。连接集合以 `ktx.yaml` 为准（`catalog-reload.ts:221-240` 同口径），未在其中配置的连接的 Manifest 不进入索引，来源记 `absent`。每个 Manifest 文件是一个证明单元，`ktx.yaml` 是全局证明单元。stat、mtime、watcher 只触发重验，不用于续期或跳过核验。发布证明快路径仅在 `assessPublishReuse` 返回 `enabled`（`webui/server/publish-authority.ts:776-800`）时可用；现行部署无围栏校验器，W1a 一律走严格重验，受管但缺证明的根同样走严格重验与现有恢复门禁，发布证明快路径登记为后续项，不作已实现主张。

**有界读取入口（两轮共用）。** 内容根身份 = 项目根与语义层目录的 `realpath` 及其 `(dev, ino)`。每轮开始时捕获本轮内容根身份。读每个文件：① 读前重新解析项目根与语义层根的 `realpath` 与 `(dev, ino)`，须与本轮捕获的内容根身份完全一致，文件 `realpath` 必须在根内；② 以 `O_RDONLY | O_NOFOLLOW | O_NONBLOCK` 打开（与 `webui/server/access-store/acl-preparation-file.ts:68` 同口径，被换成 FIFO 等也不会阻塞），句柄上 `fstat` 须为普通文件，记下 `(dev, ino)`；③ 经该文件描述符读出字节并算 sha256；④ 读后再次解析：根的 `realpath` 与 `(dev, ino)` 仍须与本轮内容根身份一致，文件 `realpath` 仍在根内且 `lstat` 的 `(dev, ino)` 与 ② 相同。读前根身份、打开后的 `fstat` 与读后根身份串成该文件的本轮证明；只比较读前读后彼此相同不算通过。任一不符（含父目录换成链接、同路径换根），或越界、非普通文件、读失败，按该文件 `revalidation_failed`；根本身不符则按「根无法验证」处理。

**信任边界（委托人 2026-12-09 裁定）。** 能写内容根的一方视同能直接改 Manifest，不作为本机制的防御对象。读前读后两次核对能拦下读期间可观察到的换链、换根与越界；在两次核对之间瞬时换父目录、读完又换回的竞态不在防御范围内（Node 无 `openat`，逐级从根句柄打开只能借 Linux `/proc/self/fd` 实现，开发机不可用），列为残余风险。不经 `catalog-yaml-cache.ts` 的 `metaSignature` 命中，也不经 `loadSourceMap` 的 60 秒 TTL（`acl.ts:398-416`）。

**严格重验（`strictCatalogRevalidate`）。**

1. 首轮：以项目根为锚，先经有界读取入口读 `ktx.yaml`，再从这同一批字节按 `resolveContentPaths`（`webui/server/paths.ts:60`）的现有优先级（环境变量、`paths.content_root`、默认）解析内容根与语义层根，得到本轮内容根身份；不经 `loadContentPaths()` 的缓存（其键不含配置摘要）。随后经有界读取入口读全部 Manifest。次轮同样先重读 `ktx.yaml` 再解析根。
2. 先冻结：与已提交视图比对。「根无法验证」（内容根身份变化或无法解析）或「配置无法验证」（`ktx.yaml` 读失败、解析失败），影响范围无法确定，原子全局冻结：在已提交视图中设置 `globalFrozen`，`sourceState` 先查它，全部来源（含已提交来源、全新连接与全新来源）一律返回冻结；`globalFrozen` 只在第 5 步通过时与按连接、按文件的收窄同一次原子提交清除，第 5 步被拒时保留；`ktx.yaml` 解析成功但摘要变化，按新旧连接集合差冻结受影响连接的来源；Manifest 新增、删除、读失败或摘要不同的文件，冻结其已提交来源。
3. 用首轮的同一批字节解析并构建候选，不再读盘。
4. 次轮复核：重新解析内容根身份、重列文件集合，并经同一有界读取入口重读全部文件、比对 sha256。次轮新发现的不一致，按第 2 步同样规则冻结（根或 `ktx.yaml` 不一致即全局冻结），这些文件本轮不激活、不续期，并排尾随重验。次轮确定哪些文件须保留旧键之后、尝试激活之前，对「候选条目＋保留的旧键」最终组合再查重直到冲突范围稳定；新发现的冲突按「重复来源名」规则独立原子冻结。
5. 激活提交：任何激活、续期或解冻的共同前提是两轮的根身份一致、`ktx.yaml` 两轮摘要一致且解析有效。KTX 读取的是项目根下的同级镜像（`webui/server/ktx.ts:134-138` `prepareSemanticLayerForKtx` 经 `syncContentToProjectRoot` 从内容根推送，Docker 中 KTX 以 `--project-dir` 指向项目根启动，`scripts/runtime/docker-entrypoint.sh:827`），内容根与项目根不同时，换代（新字节激活）另需该文件在镜像中同 relPath 的字节经同一有界读取入口核得 sha256 与候选一致；不一致的文件本轮不换代、保持冻结（`change_detected`），沿用现有同步与目录重载确认路径推送后由尾随重验激活。续期与解冻同样要求镜像一致。内容根即项目根时两视图重合，该条件自然满足；不满足则本轮不激活（首轮无效、次轮转为有效同样不激活，等尾随重验）。满足时，其余文件的换代、续期与解冻原子提交（受「提交保护」约束），全局冻结在此按连接与文件收窄。提交前先经同一到期转换（见「有效视图」）落实到期冻结；新的 `verifiedAt` 取次轮复核完成的时刻，不取提交时刻；提交时若候选已 `now >= verifiedAt + 2 × periodMs`，拒绝本轮激活与续期并排尾随重验。

第 2、4 步的冻结，以及构建候选时与第 4 步最终查重发现的跨文件冲突冻结，各自立即原子提交，**与第 5 步的激活提交分开**：冻结一经提交即生效，不随第 5 步被拒而撤回；只有解冻、续期、换代受提交保护约束。

**类型。**

```text
CatalogIndex {
  identity: string              // 本进程启动时生成；重启即不同
  generation: number            // 内容代次，激活字节变化才 + 1
  viewSeq: number               // 视图序号：换代、冻结、解冻、续期导致的状态变化都 + 1
  digest: string                // sha256(内容根身份 + ktx.yaml sha256 + 按 relPath 排序的 relPath 与已激活字节 sha256)
  available: SourceMapState     // 只含可用来源；冻结来源不在其中
  globalFrozen: { reason, since } | null   // 根或配置无法验证；查询优先检查
  frozen: Map<forwardKey, { reason, relPaths: string[], since }>
  frozenUnknown: Map<connectionId, { reason, relPath, since }[]>   // 无上一代条目的坏文件
  files: Map<relPath, { sha256, verifiedAt, expiresAt, sources: forwardKey[], state, parsed }>   // parsed：已激活字节的 Manifest 解析结果，供出口投影
  periodMs: number              // 提案 60_000，X0 校准
}
CatalogEvidence = { identity, viewSeq }
committedCatalogIndex(now) -> { state: "unavailable", retryAfterMs }
                            | { state: "ready", index, evidence, sourceState(connectionId, sourceName) }
sourceState = { state: "available", entry }
            | { state: "frozen", reason, retryAfterMs }
            | { state: "absent" }
reason ∈ proof_expired | change_detected | revalidation_failed | invalid_content | no_committed_index
```

`sourceState` 先查 `globalFrozen`（非空即返回冻结），再查 `frozen`，再查 `available`；MCP 与兼容路径沿用现有引用解析（`acl.ts:544` `resolveSourceEntry`、`acl.ts:2947` `extractTables`：逻辑名、物理表名、省略连接），解析时把冻结条目的旧映射（逻辑名与物理名）与可用条目一起作为候选，按原有连接与限定名规则合并判定：若按原规则会命中或可能命中冻结候选（含裸名、物理名在合并候选中不唯一），走冻结出口或保留既有歧义出口，不得因去掉冻结项而把请求静默绑定到另一健康来源；只有按原规则显式限定、唯一命中健康来源的请求照常成交。旧映射只作内部定位，不外露、不参与放行。都没有时，若该连接在 `frozenUnknown` 中有记录则返回冻结（无法证明不存在），否则 `absent`。`expiresAt = verifiedAt + 2 × periodMs`，判定用 `now >= expiresAt`。

**有效视图。** 主动到期任务、消费兜底与第 5 步激活前共用同一个幂等到期转换：按当前时刻把 `now >= expiresAt` 而尚未冻结的文件原子提交为 `proof_expired` 冻结（`viewSeq` + 1，同时推进 `invalidationSeq`，使已取证未提交的旧候选在第 5 步被拒）。`committedCatalogIndex(now)` 是唯一取视图入口，`now` 取调用时刻，先执行该转换再返回视图与证据。取视图、写出、转发与新写入提交前的证据复核都经这一入口，所以定时器晚跑时，到期后的第一次复核即看到新的 `viewSeq`，旧结果不能越过截止时间写出。鉴权编译只用有效视图的 `available`，冻结来源不参与放行裁决、别名生成或修复提示。

**状态转换（控制面）。**

| 触发 | 处理 | 结果 |
|---|---|---|
| 周期到点、stat／watcher 事件、最早 `expiresAt` 到点（控制面按截止时间主动排定，不依赖请求） | 严格重验 | 见下 |
| 到点时文件已 `now >= expiresAt` 且重验尚未完成 | 先原子冻结该文件来源（`proof_expired`），再重验 | 重验通过后解冻 |
| 文件摘要与已提交一致且次轮复核一致 | `verifiedAt = 次轮复核完成时刻`，`expiresAt` 前移 | 续期，不换代 |
| 文件新增、删除或摘要不同 | 第 2 步先冻结；次轮复核一致且解析、校验通过后进入候选 | 与其余文件一起原子提交为新内容代次并解冻 |
| 解析失败 | 该文件 `invalid_content` | 有上一代条目则其全部来源进 `frozen`；没有则记入 `frozenUnknown` |
| 重复来源名 | 候选条目与无法重验文件保留的旧键合在一起，按规范化「连接＋来源名」查重；有冲突则立即原子冻结冲突各方整文件（含其非冲突键），全部键进 `frozen` 并记多方 `relPaths`，`invalid_content`；对剩余条目再查重，直到冲突范围不再扩大。只有无法重验的文件保留旧键作冻结定位；成功复核的文件（含修复、改名、删除）按新声明重算，历史冲突键不阻止解冻 | 跨连接同名不算冲突 |
| 单个文件读失败、越界、次轮不一致 | 该文件 `revalidation_failed` 或 `change_detected` | 同上冻结；不阻塞其他文件提交 |
| 已验证的同一根内枚举失败（根身份两轮一致、`ktx.yaml` 有效，但列目录失败） | 本轮不激活、不续期 | 各文件到 `expiresAt` 由到期转换冻结 |
| 根无法验证或配置无法验证 | 第 2 步全局冻结 | 两轮全局证据通过后在第 5 步按连接与文件收窄 |
| 消费时发现 `now >= expiresAt` | 经「有效视图」先提交冻结，再按冻结出口处理（消费兜底） | 同时请求一次重验；重验时延提案 ≤ 30 s |
| 冻结来源修复 | 下一次严格重验通过 | 移出 `frozen`／`frozenUnknown`，原请求以原参数重试成交 |
| 存在任何失败冻结（读失败、解析失败、根或配置无法验证，含首次重验与已提交后的持续失败） | 控制面按退避自动排重验（提案 1 s 起倍增，上限 30 s），与尾随重验合并，不依赖请求、watcher 或 60 秒周期 | 修复后在退避上限内解冻；无失败冻结时退避复位 |

**提交保护。** 外部失效序号 `invalidationSeq` 只由外部事件推进：stat／watcher 事件、Lucy 自身写入后的显式失效、到期任务。本轮在第 2、4 步自行提交的冻结只推进 `viewSeq`，不推进 `invalidationSeq`，因此不会让本轮自我作废。每次重验开始时记下 `(identity, generation, invalidationSeq)`，第 5 步提交时任一已变即丢弃本轮的激活结果（已提交的冻结保留）并排尾随重验；因此同内容代次下的迟到结果也不能清除冻结或续期。同时只有一个重验在途；在途期间的新触发只排一次尾随重验，不加入在途（调用后才开始，与 `runtime/latest-coalescer.ts` 同口径）。

**派生结果的证据绑定。** 由目录派生的结果都携带构建时的 `CatalogEvidence` 与权限代次，且其来源映射取自同一有效视图：`catalog-cache.ts` 的 L1、L2 条目与在途构建（T09；L1、L2 键都加入 `CatalogEvidence`，L1 命中同样按证据判定，`catalog-cache.ts:310-356`），同进程兼容载体的问数护栏目录（跨请求共享消费归 W1b），启用表展示缓存（`enabled-tables.ts` 的 `catalogCache` 条目增加证据，与 T10 的文件签名并存）、角色写路径对已提交 source map 的复用（`admin/roles.ts:294` 的 `getVerifiedCommittedSourceMap` 改取 `committedCatalogIndex()` 并记证据）、草稿预览结果。在既有的输出边界（HTTP 响应写出、MCP 转发前与业务结果输出前、新写入提交前）比对当前证据与权限代次；任一不同即丢弃该派生结果，按原参数在原预算内重算，超出预算时返回对应的可重试状态。冻结、解冻都推进 `viewSeq`，所以同内容代次下的冻结同样使旧派生结果失效。凡出口中的 Manifest 派生字段（物理表名、Schema、分区、字段与描述中来自 Manifest 的部分），一律从有效视图投影，不取缓存未命中时独立重读的盘上内容：`catalog-cache.ts:326` 未命中分支中 `loadDescriptionIndexes` 返回的 Manifest 条目只在其字节摘要与有效视图该文件摘要一致时采用，否则该来源按冻结或「描述缺失」返回；启用表展示缓存未命中时，不以扫盘结果生成逻辑名与物理名映射（现行 `enabled-tables.ts` `scanCatalogFromDisk` 直接生成），可用来源的物理表名、Schema、分区等 Manifest 字段一律从有效视图投影，冻结项只给占位（按旧键定位）、不带物理表名；角色写路径的来源映射回退（`roles.ts:294` 的 `loadSourceMapSnapshot({ fresh: true })`）改取有效视图；Agent 编译共享上下文（`admin/agents.ts:1509` `buildSharedCompileContext`，现直调 `buildSourceMapFromDisk`）与行策略模板读取上下文（`admin/routes/row-policy.ts` 模板目录，现独立加载字段目录，见 `:1081` `catalogOfTable`）改取有效视图的已提交文件投影。为此 `CatalogIndex.files` 每个已激活文件保存其 Manifest 的解析结果（表、字段及类型、分区等），投影只取已激活字节的解析结果，不重读盘。旧映射只供冻结定位。Overlay 描述富化不属目录权威，只附加于可用来源，冻结来源不附加。

**重启。** W1a 不持久化目录索引。控制面启动时在就绪前完成首次严格重验；完成前 `committedCatalogIndex()` 为 `unavailable`（`no_committed_index`），就绪判定沿用 `readyz` 真实语义，不因分批提前为真。首次整根列举失败时按退避自动重试直到成功。首次重验中个别文件失败照常冻结，其余来源可用。数据面在重启窗内的行为属 W1b。

**消费出口（T14b）。** 写入处理器一律按 `dryRun !== false` 分流（省略即预检，现行语义见 `admin/agents.ts:2356`、`admin/roles.ts:4110,5095,5346`、`admin/routes/row-policy.ts:869,905`）：预检走读取出口，`dryRun:false` 走动作出口。每个接入点在入口判一次来源状态，并在输出边界按上文做证据复核。

| 接入点 | 冻结来源的出口 |
|---|---|
| `GET /api/connections/:connId/tables`（`index.ts:2760`） | 200；冻结来源给 `{state:"frozen", reason, retryAfterMs}` 占位，同连接其余来源照常 |
| `GET /api/admin/row-policy/templates`（`admin/routes/row-policy.ts:715`）、`POST …/templates/batch`（`:745`） | 200；涉及冻结来源的条目给占位 |
| 预检：Agent 创建与保存（`POST /api/admin/agents`、`PATCH /api/admin/agents/:userId`）；角色创建、保存、复制、删除（`POST /api/admin/roles`、`PATCH`／`DELETE /api/admin/roles/:roleId`、`POST /api/admin/roles/:roleId/copy`）；`POST /api/admin/roles/_preview`；`POST /api/admin/roles/preview-row-policy`（`admin/row-policy-routes.ts:161`）；行策略模板创建与修改（`POST …/templates`、`PATCH …/templates/:name`） | 200 与来源级冻结状态；整次不签发确认对象与 `previewProof` |
| 动作：上一行中实际写入的处理器带 `dryRun:false`（`roles/_preview` 与 `preview-row-policy` 只有读取出口） | 先鉴权，再按已登记操作原样重放既有回执；涉及冻结来源的新写入返回 D 类 503 `CatalogIndexUnavailable` 与 `Retry-After`，零写入 |
| 同进程 MCP：`lucy_catalog`（含 `catalog-cache.ts` L2 命中后的复核）、`lucy_read_source`、`lucy_query`、`lucy_explain_query`、`lucy_freshness`（`mcp-proxy.ts` 取目录后异步读时间戳，在最终写出前复核证据） | JSON-RPC 错误 `data.reason: catalog_index_unavailable:<reason>`、`data.retryable: true`、`data.retryAfterMs`；`lucy_catalog` 对冻结来源给占位，其余来源照常 |
| 尚无已提交索引 | 读取路径 200 且全部来源按 `no_committed_index` 冻结；动作 D 类 503；MCP 同上可重试错误 |

Admin 目录状态接口返回每个文件最近一次成功重验时间与 `expiresAt`（展示改动以 REQ-0172 交互合同为准，本增量只交付接口字段）。

**故障注入清单（单元与集成测试，W1a 内全部通过才算本项冻结生效）。** F1–F8 照 Spec SC-11 原文，其中 F1、F2 分别在首轮之前与两轮之间各注入一次，后者断言被次轮复核拦下、不激活；F6 断言在候选提交之前被拦下；F8 另含只改 `ktx.yaml` 增删连接而旧 Manifest 仍在盘上。另加：内容根与项目根分离时新根已验证而镜像仍为旧字节（不换代、保持冻结，同步确认后激活）；跨连接同名时冻结一方，裸名与物理名引用不误绑定到健康一方，显式限定的健康请求照常成交；`lucy_freshness` 取目录后来源被冻结（最终写出前拦下），同窗健康请求照常，修复后原参数成交；Manifest 被换成无写端 FIFO（不阻塞，该文件 `revalidation_failed`，其余健康来源照常续期）；只改 `paths.content_root`、旧目录仍在、连接集合不变（按本轮 `ktx.yaml` 字节解析新根，不再验证旧目录）；只改字段类型、尚未激活时的 Agent 预检、模板批读与写入（输出与写入均用已提交字段类型）；以物理表名、省略连接两种引用访问冻结来源（走冻结出口），同窗健康请求照常，修复后原参数成交；假时钟下无请求、无 watcher 事件，读失败、解析失败、配置无效三种冻结均在退避上限内自动发起恢复重验；读前已换根、读后核对完才换回（读前读后两次核对都落在替代根上，被本轮身份核对拦下）；全局冻结时查询全新连接与全新来源均返回冻结，第 5 步被拒后全局冻结仍在；首次激活与来源已冻结两种情形下，次轮完成后挂起至候选到期再提交（被拒）；A 把声明由 `x` 改为 `y`、B 首轮接手 `x`、A 次轮失败保留旧键 `x`（最终查重发现冲突，B 整文件含非冲突键冻结，激活被拒后冻结仍在）；键相同、只改物理表名、启用表缓存未命中且尚未激活（仍输出已提交值）；次轮之前把文件换成越界符号链接；读文件期间把父目录换成链接；同路径换根；首轮配置无效、次轮转为有效（本轮不激活）；次轮读完后挂起、消费先触发到期、旧候选恢复提交（被拒）；发现冲突后第 5 步被拒（冲突双方保持冻结）；冲突一方改名或删除后解冻；L1、L2 均未命中而盘上内容尚未激活（冻结项无物理表名、描述或业务字段，健康项照常）；启用表混合响应（同上）；`ktx.yaml` 读失败与解析失败（全局冻结，恢复后收窄解冻）；次轮首次发现变更且第 5 步被拒（该文件保持冻结，不回到旧内容）；延迟定时器、恰在 `expiresAt` 写出旧结果（被拒）；L2 未命中而 L1 命中旧证据（不输出）；stat 不变的同长度改写（直接改字节并还原 mtime）在下一次严格重验即被发现；首轮发现变更后、解析期间到达的并发请求看到冻结而非旧内容；续期但摘要不变（不换代、`expiresAt` 前移）；无任何请求、重验未完成时恰好到期也会冻结；列表持续失败两个周期后冻结，恢复后解冻；重验进行中再改写（尾随重验得到最新字节）；同内容代次的迟到重验结果不能清除冻结或续期；冻结后旧 L2 条目、启用表展示缓存与角色已提交 source map 复用均不再输出；首次启动即有坏文件（该连接按 `frozenUnknown` 冻结，其余连接可用）；首次整根列举失败后自动恢复（假时钟）；坏文件保留旧键而健康候选声明同键（双方整文件冻结，非冲突键也不可用）；跨连接同名不冲突；冻结文件修复后解冻；重启后持续失败再恢复；单文件冻结时同连接其他文件的来源照常可用；尚无已提交索引时读取路径 200 全冻结、动作 503；冻结下预检 200 且无确认、已登记操作原样重放、新写入 503 且零写入。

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
