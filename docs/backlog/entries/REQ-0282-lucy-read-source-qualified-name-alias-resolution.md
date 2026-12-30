# REQ-0282：`lucy_read_source` 对已授权物理表名（库名.表名）跳过别名转换导致读表结构失败

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0282` |
| 类型 | 事故修复 |
| 优先级 | P0 · 升级阻断 |
| 阶段 | S5｜v1.3 功能合同已收口（SC-01～09 + SRC-10～12 全真 UAT PASS） |
| 目标版本 | [v0.45.1 增补](../README.md#p0-0451) |
| 授权边界 | 2026-12-30 委托人批准纳入 v0.45.1 并定稿。本轮开发授权已获得，含代码修复、验证与 CI，按实测逐项推进至 S5。未授权出包或生产部署。 |
| 本次合同 | LUCY-044 · [Spec](../../specs/lucy-20261217-lucy-read-source-qualified-name-alias-resolution-spec.md) · [Plan](../../plans/lucy-20261217-lucy-read-source-qualified-name-alias-resolution-plan.md) · [UAT](../../qa/uat/suites/req0282-read-source-alias-resolution/suite.md) · [S5 收口](../../reviews/2026-12-30-req0282-v0451-s5-closure.md) · [终审](../../reviews/2026-12-30-v0451-contract-review.md) |
| 历史判定 | v1.2 · v0.43.0 · S5，SC-01～09 原跑次 PASS，仅限历史候选 |

## 来源与背景

### 2026-12-30 · 字段读取声明、授权分派与单源结果一致性

- 任务：严格客户端只依据当前 tools/list 即可读到被授权的单个来源定义，无需猜测参数或额外申请权限。
- 依据：单源工具与实体工具共用规范名，必须让授权后的声明、实际分派和参数校验一致。
- 决定：沿用 0252 单一注册表和 0278 可见性投影，修正同名工具冲突。只处理单源和既有新鲜度分派，不引入批量读取或重开目录分页。 [核心样例](../../qa/uat/suites/req0282-read-source-alias-resolution/cases.md#upgrade-0451)。同身份交换上游顺序后声明不变，真实合法调用符合声明且不可读字段零泄露。若新会话已一致而旧会话独有异常，应核对客户端缓存再决定修复点。

### 原版背景与决定（按当时版本保留）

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
