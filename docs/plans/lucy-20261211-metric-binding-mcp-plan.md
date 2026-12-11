# Lucy v0.43 指标断链巡检与 MCP 旁路只读接入 Plan（Spec 03）

| 元数据 | 内容 |
|---|---|
| 文档类型 | Plan（v0.43 指标清单第一批 3/4） |
| 稳定 ID | REQ-0242 |
| 版本 | v0.1-draft |
| 撰写日期 | 2026-12-11 |
| 基于材料 | [Spec 03](../specs/lucy-20261211-metric-binding-mcp-spec.md) v0.2-draft · [需求正文](../backlog/entries/REQ-0242-metric-semantic-binding-and-mcp.md) |
| 状态 | S3｜Wave 2a（非阻断静态健康巡检）与 Wave 2b（MCP 旁路只读发现工具）已在独立分支 `feat/0.43-metric-catalog` 实现并通过单测与静态门禁；2026-12-12 定档随 0.43 第一批发布；尚未执行真机 Docker/Playwright UAT，≠ 功能合同收口；≠ 可上线 |
| 授权边界 | 委托人于 2026-12-11 批准在独立开发分支 `feat/0.43-metric-catalog` 实施 Wave 2；2026-12-12 定档随 0.43 第一批发布，禁止合入 `lucy-v0.42`；不改 `lucy_query` 执行引擎与 KTX 上游源码，不阻断 `semantic-layer/` 发布 |
| 验收 | Spec 03 SC-01–SC-12（巡检单测＋MCP Proxy 开关/ACL/预算/主路径集成测试＋门禁） |

## 目标

落地指标清单与语义层及 MCP 运行时的低耦合只读联动：① 提供非阻断静态健康巡检模块（`webui/server/metric-checks.ts`）与 `GET /api/metrics/health`，检出源表/量度/过滤段/维度断链及跨指标同义词冲突；② 在 MCP Proxy 增加受 `LUCY_METRICS_MCP_ENABLED`（默认关闭）和既有 ACL 门控的只读工具 `lucy_metric_search` / `lucy_metric_read`，仅暴露 `certified` 指标并严格守住 `[C4]` 主路径零拦截与无侧信道。

## 开工前置

1. REQ-0240（Spec 01）与 REQ-0241（Spec 02）已落地或同批合入。
2. 委托人完成 Spec 03（`v0.2-draft`）终稿确权（S2），裁定待裁定项 O1（未绑表指标 MCP 可见策略）与 O2（断链指标返回策略）。
3. 委托人明确发放 `REQ-0242` 开发授权（S2→S3）。
4. 记录改前基线：在 `LUCY_METRICS_MCP_ENABLED=0` 下记录既有 MCP 问数回归与 `tools/list` 契约清单，确保关闭开关时 100% 零回归。

## 实施步骤

| 步骤 | 范围 | 预计改动文件 | 验证 |
|---|---|---|---|
| 1 | 实现只读静态巡检器（5 类规则码 + mtime 缓存防重复扫描）并挂载 `GET /api/metrics/health` | `webui/server/metric-checks.ts`、`webui/server/metrics.ts` | 单测：SC-01、SC-02、SC-03、SC-04；500 指标 + 2000 表 p95 ≤ 150ms 基准测试 |
| 2 | 在 MCP Proxy 实现 `lucy_metric_search` 与 `lucy_metric_read`（Feature Flag 门控、确定性打分排序、仅 `certified`、既有 `acl.canReadSource` 裁剪、无侧信道错误、归入轻元数据预算桶） | `webui/server/proxy/metric-tools.ts`、`webui/server/proxy/` 路由接线 | Proxy 单测与集成测试：SC-05–SC-09、SC-11 |
| 3 | 在 `data-qa-instructions.md` 追加可选补充指引（遵循 `[C1a]/[C1b]/[C4]`，仅当工具可见且涉及业务黑话时建议使用，严禁强制前置调用） | `webui/config/data-qa-instructions.md` | Proxy 集成测试：SC-10（直走主路径 100% 畅通） |
| 4 | 补录术语标准，运行静态门禁与全量 Proxy 回归 | `webui/docs/00-product-terminology-standard.md` | `npm run typecheck`、`npm run lint:terminology`、`npm run lint:spec-docs`、Proxy 回归全绿 |

## 验收

以 Spec 03 SC-01–SC-12 为准：
- 静态巡检规则与非阻断性由后端单测与集成测试验证（SC-01–SC-04）。
- MCP Feature Flag、ACL 无侧信道、轻元数据预算桶与 `[C4]` 主路径回归由 Docker lean 夹具上的 Proxy 自动化集成测试验证（SC-05–SC-11）。

## 完成定义

- 静态巡检与 MCP 旁路只读工具全部落地，SC-01–SC-12 全绿。
- `LUCY_METRICS_MCP_ENABLED=0` 基线回归 100% 通过，`LUCY_METRICS_MCP_ENABLED=1` 权限裁剪与同义词命中验证通过。
- 形成收口记录后方可推进 S5；本条收口不表示可上线。

## 风险

| 风险 | 缓解措施 |
|---|---|
| `lucy_metric_read` 泄露无权限表名或表达式（侧信道） | 未授权与不存在统一返回 `metric_not_found`，严禁回显源表/SQL；专设 ACL 负向单测（SC-08） |
| 新增工具影响既有 MCP 工具面或消耗重查询预算 | 默认 `LUCY_METRICS_MCP_ENABLED=0` 关闭，开启时归入轻元数据预算桶且 `data-qa-instructions.md` 明确可选（SC-05、SC-10、SC-11） |
| 指标断链误阻断底层表语义发布 | 巡检独立于 `publish-coordinator`，仅输出 Warning 不参与发布门禁（SC-03） |
