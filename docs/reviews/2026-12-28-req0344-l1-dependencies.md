# REQ-0344 L1 暂存与预览复用核验

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0344 L1 暂存与预览复用核验 |
| 文档类型 | S3 依赖核验与验证记录 |
| 版本 | v0.1 |
| 撰写日期 | 2026-12-28 |
| 撰写人 | Codex |
| 委托人 | 张星辰 |
| 基于材料 | [Spec](../specs/lucy-20261228-managed-batch-consumption-spec.md) · [Plan](../plans/lucy-20261228-managed-batch-consumption-plan.md) · [联调前置](2026-12-28-managed-batch-d0-l0.md) |
| 适用范围 | 本地受管协议与合成依赖验证，不含业务 UAT |
| 输出位置 | docs/reviews/2026-12-28-req0344-l1-dependencies.md |

## 基座核对

2026-12-28 核对后再开发。工作树基于 `origin/main@a035c56c8`，数据加工目录已有配置、交接、基础 schema，另有同一 S3 工作树的 L0 合同。尚无可直接挂接的通用暂存、预览、热加载和新鲜度登记。主干需求台上的规划状态不能当作运行模块已合入的证据。

`origin/feat/moz-integration-20261228@1c64a121f` 已含上述主干。其 `webui/server/modules/data-modeling` 与 `integration/lucy-moz-sync-20261228@a45eae545` 逐文件无差异，包含 MySQL 目标准备增量。核对基准采用前者。没有把整条集成分支合入本工作树，也没有新建另一套暂存库。

| 所有者和既有接口 | 可直接复用 | 受管产品仍需单独控制 |
|---|---|---|
| REQ-0248 · config.ts、handoff.ts | 开关、能力探测、交接核验、敏感内容检查 | 独立来源显式空交接号，受保护来源按受信登记复核，禁止用空值豁免 |
| REQ-0249 · staging.ts 的 executeGovStagingSubmit、StagingStore、FileStagingStore | 普通 v1 语法和正文、现有锁与审计意图、批次落盘、重投去重和提交身份 | 受管主体、产品、目标命中任一都不能降级。通用 stagingDigest 忽略两处时间，受管签封覆盖完整正文和时间。实际写入前必须复核，避免等待写锁期间失效 |
| REQ-0249 · staging-routes.ts 与现有审批逻辑 | 目标连接及 MySQL 物理列检查基础、现有审批入口 | L1 实读列型和回执不替代 L2 授权、审批独立性和可见性屏障。通用 approved_published 不能直接映射为 active |
| REQ-0306 · orchestration.ts | 身份检查顺序、预览上限、错误隔离 | 现有预览按 product_id 取值。受管批次必须按回执和视图定位，不回退到最新产品样本 |
| REQ-0250 · freshness-cache.ts | 原产品的查询缓存与刷新机制 | 按产品缓存的暂存态不能充当生效证据。受管读数按消费绑定，最新尝试另列。通用 registerModeledProductFromBatch 及启动时水合路径都需隔离 |

## 独立基线验证

在临时目录从 `1c64a121f` 导出 webui 与 scripts/release，使用匹配的已安装依赖。最初只导出 webui 时缺少 lucy-build-revision.mjs，补齐同一提交的脚本后，运行 `node_modules/.bin/vitest run --maxWorkers=1 server/modules/data-modeling`，原有 5 个文件 152 项全部通过。

在该临时副本叠加本地 L0 变更，使用 L0 合成样例，经 preflight 后调用原有 executeGovStagingSubmit。每次重新打开同一临时 FileStagingStore。原生版本且 handoff_id=null 首次 staged，重投返回相同批次，文件中仅一批，审计替身仅调用一次。仅改 exported_at，旧暂存实现视为重复，受管 preflight 在原证明下拒绝。此负对照说明须先走受管校验。测试以合成主体和授权、审计替身隔离现场服务，未配置真实连接。

## L1 已实现与验证范围

- [受管接收入口](../../webui/server/modules/data-modeling/managed-batch-consumption.ts)将身份与受信登记、证明与有效期、来源和实际目标检查、暂存、服务状态、预览与消费投影分开。复用 L0 schema 和预检。暂存锁、写入与审计由现有基座提供。受管入口强制按新提交核验，等待写锁后再读证明。只确认 staged，不能从批准状态推断实际生效。
- [回执读取](../../webui/server/modules/data-modeling/batch-receipt-reader.ts)仅用预登记的 HTTPS 地址和注入的服务传输，按回执访问证明、状态及指定视图的预览。单请求最多 3 秒，每次读取最多一次重试，合计不超过 7 秒。拒绝重定向、重复键与过大响应。受信传输的双向身份由接入端配置。
- [续验](../../webui/server/modules/data-modeling/managed/renewal.ts)为每个保留绑定提供独立监视器，初始关闭，立即核验，随后每 20 秒复核。停收不停止已批准绑定的续验。读取本地有效性不发起远程请求，服务时间与单调时钟取更早截止，收到撤销立即失效。监视器随基座注册与卸载，进程重启须重查。
- 仅服务可用的状态处理器验证原主体、键和回执。预览要求独立复核人与完整视图权限，上限 50 行，出参前重新检查撤销。消费绑定 A、待审预览 B、最近尝试 C 各按自己的证据投影。未新增公开工具、暂存库、业务命令、导航或界面。

## 复跑结果

1. 先跑缺实现对照。额外四个反例在修订前均失败，分别为续验误用作新提交、等待写锁期间撤销、预览在途撤销、缺失单调时钟仍被放行。修订后均通过。
2. 当前工作树运行 `npm --prefix webui run typecheck` 及 `npm --prefix webui test -- server/modules/data-modeling`。类型通过，64 通过，1 条[真实暂存集成测试](../../webui/server/modules/data-modeling/__tests__/managed-staging.integration.test.ts)因主干缺 staging.ts 明确跳过。
3. 在前述集成副本保留原有暂存、预览与缓存，全量叠加本地 L0/L1 模块、测试、schema 与配置增量，移走临时探针。运行 `node_modules/.bin/vitest run --maxWorkers=1 server/modules/data-modeling`，15 个文件 205 项全部通过。上述集成测试使用真实 executeGovStagingSubmit、FileStagingStore 和写锁，将受管验证注入授权检查。第二次检查时撤销证明，批次数为零。合法重投跨存储重开仍为一批、一次审计，改时间拒绝。未使用真实云身份、MySQL、证书或远程 SPI。
4. Moz 与 Lucy 复核 schema、黄金报文与 2925 字节的规范正文一致。没有修改冻结协议。单测与临时副本通过只覆盖此处列出的接口及依赖。

## 本轮正式接线与 L2 前置检查

再次 fetch 后核实 `origin/main@70da7d2c9` 缺少完整暂存、预览及新鲜度实现。主干开发工作树已快进至此。以 `origin/feat/moz-integration-20261228@1c64a121f` 建独立工作树 `.worktrees/req0344-l1-integration-20261228`，分支 `feat/req0344-wire-20261228`，保留未提交增量。通过 ksxc CLI 与 Moz 并行。既有 publish.v1 文件内容相同，未重复写入。下列代码位置均相对集成工作树的 `webui/server`。

| 入口 | 本轮已接入 | 核验范围 |
|---|---|---|
| proxy/mcp-proxy.ts、managed-session.ts、managed-gateway.ts | 身份与会话能力协商，显式服务授权，工具列表过滤，原文与幂等头核对，受管状态查询以及复核人预览 | 普通身份不可见专用状态工具。未提供安装登记时保持原路径。已配置但解析失败时拒绝受管请求。未接远端 MCP |
| modules/data-modeling/staging.ts、managed-batch-wiring.ts | 复用原文件存储、幂等锁与审计意图，提交前重验封存包和回执，按原键回查 | 真实暂存重开及撤销测试不再跳过。未另建存储或并行审批链路 |
| modules/data-modeling/orchestration.ts、freshness-cache.ts、index.ts | 依回执、版本、运行和逻辑视图预览。启动与新暂存后从原记录恢复异步续验。普通新鲜度登记跳过受管候选，关停时释放监视器 | 进程级中断恢复和在途结果拦截待 L2 |
| proxy/managed-host.ts | 通过安装侧 LUCY_MANAGED_BATCH_REGISTRY 读取 intake、registry、reviewers 及可选 aliases。只用服务器已配 SPI 地址及鉴权。复用 readSchemaColumns，核验 MySQL 驱动和原始列型，拒绝缺列、歧义及未完成读取 | 预览 YAML 会把 INT 映射成 number。已改用物理元数据，测试替身覆盖类型、缺失和驱动变化。未直连实际 MySQL |
| proxy/acl.ts、modules/data-modeling/staging-routes.ts | L2 先从磁盘和内存两种来源映射以及普通可展开表集合剔除受管专用连接和别名。普通审批与旧入口不能直接发布受管包 | 停收时保持隔离，普通连接仍可见。专用连接须独立，尚不能据此认定所有查询、缓存、下载与别名入口均已隔离 |

### 验证

先以异步探针复现重开后续验失败，以主连接和别名复现普通来源映射越界，再核对真实列型读取接口。修订后在集成工作树 webui 目录执行下列命令。类型检查通过，26 个文件 332 项通过，含 3 组普通 MCP 回归与 ACL 编译测试。无 WebUI 页面或导航调整。

```sh
node_modules/.bin/tsc --noEmit --incremental false -p tsconfig.json
node_modules/.bin/vitest run --maxWorkers=1 server/modules/data-modeling server/proxy/managed- mcp-proxy-smoke.test.ts mcp-proxy-instructions.test.ts mcp-proxy-acl.test.ts acl-capability.test.ts acl-compile-diagnostic.test.ts acl-req0143-compile.test.ts
```

从独立索引导出包含本需求 L0、L1 与 L2 隔离增量的补丁。在 1c64a121f 上执行 git apply --cached --check 通过。本地 `integration/lucy-moz-sync-20261228@07242dcd9` 带有另一套迁移增量，同样检查在 staging.ts 和 mcp-proxy.ts 冲突。未改写该线。整包适用于上述远端集成基线，不能在已有 L0 的主干开发树直接重复应用。

## 进入联合验收前仍需完成

1. 主干合入 REQ-0249、REQ-0250、REQ-0306 后，按最终发布协议迁移情况移植接线增量，复跑真实入口。Moz D4 提供服务身份、封存样例和 SPI 后再验证端到端超时、撤销、重投、审计和状态回读。
2. 已核实原审批调用 `reloadExecutionRuntime({ projectRoot })`，当前只能整体重载。L2 先补产品级定向重载与双端代次确认、持久化屏障、权限交集和中断恢复，再开放审批切换。不得据普通重载返回值标为 active。
3. 后续按 L3、L4 验证前台和联合 UAT。REQ-0344 维持 S3，测试台 NOT RUN。未访问云端、变更实际授权或发布。
