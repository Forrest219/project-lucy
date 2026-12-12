# Lucy v0.42 指标断链巡检与 MCP 旁路只读接入 Plan（Spec 03）

| 元数据 | 内容 |
|---|---|
| 文档类型 | Plan（v0.42 指标清单套件 3/4） |
| 稳定 ID | REQ-0242 |
| 版本 | v0.3-draft |
| 撰写日期 | 2026-12-11（2026-12-12 增补 v0.42.0 去代号抢救步骤） |
| 目标版本 | v0.42.0 |
| 去代号止血计划版本 | v0.42.0（联动 [REQ-0260](../specs/lucy-20261212-codename-stop-bleeding-spec.md)） |
| 基于材料 | [Spec 03](../specs/lucy-20261211-metric-binding-mcp-spec.md) v0.4-draft · [需求正文](../backlog/entries/REQ-0242-metric-semantic-binding-and-mcp.md) |
| 状态 | S4.2｜实测失败返工；开关开启且无已认证目录时工具隐藏但 search 直调仍返回 200，实际 Claude Code 客户端读取断链指标后仍据失效绑定发起查询；500指标／2000源表巡检已完成冷／暖／失效各20样本，p95为847.5／63.2／308.5ms，冷读与失效重算未过150ms门槛；见[Docker UAT 跑次](../qa/uat/suites/metric-catalog/runs/2026-12-12-codex-claudecode-docker/report.md)；2026-12-12 增补 v0.42.0 工具名去代号抢救设计（SC-14 待随返工实施复验） |
| 授权边界 | 委托人于 2026-12-11 批准在独立开发分支 `feat/v0.50-metric-catalog` 实施 Wave 2，禁止合入 `lucy-v0.41`；2026-12-12 批准 v0.42.0 去代号抢救方案并授权更新套件文档（本次不直接改运行代码）；不改 `lucy_query` 执行引擎与 KTX 上游源码，不阻断 `semantic-layer/` 发布 |
| 验收 | Spec 03 SC-01–SC-14（巡检单测＋MCP Proxy 开关/ACL/预算/主路径/去代号规范名与兼容别名集成测试＋门禁） |
| 本次优化计划版本 | v0.45.0（仅后继职责分授增量） |
| 本次优化批次 | P0 关联基线；增量以 REQ-0253 为准 |


## v0.45 职责分授后继合同（2026-12-12）

本条 `v0.42.0` 基础范围、原授权及 MC-G 差异编号保留；当前 S4.2 实测返工状态以头部与 Docker 跑次为准。本次仅添加 v0.45.0 计划标签；未来按职责授权的指标读取、普通维护、绑定及认证／废弃／删除，统一由 [REQ-0253 Spec](../specs/lucy-20261212-delegated-metric-maintenance-spec.md) 与 [Plan](../plans/lucy-20261212-delegated-metric-maintenance-plan.md) 承接。0241 基线的 Admin-only 写接口表不是未来职责分授规则，亦未被本次直接改变运行权限。0242 原 MCP 发现仍遵守 Agent 同源 ACL，不用 WebUI 账号职责替代。

后继实现须先补齐本条原存储一致性、字段往返及巡检等相关 MC-G 差异；不得把当前多文件逐次替换当作已实现事务，或用新职责需求替代旧差异收口。后继读投影、跨域移动、预演／幂等／中断恢复的增量验收以 0253 的 SC 为准；基线原 SC 与已有证据不重编号。本段仅登记 v0.45 后继合同，不实施该增量或其 UAT；不替代本条 v0.42 当前跑次。

## 0.42 范围与证据边界（2026-12-12）

- 委托人于 2026-12-12 将 REQ-0240、REQ-0241、REQ-0242 纳入 `v0.42.0`。保留原文件身份与 2026-12-11 独立分支授权历史；REQ-0243 仍为 `v0.50.0` 的 S1 草案，不随本批开发。
- 本次将 `origin/feat/v0.50-metric-catalog`（核对提交 `4405f686`）既有文档导回 `lucy-v0.42`，只对齐范围与合同。实现提交 `817ff773`（Wave 1）、`8b0917d4`（Wave 2）在前序文档导回时仍独立；本轮已将基础代码合入 `lucy-v0.42`，保留后续合同差异与未验收事实。
- 文档导回时的 S3／`NOT RUN` 是历史快照，已由本轮 Docker 实测取代，不得当作现值；分支既有单测与静态门禁仍不替代 UAT。当前 S4.2 与未完成矩阵见[Docker UAT 跑次](../qa/uat/suites/metric-catalog/runs/2026-12-12-codex-claudecode-docker/report.md)。
- 测试关联：[套件](../qa/uat/suites/metric-catalog/suite.md) · [用例](../qa/uat/suites/metric-catalog/cases.md) · [夹具](../qa/uat/suites/metric-catalog/fixtures.md)。SC 编号按对应 Spec 分别解释，不跨 Spec 合并为同一编号。
- 共享差异编号与完整性结论见 [2026-12-12 套件完整性审查](../reviews/2026-12-12-metric-spec-suite-completeness-review.md)；`MC-Gxx` 在三份 Spec／Plan 与测试台间共用，不另派同义编号。

## 0.42 代码合流历史（2026-12-12）

基础代码合入 `lucy-v0.42` 时的 S3、原生 Excel 待补及 Mac 锁屏阻塞只描述早期合流历史，已被后续实现与本轮 Docker 前台跑次取代，不得当作现值；原授权、源分支与工程检查见[合流记录](../reviews/2026-12-12-metric-v042-merge-record.md)。当前阶段与实测差异见头部及[Docker UAT 跑次](../qa/uat/suites/metric-catalog/runs/2026-12-12-codex-claudecode-docker/report.md)。

## 本轮 Docker UAT 进展（2026-12-12）

真实 Public MCP 已覆盖同源 ACL 与纯文字业务投影正负控；但开关开启且没有已认证目录时，工具虽从列表隐藏，`lucy_metric_search` 直调仍返回 200。实际 Claude Code 客户端读取断链指标后仍发出失效绑定查询，违反 O2＝A／SC-13。上述实测失败使阶段进入 S4.2；500指标／2000源表局部巡检冷／暖／失效各20样本已完成，p95为847.5／63.2／308.5ms，冷／失效未过150ms门槛，MIP 与完整矩阵另见跑次。证据与测试判定见[本轮跑次](../qa/uat/suites/metric-catalog/runs/2026-12-12-codex-claudecode-docker/report.md)；未收口。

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
| 2 | 在 MCP Proxy 实现规范名 `metric_search` 与 `metric_get`（`tools/list` 唯一暴露名），同时保留 `lucy_metric_search`／`lucy_metric_read` 为 `tools/call` 兼容别名（共享 Feature Flag＋非空认证目录双门禁、确定性打分排序、仅 `certified`、既有 `acl.canReadSource` 裁剪、无侧信道错误、轻元数据预算单次计费） | `webui/server/proxy/metric-tools.ts`、`webui/server/proxy/` 路由接线 | Proxy 单测与集成测试：SC-05–SC-09、SC-11、SC-14 |
| 3 | 在 `data-qa-instructions.md` 追加可选补充指引（仅引用规范名 `metric_search`／`metric_get`，遵循 `[C1a]/[C1b]/[C4]`，严禁强制前置调用） | `webui/config/data-qa-instructions.md` | Proxy 集成测试：SC-10（直走主路径 100% 畅通）、SC-14 |
| 4 | 补录术语标准，运行静态门禁与全量 Proxy 回归 | `webui/docs/00-product-terminology-standard.md` | `npm run typecheck`、`npm run lint:terminology`、`npm run lint:spec-docs`、Proxy 回归全绿 |

## 浏览器验证

- 路由：/metrics
- 视口：1920×1080
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9
- 证据：未执行

## 本轮前台局部证据与完整合同槽说明

上方机器可解析的“证据：未执行”仅指完整 E1–E9 合同矩阵尚未执行齐全，不表示本轮无浏览器跑次。真实 Docker 前台已执行局部路径，原生 XLSX／CSV 各100行导入成功，分列计时及未完成项见[本轮跑次](../qa/uat/suites/metric-catalog/runs/2026-12-12-codex-claudecode-docker/report.md)；不将局部成功填成完整矩阵通过。

## 合同差异与本轮实测

- `MC-G02`：与 Spec 01 联动保留格式/类型字段，`lucy_metric_read` 完整返回 `format`。
- `MC-G05`：同源交叉授权正负控与未绑表业务白名单已在真实 MCP 执行；完整结果见跑次，不沿用早期笛卡尔授权风险描述替代当前证据。
- `MC-G06`：已补独立健康不可用提示；健康失败／延迟／重试与合法维护路径仍须完整前台复验。
- `MC-G07`：健康提示交互合同 Q1–Q6 文档审查保留；FF=1 无已认证目录时 search 直调仍返回200，实际 Claude Code 客户端断链后仍尝试失效绑定查询，已进入实测返工。500指标／2000源表巡检已完成冷／暖／失效各20样本，p95为847.5／63.2／308.5ms，冷读与失效重算未过150ms门槛；lean、scale局部臂、前台与API计时分别记录。
- O1/O2 于 2026-12-12 均明确裁定 A：已认证问答角色可读已认证未绑表纯文字指标；断链指标先通过同源 ACL，再返回口径和断链标记，禁止自动查数。按 SC-09／SC-13 验证，不回填为 12-11 历史批准。

## 验收

以 Spec 03 SC-01–SC-13 为准：
- 静态巡检规则与非阻断性由后端单测与集成测试验证（SC-01–SC-04）。
- MCP Feature Flag、ACL 无侧信道、轻元数据预算桶与 `[C4]` 主路径回归由 Docker lean 夹具上的 Proxy 自动化集成测试验证，关闭开关以同一 v0.42 候选的既有 MCP 主路径为对照（SC-05–SC-11）。

## 完成定义

- O1/O2 已明确裁定；健康提示交互文档审查已完成，仍须按真实验收记录核对 MC-G02／MC-G05–G07；本轮已有实测失败，当前阶段 S4.2，完整判定与未完成项见[本轮跑次](../qa/uat/suites/metric-catalog/runs/2026-12-12-codex-claudecode-docker/report.md)。

- 静态巡检与 MCP 旁路只读工具全部落地，SC-01–SC-13 全绿。
- `LUCY_METRICS_MCP_ENABLED=0` 基线回归 100% 通过，`LUCY_METRICS_MCP_ENABLED=1` 权限裁剪与同义词命中验证通过。
- 形成收口记录后方可推进 S5；本条收口不表示可上线。

## 风险

| 风险 | 缓解措施 |
|---|---|
| `lucy_metric_read` 泄露无权限表名或表达式（侧信道） | 未授权与不存在统一返回 `metric_not_found`，严禁回显源表/SQL；专设 ACL 负向单测（SC-08） |
| 新增工具影响既有 MCP 工具面或消耗重查询预算 | 默认 `LUCY_METRICS_MCP_ENABLED=0` 关闭，开启时归入轻元数据预算桶且 `data-qa-instructions.md` 明确可选（SC-05、SC-10、SC-11） |
| 指标断链误阻断底层表语义发布 | 巡检独立于 `publish-coordinator`，仅输出 Warning 不参与发布门禁（SC-03） |
