# 含未引用表达式列的明细原生直查放行与回退重复行显式披露 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施计划 Plan / v1.0，2026-12-22 |
| 需求 ID | [REQ-0299](../backlog/entries/REQ-0299-detail-unreferenced-expr-passthrough-and-collapse-disclosure.md)（P0，`v0.44.0` 发版阻断项） |
| 状态 | S5｜v1.0 功能合同已收口（2026-12-23，测试台 **PASS**，[跑次](../qa/uat/suites/req0299-detail-expr-passthrough-collapse/runs/2026-12-23-req0299-lean-mcp/report.md)，[收口记录](../reviews/2026-12-23-req0299-s5-closure-record.md)；PR #192 已合入 `main`；≠ 可上线） |
| 授权边界 | 2026-12-22 获委托人明示 S2 终稿确权与 S3 开发授权（见 [S2 确权记录](../reviews/2026-12-22-req0299-s2-final-confirmation.md)），允许按本 Plan 修改服务端代理代码并同步排查 `REQ-0300` |
| 架构对齐 | MCP §6.3 · AUTH-02 · AUTH-06 · AUTH-08 · AR-05 |
| 配对 Spec | [REQ-0299 Spec](../specs/lucy-20261222-req0299-detail-unreferenced-expr-passthrough-and-collapse-disclosure-spec.md) |
| 验收 | 纯 MCP 自动化单测（含 `D01–D05`）＋隔离 Docker `lean` 纯 MCP 复验（复用已有卷或小批量隔离自建，水位定义见 [`scale-baseline.md` §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)）；MIP 属局部正确性修复，按局部对照执行 |

## 1. 目标

根治 `QA-043-290A6324` 阻断项 P0-03：让含未选中表达式列的 Doris 与普通 MySQL 物理表明细恢复原生无分组直查以保留物理重复行，并在明细适配收口层落地「能直查的绝不退回，退回的绝不静默」三层守卫，保障 KTX MCP 正常数据问询不受阻断且彻底消除静默少行。

## 2. 开工前置

1. 完成 [REQ-0299 Spec](../specs/lucy-20261222-req0299-detail-unreferenced-expr-passthrough-and-collapse-disclosure-spec.md) §7 待确认项裁定（重复次数采用 `_row_count` 列还是顶层 `collapsedRowCounts`）。
2. 完成独立评审（结论落 `docs/reviews/`）与 S2 终稿确权，并获得委托人 S3 开发授权。
3. 从最新 `origin/main` 切出单任务短分支（如 `fix/req0299-detail-expr-and-collapse-disclosure`），不混入版本号提交。

## 3. 实施步骤与模块边界

1. **Wave 1 — `detail-grain.ts` 引用列判定与边界防呆**：
   - 修改 `webui/server/proxy/detail-grain.ts`：分离 `derivedColumns` 与物理 `columns`/`physicalColumns`；处理 Overlay 覆写物理列时同步剔除物理列；按可选入参 `referencedColumns` 判断交集。
   - 新增查询引用列提取器（复用 `tokenizeHiveSql` 与 `plain-mysql-detail-compile.ts` 词法器），同时覆盖结构化字段与字符串 `filters`/行权限 SQL 谓词。
   - 接入 `webui/server/proxy/published-plain-doris-detail.ts` 与 `webui/server/proxy/published-plain-mysql-detail.ts`。
2. **Wave 2 — 明细适配收口层三层重复行守卫**：
   - 修改 `webui/server/proxy/mcp-proxy.ts`（`writeLucySemanticResponse` 中 `projectDetailResult()` 之前）与 `webui/server/proxy/detail-result-projection.ts`：
     - 区分原生直查命中与 KTX `GROUP BY` 回退；
     - 回退路径 `_lucy_detail_count === 1` 零打扰裁剪；
     - 回退路径存在 `_lucy_detail_count > 1` 时保持 HTTP 200，注入 `answer_verifiability.detailRowCollapse` / `_meta.lucy.detailRowCollapse` 并保留每行重复次数，不被 `answer_verifiability_assemble_failed` 吞没。
3. **Wave 3 — 回归单测沉淀与局部复验**：
   - 在 `detail-compile-source.test.ts`、`published-plain-doris-detail.test.ts`、`published-plain-mysql-detail.test.ts` 及代理集成测试中补齐 `SC-01`–`SC-08`（含 `D01–D05`、Overlay 覆写、SQL 表达式引用、`NULL` 重复行、三层守卫正反用例）。
   - 执行 Day-0 隔离纯 MCP 复验（`lean` 档，5–10 分钟）及局部对照计时。

## 4. 验收

- 自动化单测：`vitest` 定向套件与全量服务端单测、`tsc` 类型检查通过；`SC-01`–`SC-08` 全覆盖。
- 隔离纯 MCP 复验：在 Docker `lean` 环境下实跑含未选中表达式列的物理表明细、选中派生列/视图回退折叠披露两类主路径，记录真实 MCP 耗时与返回载荷证据。
- 交付前发布取证（不在本条功能合同出口，归 `v0.44.0` Release Gate）：候选直连原生 Doris 同快照逐组对账 + 行权限 `R02–R04` 双身份实测。

## 浏览器验证

不适用：本需求仅涉及服务端 MCP Proxy 明细编译判定与结果响应收口，不改变用户可见 WebUI 表面，默认不做前台浏览器验证。

## 5. 完成定义

1. `SC-01`–`SC-08` 单测与隔离纯 MCP Day-0 复验全部 PASS，测试台落盘跑次证据。
2. `npm run lint:spec-suite`、`npm run lint:e2e-ledger` 与 CI 必检全绿。
3. 同步更新 Spec、Plan、常青需求池与 `e2e-ledger.md` 现值镜像。

## 6. 风险与回滚

- **风险 1（SQL 词法扫描误判/漏判）**：若字符串过滤或行权限 SQL 含复杂方言语法导致词法扫描失败，统一保守回退为 `complex`，宁走回退披露也不误送直查导致 `unavailable` 阻断。
- **风险 2（下游 MCP 客户端列数假设）**：若部分调用方严格校验 `headers.length === dimensions.length`，需在 S2 确权阶段确认是否采用顶层 `collapsedRowCounts` 替代 `_row_count` 列。
- **回滚**：本改动局限于服务端代理层，不涉及数据库 Schema 或持久配置格式变更，单 PR 可无损回滚。
