# REQ-0149／REQ-0208 开发授权申请

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0149／REQ-0208 开发授权申请 |
| 文档类型 | Review（授权申请，待委托人明示） |
| 版本 | v1.1 |
| 日期 | 2026-12-11 |
| 申请人 | KSXC CLI |
| 委托人 | xingchen |
| 依据 | [终稿确权评审记录](2026-12-11-req0149-req0208-final-review.md) · [REQ-0149 Spec v0.4-draft](../specs/lucy-20261211-semantic-execution-gate-escape-and-manifest-boundary-spec.md) · [REQ-0208 Spec v0.4-draft](../specs/lucy-20261211-large-table-query-guard-and-source-isolation-spec.md) |
| 当前阶段 | 两条均为 **S1｜v0.4-draft 草案；终稿待确权；未获开发授权** |
| 申请目标 | **S1 → S2（终稿确权）→ S3（开发授权已获得）** |

## 1. 申请事项

请委托人针对本批两个 P0 分别给出两项明示：

1. **终稿确权（S1 → S2）**：确认 v0.4-draft 的 Spec／Plan 为定稿，评审发现 R1–R14（含第 2 轮 N1–N7）的处置可接受。
2. **开发授权（S2 → S3）**：授权按 v0.4-draft 的 Plan 修改运行代码，并执行隔离 Docker `lean` 的 Day-0 验证。

可直接回复（示例）：

> 确认 REQ-0149、REQ-0208 的 v0.4-draft 定稿；授权开发，按 Plan 落地并跑 UAT Day-0。

未收到上述明示前，两条保持 `S1`，不得修改运行代码。

## 2. 授权范围

| 需求 | 允许改动 | 明确不包含 |
|---|---|---|
| `REQ-0149` | 语义发布前 Manifest 字段校验（顶层＋`tables[*]`）；`GET /api/admin/semantic-execution/status` 只读诊断；reload verified 联动重核；`POST /api/admin/semantic-execution/recover` 受控逃生（Owner）；相关单测／集成测试与 UAT 套件执行 | 修改 KTX 源码；修改发布权威链 `serving-generation.json`（REQ-0225）；修改 `ops-evidence` 就绪态（REQ-0235）；WebUI 新页面／导航 IA；历史 Manifest 自动迁移 |
| `REQ-0208` | `ktx.yaml` 连接级 `query_guard`（连接默认＋源级覆写）；`lucy_query` 前置护栏与 `warn` 提示；`lucy_read_source` 透出 `queryGuard`；复用 `McpExecutionCapacity` 增加 `mcp_capacity.max_inflight` 覆写；新增有界连接熔断器；相关单测／集成测试与 UAT 套件执行 | 第二套连接舱壁／环境变量／客户端错误码；修改 KTX 源码；语义 overlay 顶层 schema 变更；WebUI 新页面／导航 IA；跨副本或分布式熔断 |

## 3. 实施与验证边界

- 环境：本机 Docker `lean` 栈；`REQ-0208` 需要双数据源（慢源 A／健康源 B）夹具，允许小批量专属夹具测后清理。
- 验证顺序：**Day-0 优先**（5–10 分钟、核心断言、真实入口），通过后再排长周期；不得先开长时间高压。
- 浏览器：两条均无 WebUI 必做面；若实施中新增 WebUI 可见面，须另获导航 IA 与浏览器＋计时验证要求。
- UAT：套件已登记为 `NOT RUN`；开发落地后必须在套件 `runs/` 落盘证据，再更新 INDEX。UAT 通过前不得写 `S5`。
- 证据等级：本机自动化＋CI 为准；客户现场证据归发布取证，不作为功能合同收口前置。

## 4. 与 REQ-0247 的关系

`REQ-0247`（KTX `__probe__` 泄漏）并行做现场取证，不占本批 Spec 槽位、不阻塞 `REQ-0149`／`REQ-0208` 的确权与授权。取证入口：[REQ-0247 现场取证 Runbook](../runbooks/req-0247-ktx-probe-leak-forensics.md)。

## 5. 授权记录（待填写）

| 需求 | 终稿确权原文 | 开发授权原文 | 日期 | 记录人 |
|---|---|---|---|---|
| `REQ-0149` | 待委托人填写 | 待委托人填写 | 待定 | 待定 |
| `REQ-0208` | 待委托人填写 | 待委托人填写 | 待定 | 待定 |

## 6. 声明

- 本申请不是授权本身；未获委托人明示前，两条不得进入 `S3`。
- 开发授权 ≠ 功能合同收口 ≠ UAT PASS ≠ 可上线。
