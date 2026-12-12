# Lucy v0.42 指标断链巡检与 MCP 旁路只读接入 Plan（Spec 03）

| 元数据 | 内容 |
|---|---|
| 文档类型 | Plan（v0.42 指标清单套件 3/4） |
| 稳定 ID | REQ-0242 |
| 版本 | v0.2-draft |
| 撰写日期 | 2026-12-11 |
| 基于材料 | [Spec 03](../specs/lucy-20261211-metric-binding-mcp-spec.md) v0.3-draft · [需求正文](../backlog/entries/REQ-0242-metric-semantic-binding-and-mcp.md) |
| 状态 | S3｜开发授权已获得；基础代码已合流至 `lucy-v0.42`（2026-12-12，源分支 `feat/v0.50-metric-catalog`）；各自合同差异仍待实现或实测，测试台未全通过，未收口 |
| 授权边界 | 委托人于 2026-12-11 批准在独立开发分支 `feat/v0.50-metric-catalog` 实施 Wave 2，禁止合入 `lucy-v0.41`；不改 `lucy_query` 执行引擎与 KTX 上游源码，不阻断 `semantic-layer/` 发布 |
| 验收 | Spec 03 SC-01–SC-13（巡检单测＋MCP Proxy 开关/ACL/预算/主路径集成测试＋门禁） |
| 本次优化计划版本 | v0.45.0（仅后继职责分授增量） |
| 本次优化批次 | P0 关联基线；增量以 REQ-0253 为准 |


## v0.45 职责分授后继合同（2026-12-12）

本条 `v0.42.0` 基础范围、S3 状态、原授权及 MC-G 差异编号继续以原合同为准。本次仅添加 v0.45.0 计划标签；未来按职责授权的指标读取、普通维护、绑定及认证／废弃／删除，统一由 [REQ-0253 Spec](../specs/lucy-20261212-delegated-metric-maintenance-spec.md) 与 [Plan](../plans/lucy-20261212-delegated-metric-maintenance-plan.md) 承接。0241 基线的 Admin-only 写接口表不是未来职责分授规则，亦未被本次直接改变运行权限。0242 原 MCP 发现仍遵守 Agent 同源 ACL，不用 WebUI 账号职责替代。

后继实现须先补齐本条原存储一致性、字段往返及巡检等相关 MC-G 差异；不得把当前多文件逐次替换当作已实现事务，或用新职责需求替代旧差异收口。后继读投影、跨域移动、预演／幂等／中断恢复的增量验收以 0253 的 SC 为准；基线原 SC 与已有证据不重编号。本次不做运行实现或 UAT。

## 0.42 范围与证据边界（2026-12-12）

- 委托人于 2026-12-12 将 REQ-0240、REQ-0241、REQ-0242 纳入 `v0.42.0`。保留原文件身份与 2026-12-11 独立分支授权历史；REQ-0243 仍为 `v0.50.0` 的 S1 草案，不随本批开发。
- 本次将 `origin/feat/v0.50-metric-catalog`（核对提交 `4405f686`）既有文档导回 `lucy-v0.42`，只对齐范围与合同。实现提交 `817ff773`（Wave 1）、`8b0917d4`（Wave 2）在前序文档导回时仍独立；本轮已将基础代码合入 `lucy-v0.42`，保留后续合同差异与未验收事实。
- 分支中“单测与静态门禁通过”为既有记录，不是本次复测结果。阶段保持 S3；测试台 `UAT-SUITE-METRIC-CATALOG` 为 `NOT RUN`，未产生 UAT 跑次或功能收口记录。
- 测试关联：[套件](../qa/uat/suites/metric-catalog/suite.md) · [用例](../qa/uat/suites/metric-catalog/cases.md) · [夹具](../qa/uat/suites/metric-catalog/fixtures.md)。SC 编号按对应 Spec 分别解释，不跨 Spec 合并为同一编号。
- 共享差异编号与完整性结论见 [2026-12-12 套件完整性审查](../reviews/2026-12-12-metric-spec-suite-completeness-review.md)；`MC-Gxx` 在三份 Spec／Plan 与测试台间共用，不另派同义编号。

## 本轮 0.42 代码合流（2026-12-12）

基础实现已合入 0.42，保持 S3；本条未达到完整功能验收。已修指标工具的同源权限与未绑表业务投影，原生 Excel、Schema/字段往返、存储一致性及健康失败反馈等未完成项按各自 MC-Gxx 保留。WebUI 前台验证因 Mac 锁屏阻塞，不用 API 或单测冒充通过。工程检查、局部 Docker 冒烟与差异归属见 [合流记录](../reviews/2026-12-12-metric-v042-merge-record.md)。

## 夹具与验证约定

- 最低充分档：`lean`；选型事实源为 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale)。普通功能与权限验收使用少量指标/语义层夹具。REQ-0242 巡检性能另设 `scale` 局部性能臂：按合同小批量自建 500 指标＋2000 表元数据，不能用 lean 功能样本推定性能通过；不要求 target-3m／target-10k。
- 复用策略：优先复用本机 Docker compose 已有 named volume；专属小批量夹具在测试目录隔离创建，测后移除。本任务不执行 ensure、seed 或重灌已有数据。
- Compose 显式项目名，使用 `docker compose -f deploy/compose/<file>.yml -p <project>`；一次性用例用 `run --rm`，执行会话结束 `down` 并保留 named volume。

## 目标

落地指标清单与语义层及 MCP 运行时的低耦合只读联动：① 提供非阻断静态健康巡检模块（`webui/server/metric-checks.ts`）与 `GET /api/metrics/health`，检出源表/量度/过滤段/维度断链及跨指标同义词冲突；② 在 MCP Proxy 增加受 `LUCY_METRICS_MCP_ENABLED`（默认关闭）和既有 ACL 门控的只读工具 `lucy_metric_search` / `lucy_metric_read`，仅暴露 `certified` 指标并严格守住 `[C4]` 主路径零拦截与无侧信道。

## 开工前置

1. REQ-0240（Spec 01）与 REQ-0241（Spec 02）在独立分支已有实现；合流当前列车前须核对依赖与差异。
2. 既有 Wave 2 的 S3 授权保留。本次补录的 Spec 03（`v0.3-draft`）健康提示交互合同 Q1–Q6 已于 2026-12-12 通过 Codex 文档审查（非 UAT）；O1（未绑表指标 MCP 可见策略）与 O2（断链指标返回策略）均于 2026-12-12 获委托人明确裁定 A，不回填为过去的终稿确权。
3. 2026-12-11 已发放 `REQ-0242` Wave 2 开发授权（S3），本次保留既有授权，不把 O1/O2 默认倾向写成历史批准。
4. 记录改前基线：在 `LUCY_METRICS_MCP_ENABLED=0` 下记录既有 MCP 问数回归与 `tools/list` 契约清单，确保关闭开关时 100% 零回归；对照为同一 v0.42 候选开关关闭场景。

## 实施步骤

| 步骤 | 范围 | 预计改动文件 | 验证 |
|---|---|---|---|
| 1 | 实现只读静态巡检器（5 类规则码 + mtime 缓存防重复扫描）并挂载 `GET /api/metrics/health` | `webui/server/metric-checks.ts`、`webui/server/metrics.ts` | 单测：SC-01、SC-02、SC-03、SC-04；500 指标 + 2000 表 p95 ≤ 150ms 基准测试 |
| 2 | 在 MCP Proxy 实现 `lucy_metric_search` 与 `lucy_metric_read`（Feature Flag 门控、确定性打分排序、仅 `certified`、既有 `acl.canReadSource` 裁剪、无侧信道错误、归入轻元数据预算桶） | `webui/server/proxy/metric-tools.ts`、`webui/server/proxy/` 路由接线 | Proxy 单测与集成测试：SC-05–SC-09、SC-11 |
| 3 | 在 `data-qa-instructions.md` 追加可选补充指引（遵循 `[C1a]/[C1b]/[C4]`，仅当工具可见且涉及业务黑话时建议使用，严禁强制前置调用） | `webui/config/data-qa-instructions.md` | Proxy 集成测试：SC-10（直走主路径 100% 畅通） |
| 4 | 补录术语标准，运行静态门禁与全量 Proxy 回归 | `webui/docs/00-product-terminology-standard.md` | `npm run typecheck`、`npm run lint:terminology`、`npm run lint:spec-docs`、Proxy 回归全绿 |

## 浏览器验证

- 路由：/metrics
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9
- 证据：未执行

## 合流前实现差异与审查缺口

- `MC-G02`：与 Spec 01 联动保留格式/类型字段，`lucy_metric_read` 完整返回 `format`。
- `MC-G05`：修复同源 ACL 裁决，新增交叉授权 A/T1＋B/T2 的 A/T2、B/T1 负控与合法目标正控；不能靠连接/表集合的笛卡尔拼接放行；未绑表采用业务字段白名单，移除残留绑定及 `verified_queries.expected_sql`／`expression.sql`，不原样透传对象。
- `MC-G06`：健康请求失败目前静默落 null；须区分不可用与已检查无告警，保留合法指标维护路径。
- `MC-G07`：健康提示交互合同 Q1–Q6 于 2026-12-12 文档审查通过；500 指标＋2000 表巡检预算未实测。须分别记录 lean 功能、scale 局部元数据性能、前台页面与 API 计时。
- O1/O2 于 2026-12-12 均明确裁定 A：已认证问答角色可读已认证未绑表纯文字指标；断链指标先通过同源 ACL，再返回口径和断链标记，禁止自动查数。按 SC-09／SC-13 验证，不回填为 12-11 历史批准。

## 验收

以 Spec 03 SC-01–SC-13 为准：
- 静态巡检规则与非阻断性由后端单测与集成测试验证（SC-01–SC-04）。
- MCP Feature Flag、ACL 无侧信道、轻元数据预算桶与 `[C4]` 主路径回归由 Docker lean 夹具上的 Proxy 自动化集成测试验证，关闭开关以同一 v0.42 候选的既有 MCP 主路径为对照（SC-05–SC-11）。

## 完成定义

- O1/O2 已明确裁定；健康提示交互文档审查已完成，仍须按真实验收记录核对 MC-G02／MC-G05–G07；测试台当前为 NOT RUN。

- 静态巡检与 MCP 旁路只读工具全部落地，SC-01–SC-13 全绿。
- `LUCY_METRICS_MCP_ENABLED=0` 基线回归 100% 通过，`LUCY_METRICS_MCP_ENABLED=1` 权限裁剪与同义词命中验证通过。
- 形成收口记录后方可推进 S5；本条收口不表示可上线。

## 风险

| 风险 | 缓解措施 |
|---|---|
| `lucy_metric_read` 泄露无权限表名或表达式（侧信道） | 未授权与不存在统一返回 `metric_not_found`，严禁回显源表/SQL；专设 ACL 负向单测（SC-08） |
| 新增工具影响既有 MCP 工具面或消耗重查询预算 | 默认 `LUCY_METRICS_MCP_ENABLED=0` 关闭，开启时归入轻元数据预算桶且 `data-qa-instructions.md` 明确可选（SC-05、SC-10、SC-11） |
| 指标断链误阻断底层表语义发布 | 巡检独立于 `publish-coordinator`，仅输出 Warning 不参与发布门禁（SC-03） |
