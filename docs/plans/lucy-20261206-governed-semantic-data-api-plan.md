# 受治理语义数据 API（Governed Semantic Data API）实施计划（0.45 草案）

| 元数据 | 内容 |
|---|---|
| 文档名称 | 受治理语义数据 API（Governed Semantic Data API）实施计划 |
| 文档类型 / 版本 | 实施 Plan／v0.2-draft |
| 撰写日期 / 目标版本 | 2026-12-06／Phase 1：`0.45.0`（W3 Stretch）· Phase 2：`0.50.0` |
| 稳定 ID | REQ-0198（[需求正文](../backlog/entries/REQ-0198-governed-semantic-data-api.md)） |
| 状态 | S1｜v0.2-draft 草案（与 Spec 同码镜像；已登记 REQ-0198 入常青需求池并对齐飞轮路线图 v0.2：Phase 1 为 0.45-W3 弹性目标，Phase 2 定档 0.50；未终稿确权，未获开发授权；≠ 功能合同收口；≠ UAT PASS；≠ 可上线） |
| 授权边界 | 仅作为 0.45 分阶段分工与前置依赖占位；**不授权改动任何运行代码**，不占用 0.40 五道闸研发带宽 |
| 验收 | 对齐配对 Spec §6 `SC-01`–`SC-08`（隔离 Docker 权限等价、原生 SQL 拒绝、`_meta` 契约、撤权屏障、过载隔离保护 MCP 主路径、OpenAPI 3.1 与 Python／Java 轻客户端冒烟）；S2 终稿确权时冻结具体性能阈值 |
| 配对 Spec | [Spec](../specs/lucy-20261206-governed-semantic-data-api-spec.md) |

## 目标

为 0.45 版本预留受治理语义数据 API 的落地骨架与分波分工：在 0.40 单机控制面／数据面隔离底座（REQ-0171）之上，以最小架构债务挂出与 MCP 平级的只读 REST 语义数据接口（Phase 1）及 MCP → Eval → Named Semantic Endpoint 固化闭环（Phase 2），同时确保零逆向升级、不改 KTX 上游、不拖垮 MCP 在线问数主路径。

## 开工前置

1. **0.40 核心底座就位**：REQ-0171（控制面／数据面隔离、Role 索引求值、SQLite WAL 权威存储、UDS 连续代次同步）及 0.40 五道闸完成。
2. **版本范围拉取**：已完成常青需求池 `REQ-0198` 挂号；待 `0.45` 开线且 `P1-0`～`P1-4` 主干收敛时拉入 `docs/releases/v0.45.0-scope.md`（Phase 1 弹性跟车；Phase 2 随 `0.50` 实施）。
3. **术语与契约冻结**：将新术语登记至 `webui/docs/00-product-terminology-standard.md`，冻结 Phase 1 OpenAPI 3.1 契约、配额阈值与 `SC-01`–`SC-08` 硬门槛。
4. **终稿确权与开发授权**：通过独立对抗评审完成 S2 终稿确权，并另获委托人明示开发授权后方可修改运行代码。

## 分波分工（0.45 → 0.50 跨期拆分）

- **0.45-W3（弹性 Stretch — Phase 1：受治理只读语义 API 基线）**：数据面挂载 `/api/v1/data/catalog`、`/api/v1/data/query`、`/api/v1/data/openapi.json`；接入独立并发/限流池、`channels` 显式授权、Shared Policy Runtime、`authorization-barrier`、`_meta` 信封与 `access_log` 通道归因；交付最小 Python／Java 轻客户端示例与隔离 Docker 冒烟（若 `0.45` 飞轮主干满载则无损顺延至 `0.50`）。
- **0.50（P2-0 — Phase 2：Named Semantic Endpoint 闭环）**：复用 `0.45 P1-1` 的 `CertifiedQueryContract`，在控制面建立固化端点版本管理（绑定 Canary 门禁），在数据面开放 `/api/v1/data/endpoints/:id/run`；若需 WebUI 入口，另补交互合同并走导航 IA 独立确认。

## 验收

- 自动化与隔离 Docker 验收逐条覆盖配对 Spec §6 `SC-01`–`SC-08`。
- `2C/2Gi` 隔离 Docker 下执行 Data API 超配额压测（触发 `429`），同步验证 MCP 主路径零非预期 `502/503` 与零非预期 SSE 断连。
- 正式立项后在测试台 `docs/qa/uat/INDEX.md` 登记独立 UAT 套件与 `e2e-ledger.md` 勾连。

## 浏览器验证

不适用：本 Plan（S1 草案／0.45 Phase 1）对应配对 Spec 的交互合同豁免，不改变任何用户可见 WebUI 表面，默认不做浏览器验证。

## 完成定义

- Wave 1 全部 `SC-01`–`SC-08` 在隔离 Docker 实机验证通过，且 Python／Java 轻客户端冒烟绿灯。
- 权限回归集与 MCP 主路径回归 100% 无退化。
- 本条功能合同收口不表示可上线。

## 风险

- **定位漂移风险**：若后续需求试图引入原生 SQL 透传、跨源 Join 或高并发 OLTP 缓存，会触发逆向升级；须以 Spec §1.3 四条硬边界拦截。
- **单机资源争用风险**：即使有独立并发池，Data API 与 MCP 仍共享单机 KTX 进程与源库连接；须在压测中实测并收紧默认并发与行上限，必要时关联 REQ-0139 多副本演进。
- **存量 Token 暴露面扩大风险**：必须坚持存量 MCP Token 默认仅允许 `mcp` 通道（`data_api` 显式 opt-in），防止无意间开放 REST 访问面。
