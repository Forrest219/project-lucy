# UAT-SUITE-REQ0367-SCALABLE-RUNTIME-TOPOLOGY — 可扩展运行时拓扑与进程角色架构

| 字段 | 值 |
|---|---|
| Suite ID / 版本 | `UAT-SUITE-REQ0367-SCALABLE-RUNTIME-TOPOLOGY` / v0.1-draft |
| 关联需求 | [REQ-0367](../../../../backlog/entries/REQ-0367-scalable-runtime-topology-architecture.md) · [Spec](../../../../specs/lucy-20261230-scalable-runtime-topology-spec.md) · [Plan](../../../../plans/lucy-20261230-scalable-runtime-topology-plan.md) |
| 当前状态 | **NOT RUN**（S1，套件起草完成，待 S2 终审与 S3 开发授权，无运行证据） |
| 用例与环境 | [用例](cases.md) · [测试台](../../INDEX.md) |
| 验收面 | MCP、API、Docker Compose 多节点拓扑，strict，MIP linked |

## 准入与退出

本套件当前仅定义验收契约，执行前须先完成 S2 终稿确权、对应波次（Wave 0–3）的 S3 开发授权及镜像构建。

- **夹具档位**：默认隔离 Docker Compose `lean`（T1 单容器 `2C/4Gi` 对照组 + T2/T3 多容器拓扑组：Nginx `gateway` + `control` + 2×`query` + 2×`worker` + PostgreSQL + MinIO）。不将万表 `target-10k` 列为本套件必做出口。
- **分波退出**：
  - Wave 0 退出：`RT-R0`、`RT-01`–`RT-03` 全 PASS；
  - Wave 1 退出：`RT-04`–`RT-06` 全 PASS；
  - Wave 2 退出：`RT-07`–`RT-13` 全 PASS；
  - Wave 3 退出：`RT-14` 及 MIP linked 性能对照全 PASS。
- **清场纪律**：每次跑次结束后必须执行 `docker compose ... down`，不留 Exited 容器或悬空网络。

## 性能与证据

关联 [UAT-MIP](../mcp-inquiry-performance/suite.md) 适用场景，对比同一 `lean` 数据夹具下 T1 单机与 T2/T3 多角色（含 `worker` 满载干扰）的 MCP 问数 RTT、错误率与资源释放。每轮跑次须保留候选提交 SHA、镜像摘要、Compose 拓扑快照、脱敏请求/回执日志及进程连续性检查；禁止保存凭据或原始业务行。
