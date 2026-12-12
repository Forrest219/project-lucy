# REQ-0246 S5 收口记录（scoped：自动化测试）

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0246 多引擎对象名校验与 StarRocks 方言兼容加固 S5 收口记录 |
| 文档类型 | Review（功能合同收口记录；非上线放行） |
| 版本 | v1.0 |
| 日期 | 2026-12-12 |
| 阶段 | **S5｜功能合同收口（scoped：自动化测试）** |
| 合同 | [Spec v1.0](../specs/lucy-20261211-multi-engine-object-validation-and-starrocks-dialect-spec.md) · [Plan v1.0](../plans/lucy-20261211-multi-engine-object-validation-and-starrocks-dialect-plan.md) |
| 关联 | [S2 终稿确权](2026-12-12-req0246-s2-final-confirmation.md) · [S3 开发授权](2026-12-12-req0246-s3-development-authorization.md) · [UAT 跑次 BLOCKED](../qa/uat/suites/req0246-multi-engine/runs/2026-12-12-req0246-uat-blocked/report.md) · [S5 缺口记录](2026-12-12-req0246-s5-gap-record.md) |
| 证据等级 | 自动化测试（21 文件／284 测试）＋TypeScript 类型检查＋文档门禁＋镜像构建；**不含**真实 SQL Server／StarRocks 运行时 UAT |

## 1. 结论

2026-12-12 委托人明示：**不要求 AMD／Docker 部署，以自动化测试通过作为 S5 收口依据**。

据此，REQ-0246 以 **scoped S5** 收口：

- `SC-01`–`SC-10` 由自动化测试覆盖并通过（21 文件／284 测试，exit 0）；
- 类型检查与文档门禁全绿；
- 候选镜像已构建（`project-lucy:req0246-multi-engine-uat`）；
- 隔离 Docker UAT 跑次保留 **BLOCKED**（SQL Server 镜像拉取超时），作为环境证据，不冒充 PASS。

**本收口不等于可上线。** 两项硬前置（样本词表回填、KTX `known_schemas` 键名实查）未完成，列为发布前事项；真实多引擎运行时证据仍缺失，发布门禁不得据此声称 productionReady。

## 2. 验收证据（SC-01–SC-10）

命令：

```bash
cd webui
npx vitest run --maxWorkers=1 \
  server/__tests__/semantic-table-name.test.ts \
  server/__tests__/starrocks-identifier-scan.test.ts \
  server/__tests__/semantic-table-identity-gate.test.ts \
  server/__tests__/semantic-assets.publish-gate.test.ts \
  server/__tests__/semantic-batch-staging-gate.test.ts \
  server/__tests__/upstream-dialect.test.ts \
  server/__tests__/field-exposure-discovery-dialect.test.ts \
  server/__tests__/mcp-proxy-upstream-dialect.test.ts \
  server/__tests__/detail-recovery.test.ts \
  server/__tests__/failure-dimension.test.ts \
  server/__tests__/audit-trace-span.test.ts \
  server/__tests__/semantic-query-bind-guard.test.ts \
  server/__tests__/enabled-table-identity.test.ts \
  server/__tests__/mcp-proxy-smoke.test.ts \
  server/__tests__/api.semantic-assets.publish.test.ts \
  server/__tests__/api.semantic-assets.test.ts \
  server/__tests__/api.source-import.test.ts \
  server/__tests__/api.save.test.ts \
  server/__tests__/schema-manifest-append.test.ts \
  server/__tests__/semantic-assets.validate-gate.test.ts \
  server/__tests__/mcp-proxy-audit-meta.test.ts
```

结果（完整日志：[`runs/2026-12-12-req0246-s5-tests/vitest.log`](../qa/uat/suites/req0246-multi-engine/runs/2026-12-12-req0246-s5-tests/vitest.log)）：

```text
Test Files  21 passed (21)
Tests       284 passed (284)
EXIT=0
```

| SC | 覆盖测试 | 结果 |
|---|---|---|
| SC-01 | `semantic-table-name.test.ts`、`semantic-table-identity-gate.test.ts`、`schema-manifest-append.test.ts` | PASS |
| SC-02 | `upstream-dialect.test.ts`、`mcp-proxy-upstream-dialect.test.ts`、`detail-recovery.test.ts`、`audit-trace-span.test.ts`、`failure-dimension.test.ts` | PASS |
| SC-03 | `field-exposure-discovery-dialect.test.ts`、`mcp-proxy-upstream-dialect.test.ts` | PASS |
| SC-04 | `upstream-dialect.test.ts`、`mcp-proxy-upstream-dialect.test.ts`、`failure-dimension.test.ts` | PASS |
| SC-05 | `starrocks-identifier-scan.test.ts`、`semantic-table-identity-gate.test.ts` | PASS |
| SC-06 | `semantic-table-name.test.ts`、`semantic-table-identity-gate.test.ts` | PASS |
| SC-07 | `semantic-table-identity-gate.test.ts`、`semantic-assets.publish-gate.test.ts` | PASS |
| SC-08 | `semantic-assets.publish-gate.test.ts`、`semantic-batch-staging-gate.test.ts`、`semantic-table-identity-gate.test.ts` | PASS |
| SC-09 | `upstream-dialect.test.ts`、`audit-trace-span.test.ts` | PASS |
| SC-10 | `enabled-table-identity.test.ts`、`semantic-query-bind-guard.test.ts`、`mcp-proxy-audit-meta.test.ts`、`api.semantic-assets.publish.test.ts`、`mcp-proxy-smoke.test.ts` | PASS |

## 3. 其他门禁

| 检查 | 结果 |
|---|---|
| `npx tsc --noEmit --incremental false -p tsconfig.json` | exit 0 |
| 全量 vitest | 10023 passed／2 failed（`enabled-tables-ops-step.test.ts` `ECONNRESET`、`spec-178-tools-list-compile-denial.test.ts` `ENOTEMPTY`，均为无关环境抖动） |
| `lint:spec-docs`／`lint:inventory-stage`／`lint:status-funnel` | PASS |
| `lint:uat-verdict` | strict 违规 0 |
| `lint:query-bind-contract`／`server-sync-io-gate` | PASS |
| 镜像构建 | `project-lucy:req0246-multi-engine-uat`（`sha256:896baf2c8bf3d29f5df586ee981d59824a8afc1bb6a9b69403c6a7afa3986c16`，`linux/arm64`） |

## 4. 豁免与残余风险

| 项 | 状态 | 说明 |
|---|---|---|
| 隔离 Docker UAT（AMD） | **委托人豁免** | 2026-12-12 明示“不要求 AMD 部署，测试通过即可 S5”；UAT 跑次 BLOCKED 保留为历史证据 |
| 真实 SQL Server／StarRocks 运行时 | **缺失** | 208 归因、StarRocks 方言提示/错误分类由受控载荷与单测覆盖；不得据此声称 productionReady |
| 两项硬前置（样本词表、KTX 键名实查） | **未回填** | 列为发布前事项；若采样推翻词表，按变更流程修订 D2/D4 后再发布 |
| 全量回归 2 个环境抖动 | 低 | 与本条无关；建议在干净临时目录复跑 |

## 5. 收口清单

- [x] Spec／Plan v1.0 终稿确权（S2）
- [x] 委托人 S3 开发授权（多 Agent、Docker 构建、测试）
- [x] 五入口实现与运行时归因
- [x] StarRocks 方言提示、静态校验、错误分类与收敛
- [x] 发布集成、warnings、幂等/并发、回滚开关
- [x] 21 文件／284 测试通过（exit 0）
- [x] 类型检查与文档门禁通过
- [x] 候选镜像构建
- [x] 委托人豁免 AMD UAT，S5 scoped 收口
- [ ] 两项硬前置回填（发布前）
- [ ] 真实多引擎运行时 UAT（如后续要求 productionReady）

## 6. 声明

- 本记录是 **S5 功能合同收口（scoped）**，不是上线放行，也不是 productionReady。
- S5 收口 ≠ UAT 整套无缺口 ≠ 可上线；`v0.42.0` 正式 tag 与发布仍按发版流程另行裁决。
- 未泄露凭据、连接串或原始 SQL。
