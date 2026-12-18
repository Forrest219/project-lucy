# REQ-0284 第一轮对抗性评审记录（Codex CLI，只读）

| 项目 | 内容 |
|---|---|
| 日期 / 轮次 | 2026-12-18 · 第 1 轮（最多 3 轮） |
| 评审对象 | [REQ-0284 正文](../backlog/entries/REQ-0284-orderby-dimension-alias-and-error-envelope-consistency.md) · [Spec v0.1-draft](../specs/lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-spec.md) · [Plan v0.1-draft](../plans/lucy-20261218-orderby-dimension-alias-and-error-envelope-consistency-plan.md) · [suite v0.1-draft](../qa/uat/suites/orderby-alias-error-envelope/suite.md) |
| 评审方式 | 本机 Codex CLI 0.173.0，`codex exec -s read-only --skip-git-repo-check --ephemeral -C /Users/forrest/GitHub/project-lucy`；只读，未改任何仓库文件、未运行测试/Docker/UAT。原始输出存 `inbox/req0284-codex-review/r1-output.md`（过程 tmp）。 |
| 评审基线 | `main` @ `eb947e05359de72ce9549da1c0effae245f18e6c`，工作树干净 |
| **总体裁决** | **BLOCKED（退回修订）**：6 项 P0、9 项 P1、4 项 P2；SC 可验收性 0/8 完整可验收、2/8 部分可验收、6/8 不可验收 |
| 处置 | 保留 S1，按评审意见修订为 v0.2-draft，提交第 2 轮对抗性评审（见本文件「修订处置对照」） |

## 一、P0 阻断项

| 编号 | 摘要 | 修订落点（v0.2-draft） |
|---|---|---|
| P0-01 | 伪代码使用 `req.orderBy`，而 `lucy-query-normalization.ts` 在 ACL/推断前已合并并删除 `orderBy`；且 `inferSingleSourceQueryArgs` 会先把裸字段加前缀，与别名匹配冲突 | Spec §2.1 冻结 7 阶段唯一顺序：工具准入 → 控制键归一（只用 `order_by`）→ 别名表构建与保护 → `REQ-030-113` 真实字段规范化 → 别名绑定 → 完整授权/护栏 → 审计下发；要求幂等、禁止第二推断器 |
| P0-02 | 局部别名与真实字段（全限定/裸列/跨来源/带点）无确定性优先级；带点别名干扰来源断言与 ACL 采集 | Spec §2.2.1/§2.2.3 冻结六行判定表（维/度同名、带点碰撞、granularity、重复声明、度量别名、未匹配交既有流程）；明确局部显式别名优先、带点碰撞 fail-closed、不按数组顺序/Map 猜测；§2.2.3 不变量要求来源断言/ACL 只认真实字段引用、收窄含点 `name` 采集 |
| P0-03 | 授权前拒绝与修复提示缺少防探测合同（工具无权不应进入参数诊断/目录读取；未授权与不存在不可区分） | Spec §2.1 阶段 1 + §2.2.3 不变量 + §2.2.4 + SC-05；`invalid_order_by_field` 仅限可信适配器分类，禁止目录猜测 |
| P0-04 | 全量错误信封改造与已收口 `REQ-0259` 冲突（唯一 `feedback`、机器字段保留、载体矩阵、成功不误判） | Spec §2.5 重写为以 `REQ-0259` 为唯一生产者的增量合同：§2.5.1 唯一生产者与六载体矩阵、§2.5.2 字段表、§2.5.3 新码注册表；不新建 builder |
| P0-05 | 纯明细恢复语义与 `REQ-0212`/既有 `recovery` 枚举不一致（`owner:"admin"`、`action:"sync_semantic_index"`、嵌套 `retryable` 冲突、explain 规划误包装） | Spec §2.6 联合合同；`REQ-0212` Spec §2.2/§2.3/伪代码/SC-02 已同步改为 `recovery={owner:"governance",action:"handoff",phase:"not_started",executionStatus:"not_executed",traceId}`、`detailExecutable:false`、`isError:false`；SC-09 |
| P0-06 | 错误层 `originLayer` 中性化被误写到 `REQ-0252 Step A`；SC-08 要求默认 `tools/list` 出现 `lucy_*` 与 canonical 冲突 | Spec §2.7 波次修正（Step B 才切换默认 canonical 与 `originLayer:"mcp_gateway"`）；SC-08 改为 canonical `data_query_run`/`data_query_explain` vs legacy `lucy_query`/`lucy_explain_query`；SC-07 中性化断言绑定 Step B 候选 |

## 二、P1 重要问题

| 编号 | 摘要 | 修订落点 |
|---|---|---|
| P1-01 | 排序参数边界未冻结（双键、大小写、空白、非法字符、direction/缺省/大写、重复项、字符串 measures、`{expr,name}`、未引用重复别名） | Spec §2.2.1/§2.2.2 边界表 + cases OAE-01/02/04 |
| P1-02 | `granularity` 排序绑定缺可实现方案；KTX 0.16.0 `orderBy` 仅 `field`+`direction` | Spec §2.2.3 第 3 条：带 `granularity` 的维度别名拒绝 `unsupported_order_by_alias_granularity`（零转发），不静默按原字段排序 |
| P1-03 | `invalid_order_by_field` 触发条件不可判定、可能引入存在性探测 | Spec §2.2.3 不变量 + §2.5.3：仅可信上游适配器显式结构化分类；代理本地用别名码/既有 invalid_arguments/ambiguous_field |
| P1-04 | 未知上游错误不能靠文本子串猜测（`Access denied`/`timeout`/`ORDER BY`） | Spec §2.5.4：可信适配器白名单 + 归因顺序 `unknown`；`upstream_query_error`；SC-06 负控 |
| P1-05 | `retryable`/`trace_id`/`failureDimension` 无统一权威；新码未登记审计分类 | Spec §2.5.2 字段定义（`retryable` 原样重提语义、`trace_id` 仅网关可信上下文、`originLayer` 按 0252）+ §2.5.3 映射表 + SC-07 |
| P1-06 | explain、本地 MySQL 明细、Hive、恢复重验未进入实施拆分 | Spec §2.3 入口覆盖表；Plan Task 0/1/5 逐入口登记与共享函数 |
| P1-07 | 排序正确性/分页/合法恢复缺业务真值 | Spec SC-01/02/09 + cases OAE-01/02/09：乱序夹具、主键相同次键不同、有效 `limit`、独立 SQL 有序真值、别名 vs 显式字段对照 |
| P1-08 | UAT 登记不完整（缺 cases/fixtures/INDEX/suite-faces/e2e-ledger/夹具档）、`mip exempt` 不成立 | 新增 [cases.md](../qa/uat/suites/orderby-alias-error-envelope/cases.md)、[fixtures.md](../qa/uat/suites/orderby-alias-error-envelope/fixtures.md)；更新 [suite.md](../qa/uat/suites/orderby-alias-error-envelope/suite.md) 为 `mip local`；登记 [INDEX](../qa/uat/INDEX.md)、`suite-faces.json`（`local`）、[e2e-ledger](../governance/e2e-ledger.md) |
| P1-09 | 缺 `受影响画像`、`Terminology Compliance`、架构对齐/差集 | Spec §6 画像表、§7 术语、§5 修订清单；架构对齐补 `AUTH-03`/`AUTH-08`/`ADJ-004`（Plan 头部同步） |

## 三、P2 建议及文本级问题

| 编号 | 处理 |
|---|---|
| P2-01 | Spec 闭口层级与出口拆为子合同 A（排序别名与 Schema 描述）与子合同 B（失败信封增量），分别判定 |
| P2-02 | 区分宿主展示的 `MCP tool failed:` 包装前缀与代理原始 JSON-RPC 回包；Spec §1 与 suite/cases 证据以原始回包为准 |
| P2-03 | 新码明确标注为拟新增并登记注册表；补齐伪代码/SC 缺失字段（`message`/`originLayer`/`failureDimension`）；Trace ID 中文主术语改为“调用链路 ID”（字段名保持 `trace_id`/`traceId`） |
| P2-04 | 统一“新增/登记”措辞；四类失败枚举补全为本地护栏/明细/上游/JSON-RPC error/非 RPC；修复 `v0.44.0-scope.md` 表格被正文打断（REQ-0284/0212 行归位至表尾） |

## 四、未发现问题（保持不变）

- 阶段 S1、Plan 状态前缀、需求池镜像一致；文件名/链接/目标版本登记存在；未将立项当开发授权、未主张 UAT 通过；不改 KTX 源码、不放宽 ACL、不接管 WebUI 同步索引职责；主干短分支/PR 回 main/CI 必检名正确；纯 MCP 行为变更无需浏览器验收。

## 五、复审出口

v0.2-draft 提交第 2 轮 Codex 对抗性评审；若仍存在 P0 则继续修订至 v0.3-draft 并进入第 3 轮（上限 3 轮）。仅在全部轮次结束后无阻塞项时，方可按委托人指示进入终稿确权。
