# REQ-0282：`lucy_read_source` 对已授权物理表名（库名.表名）跳过别名转换导致读表结构失败

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0282` |
| 类型 | `事故修复` |
| 优先级 | `P0`（第一性原理：主路径可用性优先；2026-12-17 委托人指定立刻纳入 `v0.43.0` 发版范围并起草 Spec 套件） |
| 阶段 | `S5`（Spec v1.2 与配对 Plan v1.2 功能合同已收口，2026-12-18：SC-01–SC-08 定向单测 17/17＋全量回归绿＋隔离 Docker lean 纯 MCP 16/16 PASS；SC-09 与 `REQ-0278` 联合安全回归 PASS（[联合跑次](../../qa/uat/suites/req0282-read-source-alias-resolution/runs/2026-12-18-req0282-sc09-joint/report.md)）；阶段以 Spec 头部为唯一事实源） |
| 目标版本 | `v0.43.0`（发版阻断项） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。委托人对 Spec / Plan 套件的终稿确权（`S2`）与运行代码开发授权（`S3`）均已获得，实现已合入 `v0.43.0`（PR #131／#132），2026-12-18 完成 `S5` 功能合同收口 |

## 来源与背景

- 提出日期 / 来源：2026-12-17，源自客户线上 `v0.42.0`（提交 `516be9f889ce30037a01b4900d47515c6228abe1`，KTX `0.16.0`）真实 MCP 事故报告，并在本地 `v0.43.0` 与当前 `main`（`751884c5`）确认同一代码分支。
- 现象与一手实证：
  1. **同一账号、同一表，传物理表名读结构失败、传语义名成功**：用户账号同时拥有该表的语义名（`idm_mk_channel_new_user_consumption_i_d`）与物理表名（`idm.idm_mk_channel_new_user_consumption_i_d`）授权，且语义目录 `semantic-layer/hive-jd/_schema/idm.yaml` 已发布映射。`lucy_query` 正常可查，但调用 `lucy_read_source` 传 `sourceName: "idm.idm_mk_channel_new_user_consumption_i_d"` 时，ACL 鉴权通过，上游 KTX `sl_read_source` 返回 `Semantic-layer source "idm.idm_mk_channel_new_user_consumption_i_d" was not found.`（线上审计 ID `330366`、`332021`）；仅改传语义名时立即成功（审计 ID `332020`、`332333`、`332344`）。
  2. **根因确认**：
     - `webui/server/proxy/source-ambiguity.ts:213-231` 的 `buildVisibleSourceGrant` 将 `source.sourceName`、`source.table`（物理表名）、`${source.connectionId}.${source.sourceName}` 及 `*` 一并放入 `grant.names`；
     - `webui/server/proxy/query-guardrails.ts:368-371, 415-433` 的 `applyLucyCallGuard` 在 `lucy_read_source` 分支中用 `isReadableName(requested, grant.names)` 提前放行原参数，**把「允许读取」当成「已是标准语义名」**，直接跳过 `resolveIndexedSourceAlias`；
     - `webui/server/proxy/mcp-proxy.ts` 两处调用点（普通入口 `11466` 与语义恢复重验 `7675`）采用 `guard.args`，原样转发给 `sl_read_source` 导致找不到语义源。
  3. **同源与二层隐患**：
     - 通配授权（`tables: ["*"]`）与 `connectionId.sourceName` 写法会命中同一 `isReadableName` 短路；
     - `CatalogFactIndex.aliasByPhysical`（`source-ambiguity.ts:296, 322-325`）仅按 `physicalTable` 存单条 `SourceAlias` 且 `resolveIndexedSourceAlias` 不接收 `connectionId` / `schema`，去掉短路后在跨连接同名物理表或同连接多语义源指向同物理表场景下存在误拒或静默选错表风险。

### 2026-12-29 · Comate 问询 20525 补证

- 任务：用户从可见来源短名读取定义（LUCY-054）。
- 证据：事件 188915、188917 将语义短名指定为 table 均未命中。相同连接和来源改用 source 成功（188926、188940）。另一连接 188928 仍用 table，不能据此断定来源不存在。未试过完整物理名。
- 决定：停止按旧物理别名解析缺陷归因。短语义名与完整物理名的用法提示随 [REQ-0338](REQ-0338-read-source-fastfail.md) 核对。若同权限下完整物理名失败、语义名成功，再复核本条。

## 期望方向（非实现承诺）

- 将 `lucy_read_source` 的「读取权限判定」与「标准语义名解析」解耦：已发布的物理表名（含 `schema.table`）、`connectionId.sourceName` 及通配授权下的物理表名，在结合 `connectionId` / `schema`、已发布目录和当前授权能唯一映射到标准语义源时，均应规范化为标准语义名再转发给 `sl_read_source`。
- 升级别名索引为多候选结构并接入请求上下文（`connectionId` / `schema`）与授权过滤：唯一命中才改写，多候选明确报歧义（不得静默选错表），无权限或不存在时拒绝且不泄露未授权来源。
- 补齐基于真实 `buildVisibleSourceGrant` 的回归测试（覆盖离线复现场景、通配授权、`connectionId.sourceName`、跨连接同名、同连接多源歧义、无权防泄露及普通入口/恢复重验双路径）。

## 非目标与边界

- 不放宽既有 ACL / 行权限 / 列级可见性裁剪约束，不通过简单字符串截断前缀（如盲删 `schema.`）猜测语义名。
- 不修改 KTX 上游源码，不改 WebUI 导航 IA，不借本条混入 `lucy_query` 字段消歧规则改动或客户现场交付出包。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 目标版本范围单：[v0.43.0 发版范围单](../../releases/v0.43.0-scope.md)
- 配对 Spec：[Spec](../../specs/lucy-20261217-lucy-read-source-qualified-name-alias-resolution-spec.md)（v1.2，S5 功能合同已收口）
- 配对 Plan：[Plan](../../plans/lucy-20261217-lucy-read-source-qualified-name-alias-resolution-plan.md)（v1.2，S5 已同步）
- S5 收口记录：[2026-12-18 REQ-0282 S5 功能合同收口记录](../../reviews/2026-12-18-req0282-s5-closure-record.md)

## 2026-12-29 · LUCY-044 单源字段读取回归

- 任务：外部 Agent 按已授权工具清单读取单源字段。现场 21e5b9b0 两种 entities[].table 均失败。同构参数在交付代码的注册表分派与单源校验返回 source_required，改为顶层 sourceName 可过校验。
- 对照：上游 entity_details 与本地 lucy_read_source 同时可见时，规范工具声明可能错误取前者的输入形状。仅后者时正常。需按顺序和授权组合验证，不推定现场角色或工具清单。
- 决定：委托人授权修复和测试该回归，沿用原单源合同和 REQ-0252 原版 SC-02 的权限边界。仅修复声明与单源执行一致性，旧协议不变，不增加新权限，不动目录分页、批量读和版本计划。历史验收保留，本次另记。

[2026-12-29 专项复核](../../qa/uat/suites/req0310-runtime-stability/runs/2026-12-29-field-043-044/report.md)。保留既有验收状态，本次不作整套验收或发版结论。
