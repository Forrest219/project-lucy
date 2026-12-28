# REQ-0343 语义源单表故障隔离（坏表不影响同连接健康表）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0343` |
| 类型 | 事故修复 |
| 优先级 | `P0`（现网复发风险；不入既有核心分母；上线版本待定） |
| 阶段 | `S1`（与主 Spec 阶段同码；已落 Spec/Plan，待独立评审与终稿确权） |
| 目标版本 | `—`（上线版本待委托人后续裁定） |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。进入开发前须按 `DEVELOPMENT.md` 完成：独立评审、终稿确权与委托人明示开发授权；当前不得修改运行代码 |

## 来源与背景

- 任务：Lucy 治理/运维接入新表时，某一张语义源（manifest 条目或 per-table overlay）配置或编译失败，期望只影响该表；实际同连接 `starrocks-prd` 下全部表在 `lucy_query` / `lucy_read_source` 统一返回 `upstream_error`，持续约 14 分钟。
- 证据：2026-12-28 现场审计与配置审计显示，新表 `dwd.dwd_pulsar_maintenance_income_dtl` 进入 `ktx.yaml`/`dwd.yaml` 时故障、回退到 3 张表即恢复；导入指标生成的 `semantic-layer/starrocks-prd/dwd_pulsar_maintenance_income_dtl.yaml` 含 `grain: []`。用同版本 `@kaelio/ktx@0.16.0` 本地复现，单表 overlay 合并失败会抛出连接级加载错误，导致 `compileLocalSlQuery` 无法加载该连接任何 source。可推翻假设的对照：仅保留该源 manifest、不加载坏 overlay 时连接正常；把 overlay 的 grain 改为三列组合后恢复正常。
- 决定：继续（入池并起草 S1 方案）。本条以“单源故障隔离”为唯一核心目标；写前契约预检另案讨论，不替代运行期隔离。重新打开条件：若证据证明故障仅来自写入校验缺口且运行期可证明不存在单源拖垮整连接的路径，则缩小或关闭本条。

## 任务与依据

- 用户或 Agent 的任务、消费侧或治理侧、原本可达的主路径：治理方接入/维护语义源；问数方与治理方在同连接存在一张坏表时，仍可对健康表完成 `lucy_catalog`、`lucy_read_source`、`lucy_query` 及角色授权保存。
- 依据：[配对 Spec](../../specs/lucy-20261228-source-fault-isolation-spec.md) · [配对 Plan](../../plans/lucy-20261228-source-fault-isolation-plan.md)；复用 [REQ-0173](../../specs/lucy-20261202-runtime-work-deduplication-spec.md) SC-11“来源级冻结”模型（RWD-FUP-04 尚未排期），并参考 `RWD-FUP-02` 的 KTX 执行层一致性边界。
- 保留、推迟或舍弃的内容，批准记录或待裁定事项：上线版本待定；不重复实现 `P1-91` 已交付的 overlay 列表/删除 API；不修改 KTX 上游源码仓库（按 `ktx-and-semantic-layer.md` 走上游 PR 或镜像构建期补丁例外）；不新增 WebUI 导航。
- 可观察的改善、拒绝与合法路径验收：坏表只返回来源级错误并带可核对原因；同连接健康表保持可查；修复或删除坏文件后无需重启即可恢复（见 Spec `SC-01`–`SC-06`）。

## 期望方向（非实现承诺）

- 单 source 为最小故障域：配置加载、overlay 合并、source map/ACL 编译、语义查询编译与执行错误均不向外扩散为连接级不可用。
- 故障源可观测、可定位、可恢复；健康 source 的目录、读源、问数、授权路径不受影响。
- 写入前契约校验作为辅助防线，独立评估，不替代运行期隔离合同。

## 非目标与边界

- 不做“整个连接失败时的自动重试/自动重启”；不自动删除或改写存量坏文件。
- 不做跨连接高可用、集群级隔离或客户发布取证。
- 不把“拒绝坏表”当作唯一验收；必须同时验证健康表主路径仍可用（遵循“主路径可用性优先”）。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 配对 Spec：[lucy-20261228-source-fault-isolation-spec.md](../../specs/lucy-20261228-source-fault-isolation-spec.md)
- 配对 Plan：[lucy-20261228-source-fault-isolation-plan.md](../../plans/lucy-20261228-source-fault-isolation-plan.md)
- 相关既有合同：[REQ-0173 SC-11 / RWD-FUP-04](../../specs/lucy-20261202-runtime-work-deduplication-spec.md) · [RWD-FUP-02](../entries/REQ-0173-runtime-work-deduplication.md) · [P1-91 overlay 发布护栏](../../specs/lucy-20261125-overlay-publish-guard-spec.md) · [REQ-030-085 短名唯一性](../../specs/lucy-20261120-source-shortname-uniqueness-runtime-ack-spec.md)
