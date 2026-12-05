# 宽角色行级策略页查看范围 Spec

| 元数据 | 内容 |
|---|---|
| 文档名称 | 宽角色行级策略页查看范围 Spec |
| 文档类型 | Spec |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-04 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | 2026-12-04 客户截图两条（行级策略页 504；书面诊断）；本机 demo 对照（1 张表的预览响应含全部 6 张表）；源码中的预览会话与行级策略面板 |
| 适用范围 | 治理方在角色详情的行级策略页查看、搜索和读取模板；保存与删除确认的覆盖合同 |
| 输出位置 | docs/specs/lucy-20261204-row-policy-display-scope-spec.md |
| 台账号 | 无 |

| 字段 | 内容 |
|---|---|
| 阶段 | S5 |
| 状态 | **S5｜功能合同已收口（2026-12-05）**。UAT：**PASS**（[跑次](../qa/uat/suites/row-policy-display-scope/runs/2026-12-05-cursor-rpds-hive.md)）· [收口](../reviews/2026-12-05-req0189-s5-closure-record.md)。F1（ktx Hive 夹具）外挂。**≠ 可上线** |
| 收口范围 | 功能合同 SC-01–SC-06。不含「仅 hive-connections 挂宽角色」；不含可上线 |
| 关联需求 | [REQ-0189](../backlog/entries/REQ-0189-row-policy-display-scope.md) |
| 关联 Plan | [实施计划](../plans/lucy-20261204-row-policy-display-scope-plan.md) |
| 测试台 | [UAT-SUITE-ROW-POLICY-DISPLAY-SCOPE](../qa/uat/suites/row-policy-display-scope/suite.md) |

## 闭口层级

- 层级：功能合同
- 本条承诺：治理方打开宽角色的行级策略页或搜索一张表时，模板批量与展示预览只覆盖当时屏幕上的表，且在 60 秒内返回 Lucy 的成功响应；展示预览不签发保存确认。保存或删除带行级策略的角色时，确认仍覆盖完整影响面。
- 本条出口：SC-01–SC-06；测试台 `UAT-SUITE-ROW-POLICY-DISPLAY-SCOPE`。
- 不在本条出口：把保存确认的目录成本降到与单表查看相同；2,500–3,000 表的 DOM 与 Long Task 门禁（归 REQ-0131／UAT-PDS-08）；客户现场 504 的复跑；可上线。
- 上线关系：本条收口不表示可上线

## 1. 问题

| 项 | 内容 |
|---|---|
| 客户现象 | 186 张可访问表、0 张限定行表。搜索一张表后，页面停在「读取模板中…」。两条 POST 约 60 秒后为网关 504 |
| 已核实的代码路径 | 打开页时，完整身份的授权表全部进入模板批量。展示预览默认忽略请求里的表清单，对整份影响面读字段目录并遍历。成功后按整份影响面签发确认 |
| 本机已看到的事实 | 只请求 1 张表时，预览响应仍包含该角色全部 6 张表。批量在这 6 张 MySQL 表上 14ms 返回，没有 504 |
| 尚未复现 | 186 张 Hive 表打开或搜索后等到网关 504。本机当时没有接到 Hive 的宽授权角色 |

## 2. 设计决策

| ID | 裁定 |
|---|---|
| D1 | 展示请求显式带 `requestedOnly: true`。服务端只对请求中的表读字段目录并遍历 |
| D2 | `requestedOnly` 成功也不签发确认，也不签发预览证明。确认若签发，其影响表必须是完整影响面 |
| D3 | `confirmationOnly: true` 时忽略 `requestedOnly`，仍走完整影响面。保存与删除使用这条路径 |
| D4 | 行级策略页只为当前可见表拉取模板。超过 50 张表、没有搜索、也没有已配置行策略时，可见集为空，不发批量 |
| D5 | 页级保存确认只在草稿已改、且草稿带行级策略时启动。单纯打开该页不启动完整目录扫描 |
| D6 | 50 张及以下的角色打开页仍可一次拉取当时可见的全部表。本条的「不得全量」只约束超过 50 张且查看范围小于整份授权的情况 |
| D7 | 客户 504 的严格复现臂使用 Hive 上不少于 186 张显式授权表。MySQL 宽角色可以先证明请求范围，不能单独关闭 Hive 臂 |

## 3. 核心流程（伪代码）

```text
on open row-policy section:
  visible = tables on screen
  if visible is empty:
    send no template batch and no display preview
  else:
    POST template batch with visible tables only
    if a table is configured, active, or matches the search:
      POST preview { tables: those, requestedOnly: true }
      render those outcomes
      discard any confirmation on this response

on save or delete when the draft carries row policy:
  POST preview { confirmationOnly: true }   # server walks the complete impact
  refuse the write until confirmation.affectedTables covers that impact

server preview(request):
  if request.confirmationOnly:
    catalog and traverse every impact table
    sign confirmation only when every impact table accepts
  else if request.requestedOnly:
    skip the compile-input catalog sweep
    catalog and traverse only request.tables
    return those outcomes and no confirmation
  else:
    keep the historical complete display walk
```

## 4. 验收

| ID | 可观察结果 |
|---|---|
| SC-01 | 不少于 186 张显式授权、零行级策略的角色：打开行级策略页后，不发送模板批量，也不发送展示预览。页面不停留在「读取模板中…」 |
| SC-02 | 在 SC-01 的角色上搜索唯一表名：模板批量与展示预览各一次，请求体只有这一张表，展示预览带 `requestedOnly: true`。两条都在 60 秒内返回 2xx 的 Lucy JSON。响应表只有这一张，且没有确认 |
| SC-03 | 至少两张表的角色：只看一张表时响应没有确认；保存带行级策略的草稿时，确认里的影响表覆盖保存前的完整授权，而不是只覆盖正在看的那一张。零行级策略的角色保存说明文字不要求这份确认，并且保存成功 |
| SC-04 | SC-01 与 SC-02 在 Lucy 可见的 Hive 连接上再做一遍。连接缺失或表数不足记 BLOCKED，整套不得 PASS |
| SC-05 | 目录绑定的角色打开行级策略页时，模板批量仍为 0，并看到既有的不支持提示 |
| SC-06 | 修复前后各做一次已授权纯 MCP 问数，结果仍成交。本条不主张问数性能 |

单测锁定请求范围与「局部预览不签发确认」。单测不是本条 UAT。

## 5. 受影响画像

> 事实源：[user-personas.md](../governance/user-personas.md)。

| 画像 | 变更前体验 | 变更后体验 | 判定 | 依据（验收编号／证据） | 负向时的补偿路径 |
|---|---|---|---|---|---|
| P1 问数方 | 问数不经过这条管理页。客户故障的两条 504 是管理接口 | 问数工具与授权语义不改。SC-06 要求一次已授权问数仍成交 | ＝ | SC-06 | — |
| P2 治理方 | 186 张表、零行策略时，搜索一张表会停在「读取模板中…」，两条管理 POST 约 60 秒后 504 | 打开页与搜索只请求屏幕上的表，并在 60 秒内得到 Lucy JSON。保存带行策略的角色仍等待完整确认 | 查看面 ↑／保存面 ＝ | SC-01、SC-02、SC-03 | — |
| P3 运维方 | 部署、健康检查与升级入口不变 | 不改部署制品或健康合同 | ＝ | 本条不改部署与健康入口 | — |
| P4 管理层 | 概览与审计摘要不变 | 不改概览指标或审计口径 | ＝ | 本条不改概览与审计页面 | — |

未触发最差口径：没有画像被判为下降。问数主路径不增加新的拒绝。

## 6. 导航

不增删一级分组、二级菜单或页内分页。不需要导航信息架构的另一次确认。

## 7. Terminology Compliance

This feature follows `webui/docs/00-product-terminology-standard.md`.

New terms:

- None

## 8. Design System Compliance

### Referenced Specs

- `webui/docs/design-system/00-principles.md`
- `webui/docs/design-system/25-new-page-blueprint.md`

### What This Change Follows

- 不新增页面，沿用角色详情里既有的行级策略区域、搜索框和模板选择器。
- 不新增颜色、间距或按钮层级。
- 加载文案仍使用既有「读取模板中…」「正在加载行策略模板…」。

### Exceptions (If Any)

- None

### Follow-up Needed

- None

## Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v1.0 | 2026-12-04 | 按已授权的运行修复补合同。UAT 登记为 strict，结果 NOT RUN |
