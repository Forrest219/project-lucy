# 2026-12-29 · Lucy 0.45.0 卡顿强杀、入口错误与字段读取专项复核

后续记录见[两项 P0 修复、实测与重建期间的可用性限制](p0-report.md)。

| 项目 | 记录 |
|---|---|
| 范围 | LUCY-043、LUCY-044 · [REQ-0310](../../../../../../backlog/entries/REQ-0310-runtime-stability.md) / [REQ-0282](../../../../../../backlog/entries/REQ-0282-lucy-read-source-qualified-name-alias-resolution.md) |
| 授权 | 委托人授权腾讯云测试环境对齐同版、复现、取证、分析、修复和测试。客户实例未操作。未发布修复镜像。 |
| 执行 | Codex 主查、修复与实测。KSXC 的 deepseek-v4.1-flash-1214 参与只读排查、字段协议实现、用例及风险复审。 |
| 基线 | 客户与腾讯云均报 0.45.0 / 21e5b9b0a93590eb1102daa5119d234f02aeea6c，客户 KTX 0.16.0。修复工作树基于 main 6ea011815，非交付制品。 |
| 判定 | 已复现可导致 502 和进程更换的阻塞。修复候选通过单源专项。批量描述变更存在读回失败。保留 P0，整套 RS-00 至 RS-13、UAT-MIP 与上线门禁未判通过。所有时间为北京时间。 |

后续调查见[三项风险的对照实验和优化方案](risks.md)，包含批量读回、聚合过滤和切换分段计时。

## 1. 能从客户材料确认什么

受控取证材料对应 2026-12-29 的 LUCY-043、LUCY-044 事件。48 项校验匹配。使用 README、503 现场核查、查询摘要和 15:50 取证包，含 8,274 条访问与 69 条因果诊断。以下只保留脱敏结论。

13:51:01 至 15:51:01 内，升级前已有四次同类强杀。14:47:04 升级停机是 TERM、退出码 0。升级后又出现四次父进程确认卡顿并强杀，均为 KILL、137。最后心跳 RSS 约 1,357 至 1,833 MiB，限额 8,192 MiB。退出动作有明确记录，不能仅凭 137 判为 OOM，也不能据此认定是升级新引入。

| 升级后强杀 | 至新进程首次 readyz 200 | 旧进程末条访问至新进程首次 readyz 200 |
|---|---:|---:|
| 15:07:39 | 43.0 s | 55.1 s |
| 15:11:14 | 39.8 s | 52.0 s |
| 15:19:55 | 39.4 s | 50.6 s |
| 15:43:46 | 39.5 s | 54.1 s |

这是采样间隔。15:20:32 两个入口概览均返回 503，健康与 MCP 出现 502。15:20:34.374 已见新进程就绪，15:20:47 外部复测恢复。其余三次缺少对应入口探测。15:23 至 15:33 仍有五组 6.3 至 6.8 秒卡顿，与 30 分钟内三次替换预算相符。

末次心跳的部分在途请求在退出前已返回 200。窗口内 619 条 404 中，升级前 277 条，升级后 316 GET、26 DELETE，未见 POST 404。缺少现场线程栈、上游错误原文和完整进程日志，无法将四次退出逐一归于某个工具或用户。

15:50 的 activation=current 与 execution.status=unknown 可以同时成立。mcp-runtime-execution.ts 按本代有效观测计算业务连接，4 个有加载证据、8 个未观测。verification.detail 的 14 个来自 12 月 24 日的历史验证，不能当作当前加载数量，也不能把未观测一律判成离线。本次保留该显示问题，未改健康状态逻辑。

## 2. 腾讯云同版对照与回退

- 测试机从 70da7d2c 切到已有 20261229-r1 amd64 离线包，版本记录标记 productionReady=false。两端 tar SHA-256 为 `a4b5f9f0ebb0a893f67f5e0ad231c00f55fa24b9d202ad052577a2c980f9f5e2`，镜像清单为 `sha256:19b007775e582c869bc169cddac805c354cc1f419b33aade5ff5efb35f35d999`。客户未提供镜像摘要，只能确认同提交。
- 先备份，再停写补齐末次挂载数据。原 Compose 项目和配置保留，仅切换镜像并平滑重载测试网关。16:07:34.967 开始切换，排空达到时限，旧 WebUI 正常退出。16:07:58.827 新容器启动，16:09:44.317 直连和网关均验证通过。维护到双端验证约 129 秒，未实现零中断。
- 原版复用脚本报 FAIL，唯一差异为来源实测 3,401、旧断言 3,400。切换前备份已有新增结算来源。ktx.yaml、access.yaml 及配置、语义、运行目录的 207、283、282 份 YAML 分别与备份一致。未改断言、未删来源。模拟角色可见 3,182 个来源和 35 项工具。
- 保留旧镜像和测试机 `lucy-debug-20261229-21e5/backup/` 的 Compose 配置、挂载备份与停机增量。若需回退，先保全切换后写入，核对数据兼容性，在原项目恢复旧镜像引用并仅重建 Lucy，再核对双端就绪、MCP 初始化、清单与计数。未经增量核对不得用旧快照覆盖当前数据。
- 17:08 再次复核直连及网关的 health 和 readyz 均为 200，WebUI 第 2 代 PID 1480，容器未重启，oom、oom_kill 均为 0。测试机保留同版原包，隔离回放副本已清理。该版本仍有可复现的风险。

### 同版触发链

1. 模拟角色的工具清单给出 connectionId 和 sourceName。错误的 entities[].table 在 117 ms 内返回工具输入错误，HTTP 200。
2. 16:09:48.158 发起一笔合法 data_schema_get。就绪探测超过 1.5 s，访问进展中断约 7.79 s。诊断报 7,317 ms 卡顿，窗口唯一 POST /mcp 占 8,058 ms。
3. 16:09:56.343 父进程 TERM，16:10:01.424 KILL，PID 485 以 137 退出，动作为 confirmed_stall。网关 13.414 s 后返回 502。16:10:04.963 第 2 代启动，16:10:36.108 记载非正常退出，16:10:41 已恢复。此处实测的是 502。客户的 503 与替换期间无可用后端的时序吻合。
4. 同表 data_query_run 耗时 20.190 s 成功，期间 35/35 次探活成功，最慢 249 ms。长请求本身不足以解释强杀。参见 scripts/runtime/docker-entrypoint.sh 的活性检测与 TERM/KILL，以及 webui/server/runtime/webui-replace-supervisor.ts 的触发条件。保留原有监督阈值。

### 隔离进程定位

在同机同容器启动独立 Node 进程，以同一批字节调用 acquireCoherentReadSourceBundle。通过 parseYamlImpl 对原解析函数逐次计时，以 monitorEventLoopDelay 采样 10 ms。字段暴露依赖用空快照隔离，编译缓存使用副本或空目录。这是目录阶段的受控对照。原服务代码未替换。

| 版本及缓存 | 首次墙钟 / 最大循环延迟 | 第二次墙钟 / 最大循环延迟 |
|---|---:|---:|
| 交付版 | 17,952 / 8,477 ms | 未测 |
| 候选，已有编译缓存 | 3,903 / 414 ms | 1,529 / 242 ms |
| 候选，空编译缓存 | 15,657 / 231 ms | 1,679 / 217 ms |

三组均为 3,401 个来源，目录摘要前缀 `9a6f4d77619d9786`，快照指纹前缀 `d6f3e9896b`。交付版 buildOnce 逐份同步解析，读一个来源也要解析另外两份各 6,748,186 字节的清单，分别占用主线程 8,106、8,422 ms。阻塞量级与在线复现相符。冷读总耗时仍偏长。

## 3. 修复决策及相互独立的错误

### 大目录与重建

- 单源读取在 `webui/server/proxy/read-source-resolution.ts` 对实读内容取 SHA-256。大于等于 128 KiB 的清单按相同摘要优先复用常驻对象或普通模式的已编译内容，未命中交给既有 YAML 工作线程。ktx.yaml 不写入编译库。保留完整文件集、前后快照校验、字段权限、未知来源隐藏和错误拒绝。
- 单源专项通过后，追加手动重建索引触发另一例 confirmed_stall。独立测量发布影响分析、执行确认集的最长主线程停顿为 7,579 和 10,981 ms。迁移大清单解析后分段验证为 65 和 79 ms，前后同为 3,176 项描述变化和 2 项度量变化。该组数字来自分段开发验证。
- 完整链路另有执行层读回。提交基线后同一份清单会按来源反复解析，实测三源 6,088 ms，最大延迟 2,152 ms。改为单次读回内按文件复用后为 2,545 和 53 ms。保留独立源文件优先，下一次读回重新读盘。工作线程异常时停止确认。客户未提供手动重建的证据。
- DeepSeek 复审核出了全局异步改造的类型、发布锁异常路径和错误归类风险。最终将异步比较入口限定在手动重建，沿用原有比较逻辑，普通发布、发布重试和恢复保留原合同。当前文件与历史基线分开读，保留锁内强制重读。大文件解析器故障与坏 YAML 分别处理。未改 KTX、权限、超时或强杀预算。

### 字段工具

现场两种 `entities[].table` 形状均可重现 `invalid_arguments:lucy_read_source:source_required`。上游 entity_details 与本地 lucy_read_source 同时授权时，工具列表原先按先到者保留定义，可能对外声明批量参数，实际执行却走单源处理器。腾讯云模拟角色清单正常。客户当时的 tools/list 未捕获，无法确定参数来自错误声明还是客户端自行生成。

修复 `webui/server/mcp/tool-profile.ts`，规范工具优先使用已授权的单源声明。只授权新鲜度时要求 view=freshness_only，只有 entity_details 时不虚构单源能力。保留旧名称及执行权限。使用修复版本后，单源示例为 `{"connectionId":"demo","sourceName":"orders"}`。大目录旧版上合法请求也可能触发卡顿，不建议反复重试。

### 聚合问数对照

保持相同过滤值、连接、度量及 limit，使用本地 SQLite 合成表，经真实 data_query_run 检查工具返回值。先用 sqlite-demo 验证时，连字符使四段过滤字段被输入校验拦截。随后使用无连字符的独立模拟连接 simdemo，固定对应测试角色，避免混入命名和权限差异。

| 度量 | 过滤字段 | 维度 | 工具结果 |
|---|---|---|---|
| orders.total_amount | orders.region | 有 / 无 | 均成功 |
| simdemo.main.orders.total_amount | simdemo.main.orders.region | 有 / 无 | 均返回“失败原因尚未确认” |
| orders.total_amount | simdemo.main.orders.region | 无 | 同样失败 |
| simdemo.main.orders.total_amount | orders.region | 无 | 成功 |
| main.orders.total_amount | main.orders.region | 无 | 成功 |

在该夹具中，四段过滤字段足以触发错误，省略维度不构成必要条件。REQ-0263 约定带度量时遇不可解析前缀保留上游行为。未静默删除连接前缀、改写过滤条件或扩权。可将连接放在 connectionId，按来源使用 `表.字段`，有歧义时用经确认的 `schema.表.字段`。客户失败仍需对应 trace 的上游原文核对，不能从同一通用错误推断后端原因完全相同。

## 4. 验证记录

本地以独立 Compose 项目运行，2 CPU、4 GiB，缓存 arm64 运行环境 `project-lucy:req0207-1e236d979`，只读挂载候选 server 代码。纯 MCP 与 API 覆盖后端路径，未进行前台交互或客户环境试验。

- 先写失败用例，覆盖工具顺序、仅有上游工具、冷读与复用、同长度变更、快照漂移、坏文档、读回跨批次变更和工作线程故障。额外核对旧协议与授权组合。
- lean 用例单源 157 ms，旧工具 81 ms，就绪 4/4。以 REQ-0330 两份各 6,748,186 字节的大清单改变注释强制冷读。合法 MCP 冷读 12,220 ms，按表名读 778 ms，未知来源正确拒绝，旧调用 906 ms，双并发各 1,328 ms。99/99 次就绪，最慢 126 ms，PID 382 第 1 代未变。
- 追加重建时，原合成清单的 int 类型被执行层拒绝。首版异步化虽有 135/135 就绪且 HTTP 200，但索引退出码 1，不计成功。改成 number 后，索引成功，随后逐来源读回再次强杀。修复重复解析后，在两份清单各修改 1,588 处描述，重建 88,319 ms，退出码 0，激活 confirmed，578/578 就绪，最慢 34 ms，进程未换。执行确认抽样 32 项，60 秒窗口内未取得其中一项度量定义，semanticExecutionStatus=failed。保留失败记录，未放宽读回门槛。
- 最终代码在同套容器复验。订单表第一次夹具错误使用顶层 description，索引器拒绝并退出 1。改用正式的 descriptions.human 与 descriptions.ai 后，同时改变两份大清单注释和一张真实订单表的描述，28,703 ms 返回，索引退出码 0，基线第 4 代，激活与执行均 confirmed，188/188 次就绪，最慢 24 ms。单源 226 ms、旧工具 124 ms、两路并发 408/414 ms。短名聚合带维度 5,994 ms，不带维度 966 ms，工具均成功。此结果只覆盖单表读回，不抵消上条批量失败。

### 复跑方法

1. 在隔离环境用既有 SQLite demo 初始化订单表，启用并发布其结构和独立源。使用 scripts/uat/req0330-fixture.mjs 的两个大清单做压力输入。做索引实测时将模拟列类型从 int 改为支持的 number。不得把夹具写入共享实例。
2. 在监听 readyz 和进程代次时，先初始化 MCP 并取工具列表。改变清单注释强制新摘要，依次发起错误批量形状、合法单来源、按表名、未知来源、旧名、两路并发调用。检查 HTTP、工具 isError、结果内容和进程连续性。
3. 在隔离实例分别修改全量模拟描述和真实单源描述。通过正常的手动重建接口提交，逐项核对 HTTP、reindex.exitCode、activationStatus、semanticExecutionStatus、读回明细及之后的合法问数。不得删除失败记录、跳过执行确认或把 HTTP 200 单独计作通过。
4. 下轮应在可读回的规模夹具上复测 32 个描述变更的执行确认，验证冷读时延及混合负载，按 [套件](../../suite.md) 补全稳定性和 MIP。若现场再现，需要时间对齐的进程代次、卡顿栈、对应请求开始结束和网关 upstream 状态。现场上游错误只需脱敏类别及对应追踪编号。

### 回归结果

开发机在容器负载并行时出现 REQ-0316 的三项分片耗时超过 50 ms 和一次重建 API 测试超时。停止隔离 Compose 项目、保留卷后，按原阈值单进程复测，22 个文件共 221 项均通过，WebUI TypeScript 校验通过。未修改计时用例。并行负载下的时延稳定性仍待规模回归。

台账勾连、阶段镜像及 Spec/Plan 检查通过。保留仓库存量架构提示。修复基线与 21e5b9b0 的 webui/server 目录仅 lucy-version.ts 存在差异。后端及测试补丁可在该交付提交上通过 git apply --check，未用该提交构建发布镜像。

在 webui 目录复跑本次定向集可使用以下命令。

```sh
node_modules/.bin/vitest run --maxWorkers=1 \
  server/__tests__/req0282 server/__tests__/req0252 \
  server/__tests__/mcp-proxy-smoke.test.ts server/__tests__/webui-replace-supervisor.test.ts \
  server/__tests__/catalog-yaml-cache server/__tests__/compiled-manifest \
  server/__tests__/req0338 server/__tests__/mcp-proxy-acl.test.ts \
  server/__tests__/req0316 server/__tests__/mcp-proxy-catalog-cache.test.ts \
  server/__tests__/publish-impact.test.ts server/__tests__/semantic-execution-defs.test.ts \
  server/__tests__/api.semantic-assets.reindex.test.ts \
  server/proxy/schema-prefixed-field-reference.test.ts \
  server/__tests__/semantic-execution-settle-spx05.test.ts
npm run typecheck
```
