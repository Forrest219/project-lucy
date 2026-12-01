# 配置写入在途限额

| 元数据 | 内容 |
|---|---|
| 文档名称 | 配置写入在途限额 |
| 文档类型 | Spec |
| 版本 | v0.1 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Cursor Grok 4.7 |
| 委托人 | xingchen |
| 基于材料 | 2026-12-01 关于 Claude Code 调用管理 API 导致 WebUI 503 与 MCP 阻塞的讨论；委托人选定只限制配置写入，并同意按会话与全局分离、账户上限本版不启用 |
| 适用范围 | 草案评审。功能合同。不授权改运行代码，不代表可上线 |
| 输出位置 | docs/specs/lucy-20261201-config-write-admission-spec.md |
| 稳定 ID | REQ-0144 |
| 台账号 | 无 |
| 阶段 | S1 |
| 状态 | S1｜草案。终稿未确权。未获开发授权。≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |
| 授权边界 | 本草案只落盘接受评审。终稿确权与开发授权都未发生。未授权前禁止改运行代码 |

## 背景

配置写入和页面读取、MCP 问数跑在同一个进程里。Claude Code 用管理员 Cookie 并行提交多笔保存时，落盘和编译会把事件循环占住。登录限流只覆盖登录。重任务容量只覆盖审计重建、审计导出和 schema 发现。问数并发只覆盖查数。

多人目前共用一个管理员账户。每次登录签发独立会话。若按账户只给 2 个名额，所有人和所有 Claude Code 会互相挡住，全局名额也不会生效。

## 闭口层级

- 层级：功能合同
- 本条承诺：列入清单的配置写入在开始前受到会话与全局在途上限约束；超限请求不产生写入副作用，读接口与 MCP 问数仍可进行。
- 本条出口：SC-01 至 SC-06 在测试台有跑次。
- 不在本条出口：账户级上限、按客户端种类分离、单笔超大保存的让出与自愈、读接口频率、MCP 工具调用速率、新建登录账户。
- 上线关系：本条收口不表示可上线

## 受影响画像

> 事实源：[docs/governance/user-personas.md](../governance/user-personas.md)。4 画像逐行判定。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 配置写入涌入时，已授权问数随进程一起卡住 | 写入名额耗尽时问数仍可成交 | ↑ | SC-04 | — |
| P2 治理方 | 并行保存把实例打成 503，页面保存没有可重试的明确结果 | 单笔保存仍可完成。同一会话第 3 笔并行保存收到 429，稍后再交同一份输入可以成功 | ↓ | SC-01、SC-02、SC-05 | 429 无副作用，`Retry-After` 为 1 秒。现有错误提示说明稍后重试，草稿按现有失败路径保留。另一会话在全局未满时仍可保存，SC-02、SC-05 |
| P3 运维方 | 过载后需要把 WebUI 或 MCP 从卡住里恢复 | 超额写入停在门口。健康检查不占写入名额 | ↑ | SC-04、SC-06 | — |
| P4 管理层 | 配置拥塞被看成整站不可用 | 问数与读取仍可用，被拒绝的是超额写入 | ＝ | SC-04 | — |

P2 的 `↓` 是限制单个会话并行保存所需的代价。补偿是同一入口的显式重试，以及别的会话不被这一会话占满全局名额。

## 第一性原理

| 新约束 | 合法用户的逃生 |
|---|---|
| 同一会话同时最多 2 笔配置写入 | 前两笔照常执行。第 3 笔不落盘，1 秒后用同一份输入再提交 |
| 全实例同时最多 4 笔配置写入 | 未占满的会话仍可保存。读接口、健康检查和 MCP 问数不进入这个名额 |

## 范围与非目标

本条只给配置写入加在途准入。名额在认证之后、处理函数之前取得。取得失败则处理函数不运行。

计数钥匙：

- 会话：当前登录会话。同一账户再次登录得到的是另一把钥匙，不与前一次登录共用 2 笔。
- 全局：本进程内全部已准入、尚未结束的配置写入。
- 账户钥匙不计数。同一账户开很多会话时，挡住它们的是全局 4 笔。

复制同一份 Cookie 等于同一个会话，共用 2 笔。本条不识别浏览器或 Claude Code。

不在本条：

- 账户上限。约定的下一档是同一登录账户同时 2 笔，且只在配置自动化已经使用独立运维账户、委托人明示打开之后才实施。本条不建账户，也不留运行时开关。
- 单笔超大保存占住进程的时间。那一部分仍由 [REQ-0143](../backlog/entries/REQ-0143-authorization-write-liveness.md) 负责。
- 审计重建、审计导出、schema 发现。它们继续走现有重任务容量。
- 评测用例写入、登录限流、问数速率。

## 准入规则

同时满足会话未满 2 笔、全局未满 4 笔，才准入并同时加上两处计数。任一不满足则两处都不加，返回：

- HTTP 429
- 响应头 `Retry-After: 1`
- 错误码 `CONFIG_WRITE_BUSY`
- 文案：配置写入较多，请稍后重试。

该响应不落盘、不编译。不进入等待队列。名额保持到服务端这次处理结束，成功、失败或抛错都释放恰好一次。客户端先断开不提前释放。

不读取请求体。因此角色和 Agent 写接口上省略 `dryRun` 的预览也占名额。路径本身是预览或校验的请求不占名额。

页面不新增控件。429 沿用现有保存失败提示；草稿沿用现有失败保留。

## 核心流程（伪代码）

```text
SESSION_LIMIT = 2
GLOBAL_LIMIT = 4

onRequest(request):
  if method is GET, HEAD, or OPTIONS:
    return continue
  if path is not a config write:
    return continue
  session = authenticated session jti
  if session is missing:
    return existing unauthenticated rejection
  if sessionInFlight(session) >= SESSION_LIMIT or globalInFlight >= GLOBAL_LIMIT:
    return 429 CONFIG_WRITE_BUSY
    header Retry-After: 1
    body message = 配置写入较多，请稍后重试。
    do not increment counters
    do not run the handler
  increment sessionInFlight(session) and globalInFlight together
  try:
    run the existing handler
  finally:
    decrement both counters exactly once

config write:
  method is POST, PUT, PATCH, or DELETE
  and path is under one of:
    /api/admin/roles
    /api/admin/agents
    /api/sources
    /api/connections
    /api/wiki
    /api/skills
    /api/semantic-assets
    /api/catalog
    /api/joins
  and path does not contain /_preview
  and path does not end with /preview, /validate, or /validate-changed

not a config write:
  /api/auth
  /api/livez, /api/readyz, /api/health
  /api/admin/audit
  MCP data-plane tools
```

新增配置写入路径时必须先补进上面的清单。未列入的 POST 不自动受本条约束。

## 验收标准

环境是本机 Docker lean。并发由测试把写入挂起制造，不依赖规模档。限额内的一次页面保存须真实前台浏览器，浏览器耗时与接口耗时分列。

| 编号 | 标准 | 测试台 |
|---|---|---|
| SC-01 | 同一会话已有 2 笔未结束的配置写入时，第 3 笔返回 429、`CONFIG_WRITE_BUSY`、`Retry-After: 1` 和指定文案。目标对象没有被这第 3 笔改动。其中一笔结束后，同一份输入再提交得到该接口的原有成功结果 | CWA-01 |
| SC-02 | 同一账户的两个会话可以各自持有 2 笔未结束写入，直到全局达到 4 笔。第二会话不因第一会话已有 2 笔而被拒绝 | CWA-02 |
| SC-03 | 已有 4 笔未结束写入时，任一会话的下一笔配置写入返回与 SC-01 相同的 429，且无写入副作用 | CWA-03 |
| SC-04 | 4 笔写入仍未结束时，配置读取、健康检查和一次已授权 MCP 问数成功。它们不占用写入名额 | CWA-04 |
| SC-05 | 限额内的一笔页面保存成功，草稿按保存成功路径更新。接口返回本条 429 时，页面使用现有错误提示，草稿仍在 | CWA-05 |
| SC-06 | 角色预览路径和语义校验路径在 4 笔写入未结束时仍可调用。角色写接口上省略 `dryRun` 的请求计入名额 | CWA-06 |

## 交互合同豁免

- 原因：准入发生在接口层，不改变用户可见 WebUI 表面。
- 不改变：保存失败仍用现有错误提示，草稿仍按现有失败路径保留。不新增页面、菜单或控件。
