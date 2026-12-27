# REQ-0330 B 线 · 页面和 API 同步阻塞审计

2026-12-27 · [需求](../backlog/entries/REQ-0330-workbench-stall.md) · [Spec](../specs/lucy-20261227-req0330-workbench-stall-spec.md) · [WB-06](../qa/uat/suites/req0330-workbench-stall/cases.md)

## 结论

优先复测工作台校验、目录批量检查和旧版观测接口。前两者在请求线程上构建全项目语义索引，第三者在请求线程取出整个时间窗的日志明细。它们与已知卡顿机制相似，尚无各入口的现场 CPU 栈或延迟实测。B 线只交付静态审计，不改变业务行为，不代替 A 的代码复核、C 的回归或生产事故归因。

## 审阅基线与限制

应用源码为 `7dcf0af45`，合同提交 `3e16bdedc`。下文行号均按此基线，A 合入前冻结。合入后请用同一脚本重扫，尤其核对 `/api/diff` 的进程边界。仅因静态直调链消失不能认定负载下已恢复。

从仓库根目录运行。依赖 webui 锁定的 TypeScript，本次使用 Node 22.20.0 和 TypeScript 6.0.3。

```sh
node --test scripts/audit/req0330-blocking.test.mjs
node scripts/audit/req0330-blocking.mjs
mkdir -p inbox
node scripts/audit/req0330-blocking.mjs --json > inbox/req0330-inventory.json
node -e 'for (const r of require("./inbox/req0330-inventory.json").entries) if (r.shared.buildSemanticModelIndex) console.log(r.at, r.method, r.path, r.shared.buildSemanticModelIndex)'
```

[扫描器](../../scripts/audit/req0330-blocking.mjs) 读取 git 跟踪的工作区文件，排除测试目录、测试文件、夹具目录和声明文件。仅解析 AST，不加载服务模块，不读取客户配置或数据库。详细输出包含文件、页面和直接 API 字面量行号、注册点、具名函数调用链、各类操作的一条最短路径及全部命中位置。

| 审计面 | 覆盖分母及分类 |
|---|---|
| 源文件 | 916 个。webui/server 629、src 283、shared 4，均解析成功 |
| 前台 | src/app/App.tsx:567–622、723–731 共 56 个 Route。47 个页面入口指向 42 个不同页面模块，8 个重定向、1 个认证外壳。src/pages 的其余 4 个文件是组件、常量和工具。扫描到 312 处 API 字面量或模板，包含组件、共享函数和动作，不能当作首屏请求数 |
| Fastify | 47 个文件，311 处注册，路径均可解析，共 267 个不同路径。GET 157、POST 116、PUT 16、DELETE 18、PATCH 4。含受开关控制的 6 条审计测试和 13 条操作步骤 UAT 路由（server/index.ts:4867–4873、admin/ops-step-uat.ts:81），并非全都对普通环境开放 |
| 其他入口 | 31 处 app.addHook 声明，另有 MCP 和 UDS 两个 createServer。按监听器单列，未将内部每个工具或 RPC 动作计入 HTTP 分母 |
| 操作位置 | YAML 154、JSON 1001、排序 599、同步系统调用候选 76、prepare 876、非 Promise 的 all 候选 308、Worker 或 fork 启动点 16。位置总数含浏览器、后台、测试开关及隔离单元，类别可能重叠 |

限制：语法扫描匹配 `app.<method>`、JSX Route、命名导入与模块顶层直接调用，按分支并集展开。不能自动还原动态注册、依赖注入、对象方法、运行时回调时序、跨进程调用及所有间接页面请求。嵌套回调可能高估可达性；别名重导出和动态分派可能漏计。289 条路由找到至少一类信号，22 条未命中也不能作安全背书。调用图遇到 Worker 只记录启动点，不能推断整条链均隔离。排除独立部署脚本、外部 KTX、第三方库内部、反代和未跟踪文件。未启动服务或访问云端。

若合入其他改动后需复核原分母，可在有基线提交的检出树读取历史 blob，避免切换当前工作区。

```sh
node --input-type=module <<'NODE'
import { execFileSync } from "node:child_process";
import { inventory } from "./scripts/audit/req0330-blocking.mjs";
const ref = "7dcf0af45";
const git = (...argv) => execFileSync("git", argv, { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
const files = git("ls-tree", "-rz", "--name-only", ref, "webui/server", "webui/src", "webui/shared").split("\0");
console.log(inventory(files, f => git("show", ref + ":" + f)).summary);
NODE
```

## 发现列表

以下路径相对 webui，优先级为验证顺序。先在隔离环境验证，禁止向唯一在服实例回放危险负载。

### 1. 优先复测语义索引的复用入口

`server/semantic-identity.ts:217–229,268–284,293–336` 在每阶段复用相同路径的读取，但仍遍历全部连接的清单。异步 readFile 后的 parseDocument 和 toJSON 同步执行。下列 **13 条**入口在基线的具名调用图可达 buildSemanticModelIndex，含条件分支。是否触发取决于实际输入和授权。

| 场景 | 条数 | 请求链与风险 |
|---|---:|---|
| 工作台加载 | 1 | src/pages/publish/PublishWorkbench.tsx:311 → GET /api/diff → server/index.ts:2175 → publish-impact.ts:511–517。空变更也建索引，列入 A/C |
| 工作台动作 | 2 | 同页 334、363 → POST /api/validate-changed 和 /api/semantic-assets/reindex。server/index.ts:928–943,2225–2231,4347 在筛选具体变更前建索引或重新算影响。校验返回空目标时还要核对模型不可读与真正无目标的区分 |
| 目录批量操作及计划 | 3 | src/components/semantic-assets/CatalogBatchPanel.tsx:89–106、src/lib/semantic-assets.ts:63–70 → POST /api/semantic-assets/scopes 和 /check。server/semantic-batch-routes.ts:235–241,278–290 与 semantic-scopes.ts:552–561 显示创建范围与检查分开建索引，后台任务受理前已开始解析。GET /api/semantic-assets/plans/:validationId 另在 semantic-batch-routes.ts:358–377 调用 buildPublishImpact |
| 表编辑与追加 | 4 | server/index.ts:1651,1762,1936,1951 的 PUT /api/sources/:conn/:schema/:table、该表的 POST import 和 validate、POST /api/schema-manifests/:conn/:schema/tables 进入 semantic-checks.ts:495–505。单表动作仍可能付出全项目解析成本 |
| 语义资产批量验证、发布与导出 | 3 | POST /api/semantic-assets/validate、publish、export 位于 server/index.ts:3802,3967,4673。semantic-batch-service.ts:344,584 和 semantic-assets.ts:3141–3178,3235 存在整索引及候选清单再次同步解析。semantic-assets.ts:1085,1114 的同步解压受 semantic-limits.ts:27–31 文件与总量上限约束，字节上限不约束 CPU 时间 |

先对前两类动作和目录批量读做小清单与两份大型清单对照，记录扫描、解析、依赖、证据、序列化各阶段和事件循环。校验表身份、基线及阻断语义。写路径仅在可重置夹具内复验，须同时验证审计、取消和恢复，不以跨请求复用旧索引规避开销。

### 2. 优先复测独立的审计读取

- GET /api/observability 和 /api/r1/observability 经 server/observability.ts:416–430,558–567,599–607 进入 proxy/audit.ts:2485–2499,2650–2656。最多 90 天，包含参数摘要、错误详情等的明细由同步 all 物化，再聚合并读取来源。Promise.all 和异常降级无法让这段同步操作让出线程。前端未找到对应的直接页面调用，需按独立 API 测试。优先对 24 小时、7 天和 90 天分别量取行数、字节量、冷暖耗时及主线程延迟，核对业务过滤与统计真值。
- GET /api/admin/ui-usage/catalog-navigation 在 server/admin/ui-usage.ts:391–431,741–744 按 24 或 168 小时取出导航事件，再按访问分组及排序。src/pages/admin/GovernanceOverview.tsx:267–270 使用的是另外的 overview 接口，后者在 ui-usage.ts:616–690 用 SQL 聚合，仍需观察同步扫描成本。不能把两条路径当成同一首屏请求。
- GET /api/admin/notifications/status 和 POST /api/admin/notifications/test 受 owner 校验，见 server/admin/notifications.ts:33–37,49–64。notifications/outbox.ts:191,235–252 读取全部状态后遍历，优先用合成积压队列验证计数读，禁止发送真实邮件。

### 3. 需要单独度量的共享工作和浏览器成本

- 大文件发生实际变化时，server/publish-impact.ts:258–275 逐行拼接整份差异，server/response-compression.ts:8–23,47–86 在 onSend 同步 gzip 或 Brotli。即使影响分析已移出线程，响应序列化与压缩仍需实测。补充大型清单单行修改、全文件改动，分别比较 identity、gzip、br 的耗时、峰值内存与解压后内容。
- server/runtime/ops-step-journal.ts:286–294,734–751,918 初建单例时可能同步读取当前及轮转文件后逐行解析，默认轮转目标为每文件 8 MiB。历史条数限制在读取后生效。将首次访问与热读分开。另有 ops/concepts-adapter.ts:342–365 在回滚时同步写入并 fsync，必须保留持久性，单独验证恢复路径。
- 目录 src/pages/Catalog.tsx:308–310,439–475,732–741 使用 src/lib/displayQueryOptions.ts:163 的 sources 数据，按连接与库分组并遍历渲染。取消全选中 filter 内的 includes 随所选与过滤条数乘积增长。只会直接影响浏览器交互，不能据此归因服务器 503。用大列表记录主线程长任务、首屏就绪和全选清除耗时，分列 API 时延。

## 已有保护与补充验证

- 本次另跑 `npm run lint:server-sync-io` 通过，615 个服务端文件中 61 处同步 I/O 均在既有基线。scripts/lint/server-sync-io-gate.mjs:3–9 校验 Node 同步文件和子进程调用的增量，不约束 YAML 解析、压缩和 SQL。它与上方 AST 的文件集合、操作种类不同。
- 基线 webui/scripts/event-loop-relief-perf.mts:51–68,91–121 建审计夹具并并发访问 /api/diff，但没有生成大清单，且第 106 行没有检查该请求的 HTTP 状态或业务结果。SC-14 检查 livez 延迟及概览忙碌计数，仍需 C 线验证工作台结果和进程连续性。

- 调用监控 src/pages/ops/CallMonitor.tsx:181–184 → server/proxy/audit.ts:2794 → ops/call-monitor-client.ts:28–51,85–104 使用独立子进程，最多两槽、15 秒截止。该保护不外溢到旧观测接口。管理用量页访问概览在 server/admin/governance-observability.ts:278–307 对磁盘库使用 worker 和 5 秒许可，内存库另有直调分支。
- 指标页 src/pages/Metrics.tsx:82–110 并发加载列表、绑定和健康。健康读取经 server/metrics.ts:397–401、metric-checks.ts:261–321、catalog-yaml-cache.ts:80–85 复用 YAML 缓存及按阈值卸载。yaml-parse-async.ts:133–134 比较文本长度，VITEST 下行为不同。并发小文件、结果遍历、冷缓存仍待实栈验证。
- MCP 监听器 server/proxy/mcp-proxy.ts:15643，readBody 在 445,500–509 默认限制 1 MiB。UDS server/ipc/uds-provider.ts:39–45,320–357,401 默认请求 128 KiB、响应 1 MiB。边界处的同步 JSON 处理有大小约束，不能由此推断工具内部时延。纯 MCP 与工作台同窗的真值和代次以 WB-04 为准。
- 脚本单测 4/4，覆盖跨文件别名与循环、注释及测试排除、动态缺口、隔离边界、路由与模板、解析失败。以上仅为 WB-06 静态产物，WB-01–05 由主审独立验收。
