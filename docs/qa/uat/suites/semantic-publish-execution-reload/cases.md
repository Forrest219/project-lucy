# 用例：语义正式发布后问数面装载

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-SEMANTIC-PUBLISH-EXECUTION 用例 |
| 文档类型 | Test Report |
| 版本 | v0.4 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Grok 4.7 |

环境与身份见 [fixtures.md](fixtures.md)。步骤在开发授权并实现之后才能执行。本文件不记录结果。

## SPX-R0 开跑门禁

1. 在隔离栈执行 `npm run uat:scale-baseline:check:target-3m`。
2. 核对容器 CPU ≤ 2 核、内存 ≤ 2Gi。
3. 核对宽、窄、对照三个角色来自该池已有正式角色，三枚 Token 的 Agent ID 互不相同。
4. 任一步不满足：整套 `BLOCKED`。不得改到 lean 再主张通过。

## SPX-01 三角色读回

1. 记录被改源发布前的度量名，以及执行层进程的启动时间。
2. 用发布管理员把新度量只写入该源的独立源文件并正式发布，不把该度量只写进 Schema Manifest。轮询到 `activationStatus=confirmed`。
3. 确认态之前，内部读回的度量定义与独立源文件一致，含名字、表达式、过滤和聚合。只对上名字不算确认。
4. 宽角色用新度量调用 `lucy_query`，响应不得包含 “not a pre-defined measure”。
5. 只改这个度量的过滤条件，再正式发布一次。过滤未进入内部读回之前，不得是 `confirmed`。确认后的 SQL 带上新过滤。
6. 窄角色对这个源调用 `lucy_query`，结果仍是拒绝。不改它的工具清单。这一步只证明授权没有被放大。
7. 对照角色对未改源调用 `lucy_query`，得到事实行。
8. 同时保留治理面 GET 的响应，用来证明它不能代替第 3 步。

## SPX-02 重载窗与哨兵

1. 发布开始前启动 `stability-sentinel.mjs --mode=gate`。
2. 读这条 release 的 `reloadRequestId`、`windowStartedAt`、`windowFinishedAt`。
3. 窗内用对照角色发起一次新的问数，必须得到 `EXECUTION_RUNTIME_RELOADING`，且响应 `requestId` 对上这次记录。停止前已经返回事实行不能代替这一步。
4. 另发一路在窗口开始前已经受理的问数。它可以按旧代次完整返回，不得混用新旧编译。
5. 窗口结束后再问一次未改源，得到事实行。记下窗长和这一次成功的耗时。不因耗时本身判失败，60 秒预算用尽除外。
6. 记录之外的 503 不得被划进这次窗口。窗内 `/api/health` 成功不得写成问数面已装载。

## SPX-03 非发布路径不重启

1. 记录容器内 `.ktx-ui/ktx.pid`、该 PID 在 `/proc/<pid>/stat` 第 22 字段的启动时间、`.ktx-ui/ktx-reload.result` 的 `requestId`。冷启动后这个文件不存在就记为 `absent`。同时记录重载审计行数。
2. 依次做草稿校验、候选上传、只刷新目录，以及一次没有度量定义变化、也没有描述变化的 `reindex`。PID、启动时间、审计行数都不变。结果文件原来是 `absent` 的，操作后仍是 `absent`；原来有 `requestId` 的，`requestId` 不变。
3. 不得用 `capability.startedAt`。
4. 这几步的问数面状态不得变成 `confirmed`。
5. 待发布内容里放进独立源文件的新度量，用工作台「同步索引并生效」提交。必须进入与正式发布相同的装载，不得停在只重建索引。
6. 对一条已发布 release 做恢复，直到索引确认。必须进入同一套装载。跑完把恢复掉的内容收回。收不回则记失败。

## SPX-04 两个页面

1. 前台浏览器打开 `/publish/workbench` 与 `/publish/history`，视口 1920×1080。
2. 在问数面仍是待确认时截到两枚状态：索引已生效、问数面待确认。两枚都是与 `/admin/agents` 相同的 `StatusPill`。最近发布、中栏索引步骤和收尾句都没有单独的「已生效」，也没有「KTX 索引已生效」。这一步通过之后，交互评审 Q5 才改为通过。
3. 装载完成后看到问数面已装载。若这次有纯描述截断，同一页看见截断句。
4. 找一条没有该字段的旧发布，显示索引已生效和问数面未核验，不出现单独的「已生效」。
5. 记录浏览器可见耗时和同窗口状态接口耗时，分列。

## SPX-05 失败与有界重试

1. 度量已经写在独立源文件里。按 [fixtures.md「SPX-05 独立源失败缝」](fixtures.md) 写入 `/data/lucy/.ktx-ui/semantic-settle-fault.json`（`readback_mismatch`＋`consume:true`），再正式发布。**禁止**以 `kill -9` ktx 或 yank overlay 代替。
2. 期望 `activationStatus` 仍可为 `confirmed`，`semanticExecutionStatus=failed`，磁盘上的新 YAML 仍在；故障文件已被 consume 删除。
3. 宽角色问这个改过的源，得到 `SEMANTIC_EXECUTION_STALE`，响应里没有旧口径的成功结果。对照角色问未改源，得到事实行。
4. 问数面已经是 `confirmed` 的另一条 release 上调用重试，返回 `409`。
5. 对这条 `failed` release 连续两次重试，第二次在 60 秒内返回 `429`，且没有第二次停止进程。
6. 冷却结束后重试（故障缝已消耗，不得再武装）。若当时已有重载在途，返回 `already_running`。否则直到 `confirmed`。
7. 同一账号调用 `POST /api/admin/mcp-runtime/reload`，响应为 `403 OWNER_REQUIRED`。只改 Schema Manifest 的失败不在这一步，见 SPX-07。

## SPX-06 作废规则

跑次首页写明 `target-3m`、资源上限、三枚 Agent ID。出现下列任一项，整次失败，不另开 lean 补记通过：

- 检查未达 `target-3m`
- 三枚 Token 不是三个 Agent
- release 记录的重载窗之外的 503 后来重试成功

## SPX-07 只改 Schema Manifest 不得已装载

1. 对 `t_00022` 只在 `semantic-layer/<connection>/_schema/<schema>.yaml` 的该表条目增加度量名 `uat_spx_manifest_only`，并改该条目的描述。不创建、不修改独立源文件里的 `measures`。
2. 正式发布，等到索引可为 `confirmed`，且问数面不再停在 `unconfirmed`。
3. 留存这次内部读回：描述是新文本，度量名不含 `uat_spx_manifest_only`。`semanticExecutionStatus` 为 `failed`，不是 `confirmed`。
4. 宽角色调 `lucy_read_source` 与 `lucy_query`，都得到 `SEMANTIC_EXECUTION_STALE`，不得返回新描述或旧编译。对照角色问 `t_00001` 仍得到事实行。
5. 前台打开 `/publish/workbench` 与 `/publish/history`，这条发布显示问数面未装载，不显示问数面已装载。
6. 发布管理员重试这一条 release。问数面仍是 `failed`。
7. 把该度量写入 `t_00022` 的独立源文件并再次正式发布，直到问数面已装载。宽角色再问这个源，不再得到 `SEMANTIC_EXECUTION_STALE`。上一条失败记录可以仍是 `failed`。
8. 把 Schema Manifest 和独立源文件收回发布前内容。收不回则记失败。
