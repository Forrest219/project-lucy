# Hive 明细三表模拟复测 · 2026-12-14

**专项结论为 FAIL。** 原版可以在治理正确、凭据配置匹配的条件下返回原始行。来源粒度、校验入口、发布提示和执行归因仍有缺口。未升级客户，未测试修复候选，未证明现场间歇故障的根因。

## 单独改变粒度声明

独立对照从首次启动起使用同一文件凭据。初始 baseline_missing 时三次明细均未执行。第 1 代 proven 后，在 hive-jd 的 2026-11-03 分区只取 dt，limit 5，无度量。

| 来源 | 初始展示列数 | 无声明 | 维护包发布后 | 分区 COUNT 前后 |
|---|---:|---|---|---|
| app_user_tail_behavior_i_d | 15 | row_identity_unproven | 4 列声明，返回 5 行 | 614 → 614 |
| app_user_tail_dau_new_i_d | 9 | row_identity_unproven | 4 列声明，返回 5 行 | 1706 → 1706 |
| hive-1 的 rpt_app_basic_1d_d | 2 | 已声明，返回 5 行 | 保持 5 行 | 12 → 12 |

第三张表按 stat_date 过滤，默认库仍为 hive.dw，表在 rpt。对照见[声明前](evidence/clean-before.log)、[声明后](evidence/clean-after.log)、[发布时序](evidence/clean-publish.log)。粒度声明仅用于此合成样本。保留无身份时的保护，来源应说明全列推导。计数不能替代行身份验证。

两张表 PUT dryRun 生成合并文件，普通校验均报 OVERLAY_MISSING_TABLE，单表维护包成功，覆盖文件仅含 name、grain。无效列试验得到 valid=true 并提示 QUERY_BIND_REF_UNKNOWN，未发布错误配置。维护包重建期间看到 run_sync_index，未触发额外同步，两次均自行转为 published / proven。区分发布中和终态失效，不能看到 unavailable 就重复同步。

## 排除模拟环境干扰

主实例使用内联测试凭据时，计数可用，三个来源明细均不可用，诊断组 12 次路由和编译通过后捕获异常。读取器要求文件引用。保持账号、声明、分区与镜像不变，切换文件引用、重启并重新同步后预览恢复。此配置差异能产生相同的错误文案，无法解释同一现场请求时成时败。对照实例独立排除了该差异。

正常矩阵运行时，应用仅挂载数据卷。三会话共用本地 interactive 身份，每个会话串行交错 10 轮。全列代表投影宽度，非全量分页。核对返回列序、数量、原始适配器、值与重复次数不超过合成 ORC 真值。TBL-001 全列 100 行预览保留了 NULL。明细样本见[串行记录](evidence/sample.log)和[分组统计](evidence/stats.json)。

环境为单机 OrbStack，amd64 镜像运行于 arm64 主机，KTX 0.16.0。模拟账号只有目标三表，未复刻客户身份、策略、集群时延和并发。独立对照后段与矩阵共享数据库和宿主机，耗时只用于本轮观察。三表 2332 行逐值多重集校验通过，含次日空分区抽查。[物理回读](evidence/verified.json)与[环境差异](evidence/setup.md)。既有 17 来源基线、原 47+20、版本门禁和跨机恢复结论不变。

## 正常组与故障组

三个会话 270 次均通过，P50 5.39 秒，P95 7.74 秒，最大 9.37 秒。现场间歇性异常在本机正常组未自然复现。故障组使用单独的只读测试挂载，不能计入原版成功率。握手停顿、读取停顿、结果列数错误、模拟发布视图失效和读取中断全部出现同一条执行不可用提示，无部分结果，解除后五次原请求都恢复 5 行。受控审计均归入 upstream_failed，追踪阶段为 upstream_error。[实验回执](evidence/fault-results.log) · [阶段证据](evidence/fault-stages.log) · [审计](evidence/audit-fault.json)

[单次追踪核对](evidence/trace.log)确认错误文本未展示编号，结构化 result.data.recovery.traceId 匹配本机审计 391。已有 executing / failed 与 retry_same_request，缺少受控失败阶段。延长超时无法解决列数、配置和视图错误。

## 字段可见性

隐藏已声明的 app_version 被发布门禁拦截，符合预期。将非粒度列 start_pv 隐藏后，解释和实查正确拒绝该列，合法 dt 与另一张表仍返回 5 行。但是在发布完成后重新连接，lucy_read_source 对目标表两次返回 field_exposure_unavailable，另一张表正常。恢复字段后目标表说明两次可读。[权限对照](evidence/visibility2.log) · [独立复验](evidence/discover.log)

下一轮应验证隐藏字段及其引用不外泄，同时保留可见来源说明。补充粒度出处、维护包引导和发布中等待，按阶段记录脱敏诊断。候选须复用本套输入，独立验证修复，不将模拟故障当成生产根因。

## 延迟实验复核

首次使用驱动 pause 模拟 1.5 秒等待，实际触发 12 秒截止，记录为注入偏差，未归因产品。改为暂停底层响应流，1535 ms 恢复、1536 ms 读完，前后两次正常请求与本次延迟请求都返回 5 行。[复测](evidence/socket.log) · [阶段耗时](evidence/socket-stages.log)。本轮未对现场上游增加任何负载。


## 证据位置

坚果云 lucy-uat-mj 的 50-runs/20261214-hive-detail-projection-516be9f8-r1 保存不可变回执，manifest SHA256 为 `c536691dc9be3d60f3660dab76803c5b8b40bbef3fa814ec90ca2dc2b9908256`。本目录为产品侧脱敏副本。参见[逐臂结论](receipt.json)、[清理回执](teardown.md)和[现场抽查](../2026-12-14-hive-detail-projection/report.md)。
