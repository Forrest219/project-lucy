# REQ-0173 · Lucy 运行路径的重复计算与读取治理

| 元数据 | 内容 |
|---|---|
| 稳定 ID | REQ-0173 |
| 类型 | 性能优化 |
| 优先级 | P1（不入既有核心分母） |
| 目标版本 | v0.40.0 |
| 阶段事实源 | 配对 Spec 头部「阶段／状态」 |

0.40 全库排查在问数护栏、语义依赖、MCP 目录描述索引和启用表页面确认了重复工作。外部目录、使用概况完整明细和 Ops 批处理列入第二批，使用各自的规模夹具及功能对照。七条路径及局部并压由本项独立判定。最终候选的共用证据可与 REQ-0171／0172 关联。

**范围确认（2026-12-06）**：Ops 提交窗（`lucy_ops_connection_tables`／`ops-ktx-batch`／`ops-source-batch` 在 `withKtxYamlWriteLock` 内写 `ktx.yaml` → 目录重载 → 策略提交）在 `target-3m` 2C/4Gi 把控制面 RSS 冲越 640 MiB 并触发 `rss-replace`（[RWD-403 跑次](../../qa/uat/suites/runtime-work-deduplication/runs/2026-12-06-gday0-rwd-403/report.md)），并入本项「Ops 批处理」去重范围，由 REQ-0171 Plan v1.1 Wave 4 前置落地并在 RWD-D0 复验。同窗数据面 403 归 REQ-0171 D171-02。

## 事故与跟进登记（2026-12-09，先登记再修）

| 编号 | 事项 | 来源证据 | 去向 |
|---|---|---|---|
| RWD-INC-01 | `77b8f868` 让 `loadSourceMapSnapshot({ fresh: true })` 在 Manifest 树 size／mtimeMs 指纹不变时复用常驻来源映射，违反 Spec「mtime 不能作权威」；同长度改写并拨回 mtime 后鉴权仍按旧映射 | [错题](../../lessons/2026-12-09-source-map-size-mtime-reuse.md)；Spec 修订记录 2026-12-09 | 已修：委托人 2026-12-09 授权事故修复（D1），`6d4df3de` 回退复用分支、保留流式摘要并补反例回归；本机 OrbStack 重建后 Day-0 授权写必做子集与纯 MCP 主路径通过（MCP 兼容套件 NOT RUN） |
| RWD-FUP-01 | `webui/server/admin/enabled-tables.ts:477-493` 的 `schemaDirDigest` 同样按 `name:mtimeMs:size` 判定是否复用扫描目录（60 秒 TTL），与 RWD-INC-01 同类，影响有上限 | 同上错题「未开」项 | 随 W1a（Spec SC-11 目录有效性，[统一架构合同](../../roadmap/lucy-20261209-governance-plane-unified-architecture.md) §10）实施；开发授权以 Spec 状态行为准。`0c642a36` 改按 `metaSignature`（size、mtimeMs、ino、ctimeMs）判定，补同长度改写还原 mtime 与同名删除重建两例回归 |
| RWD-FUP-02 | KTX 读取项目根同级镜像；`webui/server/content-mirror.ts:76` 按 `size + mtime` 跳过复制，`webui/server/admin/mcp-runtime-reload.ts:821` 的重载回执只核对 `ktx.yaml` 与连接，Lucy 已激活新 Manifest 时 KTX 仍可能按旧字节执行到下一次同步（与 HEAD 同等滞后） | Codex X-11 冻结稿 r7 B1、r8 B1／B2 | 委托人 2026-12-09 裁定：X-11 只管 Lucy 同进程出口，本项不在 W1a；未排期 |
| RWD-FUP-03 | Spec SC-09 写路径：整份访问配置全量处理 ≤ 2（适配层 `split-wal-write-runtime.ts:262,571`、`wal-write-service.ts:341,373` 仍各自渲染），及 `revoked_tokens` 单次读取行数有界 | Codex W1a 代码审查 CR2 B3／B4 | 委托人 2026-12-09 裁定：W1a 只交付 SC-09 读路径分项，本项判定记 `BLOCKED`；未排期 |
| RWD-FUP-04 | Spec SC-11 目录冻结（Plan T14a 已提交目录索引、T14b 同进程消费出口）：同进程目录读取方面广（约 60 个服务端模块引用 `_schema`、约 50 个读取 `ktx.yaml`），Codex 文档终审 19 轮未收敛于逐一列举 | W1a X-11 文档终审 r1–r19（过程材料在 `inbox/`） | 委托人 2026-12-09 裁定：移出 W1a，另起波次；门禁按机制判定（显式权威入口清单＋导入闭包测试），r19 未闭合四项作为输入（见 Plan「X-11 控制面冻结」）；未排期 |

[Spec](../../specs/lucy-20261202-runtime-work-deduplication-spec.md) · [Plan](../../plans/lucy-20261202-runtime-work-deduplication-plan.md) · [UAT](../../qa/uat/suites/runtime-work-deduplication/suite.md) · [执行用例](../../qa/uat/suites/runtime-work-deduplication/cases.md) · [常青需求池](../README.md)
