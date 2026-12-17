# RLS 受保护表分析型查询形态受控扩展 Plan（独立安全变更）

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Plan / v0.2-draft |
| 日期 | 2026-12-18 |
| 稳定 ID | REQ-0137 |
| 目标版本 | v0.44.0（2026-12-18 委托人选择长期安全方案挂入 `v0.44.0`，并明确目标为在 RDS/Hive/Doris/StarRocks 上实现接近 100% 分析能力对齐，同步升级至 v0.2-draft） |
| 本次优化计划版本 | v0.44.0 |
| 优先级 | P1（独立安全边界变更；不入既有核心分母） |
| 状态 | S1｜配对 Spec v0.2-draft 草案；终稿未确权；未获安全 Owner 评审签字；未获运行代码开发授权；未执行 UAT |
| 授权边界 | 本次仅获 Spec／Plan 文档起草与优化授权（推进至 S1）；禁止在取得终稿确权（S2）、安全 Owner 独立评审签字与开发授权（S3）前修改运行时代码或执行 UAT |
| 验收 | [Spec](../specs/lucy-20261218-rls-controlled-analytical-query-shapes-spec.md) SC-01–SC-14 ＋ `UAT-SUITE-ROW-POLICY` 回归；全部未执行 |

## 目标

在 `v0.44.0` 按[主干开发规范](../governance/DEVELOPMENT.md#trunk-and-release)（`REQ-0275`，从最新 `origin/main` 开单任务短分支 `feat/req0137-rls-analytical-shapes`、PR 回 `main`）落地 `REQ-0137`：围绕 RDS（MySQL/PostgreSQL）、Hive、Doris、StarRocks 四类主力引擎，在不弱化 `FinalRows` 行隔离与列级隐藏边界的前提下，实现受控 `measures[].expr`（含四引擎只读纯函数与 `IF`/`CASE WHEN`）、受控 `OR/AND` 过滤树、受控字符串 `filters` 归一化转结构化树，以及语义层单向维度 `LEFT/INNER JOIN` 与双受保护表显式 `INNER JOIN` 双重谓词注入，将受行权限用户的分析能力拉齐至接近无行权限水平。

## 开工前置

1. **文档与安全门禁**：本条 Spec（v0.2-draft 及后续定稿）完成 S2 终稿确权，取得安全 Owner 独立评审签字，并获得委托人另发的 S3 运行代码开发授权。
2. **基线核对**：从最新 `origin/main` 开单任务短分支 `feat/req0137-rls-analytical-shapes`，确认已包含 `v0.43.0` 的 `REQ-0273`、`REQ-0278`、`REQ-0282` 以及同列车前置依赖（`REQ-0252`、`REQ-030-113`、`REQ-0284`）。
3. **Phase 0 四引擎上游实证门禁**：在写任何过滤树或双源注入代码前，先在隔离环境对 bundled `@kaelio/ktx@0.16.0` 在 RDS/Hive/Doris/StarRocks 代表方言下实测 `filters: [forcedPredicateTree, userOrFilterTree]` 与双受保护表 canonical 前缀谓词生成的底层 SQL，留存 SQL 证据。

## 与 v0.44.0 同列车热点文件编排

- **共享热点文件**：`webui/server/proxy/row-policy.ts`、`webui/server/proxy/acl.ts`、`webui/server/proxy/inquiry-feedback.ts`、`webui/server/proxy/mcp-proxy.ts`。
- **建议合入波次**：排在同列车 `REQ-0252`（统一工具注册表）、`REQ-030-113`（单来源参数规范化）与 `REQ-0284`（`orderBy` 别名与统一错误信封）之后作为独立安全波次合入，直接复用单来源字段规范化与统一错误信封，避免与 `v0.43.0` 已合入的 `REQ-0273` / `REQ-0278` / `REQ-0282` 产生冲突或回归。

## 实施任务拆分（待 S2 确权、安全 Owner 评审与 S3 开发授权后执行）

0. **Phase 0：上游 KTX 四引擎括号化与多源 canonical 前缀实证门禁**
   - 动作：实测 `@kaelio/ktx@0.16.0` 对嵌套 `{ or: [...] }`、多元素 `filters[]` 及双源 `S1.<col>` / `S2.<col>` 谓词生成的底层 SQL。
   - 门禁：仅当证实严格生成 `WHERE (<forced>) AND (<user_or>)` 时解锁 Task 2 的 `OR` 分支；若存在展平则自动保持 `OR` fail-closed，不阻断 Task 1 与 Task 3。
1. **Task 1：零依赖四引擎受控 `measures[].expr` 白名单 AST 解析器**
   - 新增模块：`webui/server/proxy/scoped-expr-guard.ts`。
   - 内容：实现白名单分词 + 递归下降 AST，支持标准聚合与 `APPROX_COUNT_DISTINCT`/`NDV`、聚合内 `CASE WHEN` 与 `IF(...)`、四则比率、以及 RDS/Hive/Doris/StarRocks 确定性只读标量函数与 `CAST`；接入反引号/双引号/大小写归一化的可见非隐藏列绑定校验及复杂度上限；非法或未白名单语法一律 fail-closed 返回 `measures_expr_unsafe_on_scoped`。
2. **Task 2：受控 `OR / AND` 过滤树与受控字符串 `filters` 归一化重写**
   - 新增/修改模块：`webui/server/proxy/scoped-filter-guard.ts`、`webui/server/proxy/row-policy.ts`。
   - 内容：实现 `parseAndNormalizeScopedFilterString`，将合法字符串筛选解析并重写为标准结构化过滤树（绝不透传原始字符串），统一经过深度（≤ 3）、叶子数（≤ 20）与可见非隐藏列校验；拒绝永真无列比较、子查询、注释、列比列及 `not`/`expr`/`sql` 键。
3. **Task 3：受控语义层多表关联（模式 A 维度关联 + 模式 B 双受保护表 `INNER JOIN`）**
   - 位置：`webui/server/proxy/acl.ts`、`webui/server/proxy/row-policy.ts`。
   - 内容：扩展 `acl.ts` 中 `protectedSources` 校验与 `applyLucyQueryForcedFilters`，支持：① 1 张受保护事实表 × 至多 2 张无行限维度表语义层显式 `LEFT/INNER JOIN`；② 2 张受保护表语义层显式 `INNER JOIN`，为两表分别构建带 canonical 前缀的 `FinalRows` 并以顶层 `AND` 同时注入（任一为空即 fail-closed）；继续拒绝 ≥ 3 张受保护表、双受保护表 `LEFT/RIGHT` JOIN 及未声明临时 JOIN。
4. **Task 4：`lucy_explain_query`、四组 Kill-Switch、审计标签与统一错误信封**
   - 位置：`webui/server/proxy/acl.ts`、`webui/server/proxy/inquiry-feedback.ts`、`webui/server/proxy/mcp-proxy.ts`。
   - 内容：确保 `lucy_explain_query` 复用同一校验链并支持多受保护表脱敏 `forcedPredicateAst`；实现四组 `LUCY_RLS_CONTROLLED_*_ENABLED` 开关；接入 `measures_expr_unsafe_on_scoped` / `filters_string_unsafe_on_scoped` 脱敏错误信封与 `shape_mode` 审计标签。
5. **Task 5：合同文档同步修订与四引擎越权对抗测试套件**
   - 文档：同步修订 `webui/docs/99-access-control-p1-row-policy-spec.md` §5、`docs/access-control/adr-upstream-forced-predicate.md` §4.1/§5.1 及 `UAT-SUITE-ROW-POLICY` `cases.md`。
   - 测试：编写覆盖 SC-01–SC-14 的 Vitest 越权对抗单测与隔离 Docker UAT 套件 `UAT-SUITE-RLS-ANALYTICAL-SHAPES`，覆盖 RDS/Hive/Doris/StarRocks 方言及既有三套行权限 UAT 全量回归。

## 验收与对抗矩阵

- **单测与对抗测试**：覆盖四引擎白名单 AST 正向用例、字符串 `filters` 归一化与注入对抗（`1=1`、子查询、注释、隐藏列）、`OR` 绕过对抗、双受保护表 `INNER JOIN` 双重行过滤及越权 `JOIN` 变体拒绝。
- **隔离 Docker UAT**：新建 `UAT-SUITE-RLS-ANALYTICAL-SHAPES` 跑通 Spec SC-01–SC-14（0 跨行、0 跨表、0 隐藏列泄露），并全量回归 `UAT-SUITE-ROW-POLICY`、`UAT-SUITE-ROW-POLICY-SQL-CONDITIONS`、`UAT-SUITE-ROW-POLICY-SCOPED-METADATA`。

## 风险与缓解

- **四引擎方言解析差异（Parser Differential）**：采用严格最小白名单分词 + 递归下降 AST（禁止正则黑名单），不放开正则函数与系统 UDF，解析异常一律 fail-closed，并在 RDS/Hive/Doris/StarRocks 实测代表 SQL。
- **字符串 `filters` 透传风险**：绝不透传原始字符串，强制先 AST 解析并重写为结构化过滤树后再交由下游编译。
- **双受保护表 `JOIN` 语义漂移**：严格限定双受保护表仅允许语义层显式 `INNER JOIN`，且强制双表均带 canonical 前缀注入 `FinalRows`。
- **线上紧急回退**：提供四组独立 Kill-Switch（`LUCY_RLS_CONTROLLED_*_ENABLED`），支持零代码改动按能力一键退回 `v0.43.0` 严格拒绝语义。

## 完成定义

- [ ] Phase 0 四引擎上游括号化与多源 canonical 前缀实证留档，且安全 Owner 完成独立评审签字；
- [ ] Task 1–5 代码与合同文档修订全部落地且无未授权改动（不改 `VERSION`，不改 KTX 源码）；
- [ ] `npm run lint:spec-suite`、`npm run lint:version`、`spec-and-webui`、`docker-smoke`、`k8s-static`、`k8s-upgrade-gate` 及 `ci-required` 全绿；
- [ ] 隔离 Docker 环境实跑 SC-01–SC-14 与既有三套行权限 UAT 套件全 PASS，零跨行／零跨表／零隐藏列泄露。
