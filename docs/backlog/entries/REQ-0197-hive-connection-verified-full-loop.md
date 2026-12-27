# REQ-0197：Hive 数据连接管理面接入与 Docker 实机 `verified` 认证（冻结，暂不推进）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池概念／需求正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0197` |
| 类型 | `需求`（数据连接能力闭环与 `verified` 认证；原 0.40 波次 4 子项，承接 `REQ-0190` W4-4 与 L25-10 执行波，2026-12-08 移至 `v0.45.0`） |
| 优先级 | `P1`（冻结，暂不推进；原 `v0.45.0`，2026-12-27 委托人指示冻结） |
| 阶段 | `S3`（以配对 Spec 头部「阶段」为唯一事实源） |
| 目标版本 | `—` |
| 授权边界 | 2026-12-06 已获开发授权。2026-12-07 委托人批准本次代码提前合入，Docker 排练本轮停止。2026-12-08 委托人授权将本条目标版本移至 `v0.45.0` 上线，不再要求 `0.40` 上线及阻断 `0.40` 连接闸。2026-12-27 委托人指示冻结本条，暂不推进；已合入代码保留；测试台仍 `NOT RUN`；支持矩阵仍 `planned`。本条不是 `S5.defer` 归档。重启须委托人重新明示。 |

## 来源与背景

- 提出日期／来源：2026-12-06／承接总册 `REQ-0190`（W4-4）与 0.40 核心方向 v0.3 连接闸要求，在既有 Hive 编译侧 Spec（V01／V02／V06）与问数执行波 Spec（`lucy-20261030-hive-query-execution-spec.md` Wave A，HQ-01–HQ-18 合成夹具）已收口的基础上，补齐管理面接入与真实隔离 Docker HiveServer2 实机证据，将 Hive 由 `planned` 晋级 `verified`。
- 当前代码与矩阵探查：
  - 服务端已有 `webui/server/hive/*`（配置、编译桥、AST 检查、行策略、分区画像、分区谓词门禁、JDBC worker、MCP 分流与 `proxy-hook.ts`）与管理路由 `webui/server/admin/routes/hive.ts`，配置独立存于 `webui/config/hive-connections.yaml`（不污染 `ktx.yaml`，编译进程零 HS2 凭据）。
  - 当前管理面、MCP 接线与隔离夹具脚本已合入 `lucy-v0.40`。真实栈证据与正式 UAT 待补，测试台 `NOT RUN`，支持矩阵 `planned`。
- 2026-12-27 现行跟进：委托人指示冻结本 Spec，暂不推进。阶段仍为 `S3`。已合入代码保留。不改测试台判定，不晋级支持矩阵，不新开运行代码改动。

## 期望方向（非实现承诺）

- 不回开编译侧（V01／V02／V06）与 Wave A（HQ-01–HQ-18）已收口出口；在既有 `hive-connections.yaml` 与 `webui/server/hive/*` 架构上补齐 `/connections` 管理面新建／编辑／连通测试与分区画像采集展示。
- 搭建隔离 Docker HiveServer2 冻结样本夹具（至少 1 张二级分区表 `orders_part(dt, region)` 与 1 张非分区表 `people_dim`）与可复跑脚本 `npm run smoke:p0:hive-demo`。
- 在真实 HS2 实机上验证分区画像三态、分区谓词门禁（按 Spec SC-07 验证精确拒绝码与零执行；有界等值与前缀放行）、ACL／行策略、类型保真与前台浏览器验收，使 Hive 在 `database-support-matrix.md` 由 `planned` 晋级 `verified`。
- 2026-12-27 起上述推进暂停，待委托人重新明示后再排。

## 受影响画像

- `P1·问数面 ↑／P1·报告面 ＝`、`P2·语义口径面 ↑／P2·权限授权面 ↑`、`P3·交付运维面 ↑／P3·运行观察面 ＝`、`P4·口径质量面 ↑／P4·业务结果面 ＝`（详见配对 Spec「受影响画像」）。

## 非目标与边界

- 不修改 `@kaelio/ktx` 上游源码，不把 Hive 配置混入 `ktx.yaml`，不向 0.40 基础镜像引入 JRE。
- 不经 Doris／SelectDB／Trino 冒充 Hive 直连。
- 不开放 Hive DML／DDL、`ADD JAR`、`SET`、`USE`、自定义 JDBC URL／JAR 或跨连接联邦。
- 不在 0.40 要求客户特定 Kerberos／Knox 生产现场认证矩阵（归独立发布取证 `HIV25`）。
- 本条目不构成开发授权。
- 2026-12-27 冻结不是验收通过，也不是结案不做。

## 关联

- Spec：[docs/specs/lucy-20261206-hive-connection-verified-full-loop-spec.md](../../specs/lucy-20261206-hive-connection-verified-full-loop-spec.md)（`S3｜v1.5`，冻结，暂不推进）
- 交叉审阅：[docs/reviews/2026-12-06-req0197-hive-connection-cross-review.md](../../reviews/2026-12-06-req0197-hive-connection-cross-review.md)
- Plan：[docs/plans/lucy-20261206-hive-connection-verified-full-loop-plan.md](../../plans/lucy-20261206-hive-connection-verified-full-loop-plan.md)（`S3｜v1.5`）
- UAT：[UAT-SUITE-HIVE-CONNECTION-VERIFIED-FULL-LOOP](../../qa/uat/suites/hive-connection-verified-full-loop/suite.md)（`NOT RUN`）
- 上游已收口 Spec：[Hive 问数执行侧 Spec](../../specs/lucy-20261030-hive-query-execution-spec.md) · [Hive 直连编译侧 Spec](../../specs/lucy-20261025-v0p25-hive-direct-connection-spec.md)
- 原伞形总册：[REQ-0190](REQ-0190-data-connections-verified-support.md)
- 发版范围：原挂 [v0.45.0-scope.md](../../releases/v0.45.0-scope.md)（2026-12-27 冻结解绑；原 [v0.40.0-scope.md](../../releases/v0.40.0-scope.md)）
- 常青需求池：[../README.md](../README.md)
