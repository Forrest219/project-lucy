# REQ-0212：纯明细查询依赖「同步索引并生效」——用户未点击时的主路径可用性缺口（挂 REQ-0183）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0212` |
| 类型 | `事故修复`（主路径可用性缺口，任一引擎） |
| 优先级 | `P1`（不入既有核心分母） |
| 阶段 | `S4.1`（开发授权已获得） |
| 目标版本 | [v0.42.3](../../releases/v0.42.3-scope.md) |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。本次已授权开发及 UAT，未授权上线 |

## 来源与背景

- 提出日期 / 来源：2026-12-06，REQ-0191 UAT r3 Finding 2 的根因诊断（[诊断报告](../../qa/uat/suites/sqlite-connection-full-loop/runs/2026-12-06-finding2-diagnosis.md)）。委托人同日裁定：Finding 2 重新归类为既有设计，并登记本条跟踪主路径可用性。
- 现象：用户在 WebUI 读取表结构、确认 Manifest、启用表之后，若没有点击「同步索引并生效」，不含 `measures` 的纯明细（detail-mode）`lucy_query` 会返回 `field_exposure_unavailable`；带 `measures` 的查询不受影响。拒绝本身是 [REQ-0183](../../specs/lucy-20261204-mcp-detail-grain-and-filter-ref-honesty-spec.md) D-G1 的既有契约（磁盘新 overlay 不能冒充已生效目录），不得放宽。
- 第一性原理核对：合法用户完成接入流程后，主路径（问数）不应因漏点一个后置按钮而无提示地受阻。

## 期望方向（非实现承诺）

- 在接入流程末端或启用表保存成功后提示「需同步索引并生效」，或在拒绝返回里给出明确的恢复指引；是否自动触发同步索引另行评审。
- 验收须同时覆盖「契约生效（未同步时仍拒绝）」与「合法用户可用（按提示完成后纯明细可答）」。

## 非目标与边界

- 不放宽 `field_exposure_unavailable` 的拒绝语义，不改 ACL、字段暴露或行策略。

## 2026-12-09 补充证据与范围（现场转述 `v0.40.0` 单进程）

- 来源：[现场报告交叉验证记录](../../reviews/2026-12-09-hive-partition-detail-field-investigation.md)。据客户转述（版本与单进程未获原始证据）`v0.40.0` 单进程实例上，所有连接的无度量明细同时报 `field_exposure_unavailable`，度量查询正常，与本条现象同类。lab 中令基线所指发布的 `semanticExecutionStatus` 未确认可复现完全一致的报错，`POST /api/semantic-assets/reindex` 后立即恢复。客户现场的真实成因待其回报：基线 `releaseId`、对应发布记录的状态字段、`serving-generation.json` 的代次与准入模式、执行门禁等完整读数（清单见底稿 §5 第 1 项）。
- 并入的范围（均**不放宽拒绝语义**）：
  1. **拒绝原因码可见**：在拒绝响应的 `data` 中返回已脱敏的具体原因码（不含路径、不含内部标识），使现场能区分「未同步索引」「恢复未关闭」「激活或执行未确认」「服务代次不一致」等情形。
  2. **诊断不误读**：`lucy_explain_query` 自 REQ-0183 D-G6 起与执行共用同一规划器，会返回顶层 `allowed:true` 与内嵌 `detailPlanning.available:false`，并带同样笼统的 `detail_reason`。改进方向是让该处也带上述脱敏原因码，并降低顶层 `allowed:true` 被误读为「明细可成交」的风险；不改变规划与拒绝本身。
  3. **运行时状态可见**：提出需求，即 `runtime-status` 应能体现发布权威判定结果，避免「全绿但明细全拒」。**该公共载体的主责归属由 [REQ-0209](REQ-0209-service-level-observability.md) 裁定**，本条不预先占有。
- 委托人 2026-12-09 裁定：「发布状态未确认」类拒绝**维持 REQ-0183／本条契约，不自动恢复**；只改善诊断与指引，不引入读时自愈或自动重新校验。
- 未验证：本条原始触发场景（新来源从未索引）本次未测。lab 的 E5 状态为人为构造，不等于客户现场成因；客户须回报的核对项见交叉验证记录 §5。
- 说明：本补充只增加证据与需求提议，不改写本条原有边界与非目标。

- **2026-12-09 第二次现场回报**：客户版本钉为 `v0.40.0` 标签提交；7 个连接全部无度量明细拒绝且 6 分钟内稳定；发布列表全绿（`published／confirmed／recoveryRequired=false`）而基线所指记录缺 `semanticExecutionStatus`。lab 复现了同构表现（见底稿 §8 E9）。补充：客户最近 20 条发布均为 Schema Manifest 上传（不写执行层确认、不推进基线），它们不是基线所指记录；客户系从 `0.30.0` 一步升到 `v0.40.0`（发布权威链 12-03 才引入），遗留基线是否成立待判别（底稿 §9）。含义：管理侧「已发布且已确认」与问数侧「明细全拒」互相矛盾而无任何提示；`next_step` 只会让 Agent 再读源与再 explain，对结果无效；`retryable:true` 也与现场不符。是否进入本条范围（让管理侧看到「问数侧发布权威未证明」及具体检查项）待委托人裁定，不改变「不自动恢复」裁决。

- **2026-12-09 逐表探查补充**：7 个连接各 1 张表全部被拒，可见范围内无例外，近期是否被上传 Manifest 无影响（底稿 §10 H1）。发布记录接口显示上限 100 且基线所指发布不受保留保护；Manifest 上传每次追加一条记录，客户一天 92 条，存在把基线所指记录挤出文件、致 `release_missing` 的风险（源码可证，客户是否发生未证）。这是一个独立于「升级遗留基线」的候选缺陷，是否并入本条或另立条目待委托人裁定。

- **2026-12-09 界面截图补充**：客户基线早于 12-03（待发布 23 项含 12-03 已发布的 `hive-jd/idm_mk_*`），且保留窗口内无任何带 `reindex` 的记录；基线所指发布最可能已被 100 条保留上限挤出（`release_missing`），lab 删去基线所指记录可逐字复现现场表现（底稿 §11 E10）。更正：发布历史对缺执行层状态的记录显示灰色「问数面未核验」，并非无提示。候选范围：基线所指发布不受保留保护；Manifest 上传批量追加挤出基线记录；`release_missing` 等原因在管理侧可见。是否并入本条待委托人裁定。

- **2026-12-09 OPS 探查补充**（后台真实问询：ops 角色如何得知已上传的语义、Wiki、Skill 是否需要 reindex；题库 [OPS-N-05](../../roadmap/lucy-20261209-platform-ops-askable-question-bank.md) 的能力缺口已移交 REQ-0228，见下）：
  - 现状：MCP 稳定面无 reindex 状态／队列／触发工具，也无 `needsReindex` 判定；`lucy_freshness` 只给 `semanticLayerUpdatedAt`，`physicalDataUpdatedAt` 为 `null`。权威状态在管理 API（发布历史 `reindexStatus`、`POST /api/semantic-assets/reindex`），ops 角色够不到。OPS 只能用「元数据时间早于 YAML 变更时间」做推断。
  - 与本条关系：这是同一缺口的运维侧——合法的 ops 用户无法在不借助 admin 凭据的前提下，判断问数故障是否由「未同步索引／发布权威未证明」引起。
  - **承接（委托人 2026-12-09 授权整体分工）**：ops 经 MCP 读取 reindex 结果、待同步量、发布权威与执行层状态、语义／Wiki／Skill 库存等**只读探针缺口**，原列 O-1～O-5 与 wiki 明细、触发 reindex 两个待裁项，已整体移交 [REQ-0228](REQ-0228-ops-observability-and-control-surface.md) 与其 [Spec §9](../../specs/lucy-20261209-ops-observability-control-surface-spec.md)（分工 SOT）；发布权威判定口径归 [REQ-0225](REQ-0225-publish-authority-observability-and-recovery.md)。**本条不再保留探针清单，避免第二套口径。**
  - 本条保留：面向 Agent 的拒绝文案、`next_step`／`retryable` 诚实性，以及管理侧「问数侧发布权威未证明」提示中与 Agent 引导相关的部分（见下「分工裁定」）。

- **2026-12-09 分工裁定**：委托人决定新建 [REQ-0225](REQ-0225-publish-authority-observability-and-recovery.md) 承载发布权威的基线保护、Manifest 上传不挤出基线记录、升级自检、手动重建索引状态显示与影响范围核对原因；本条保留面向 Agent 的拒绝文案、`next_step`／`retryable` 的诚实性，以及管理侧「问数侧发布权威未证明」提示中与 Agent 引导相关的部分。上文「是否并入本条待委托人裁定」两处，以本条裁定为准。

## 2026-12-14 FDE 补充 · 正在发布时的恢复提示

据 `lucy-hive-grain-20261214.md`，发布 `rel_20261214_080842_683_d50aa74c` 处于 reindexing 时出现 `serving_view_not_open`，接口建议 `run_sync_index`。现场未追加同步，原发布随后 confirmed，第 10 代 proven。[管理接口](../../../webui/server/index.ts#L3816) 对所有 unavailable 返回同一动作。

建议按 REQ-0225 的权威判定保护查询。确认相关发布仍在执行时，引导查看该次进度并等待，避免重复同步。终态后重新检查证明，恢复则重试原请求，仍不可用才按原因给恢复动作。无法确认发布状态时不承诺自动恢复。覆盖正在发布、正常完成、结束后仍失效及状态未知，核对管理侧与纯 MCP 引导一致，不向无权限用户暴露发布详情。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 关联：REQ-0183（明细 grain 与过滤值来源引用诚实）、REQ-0191（r3 Finding 2）

## 2026-12-14 模拟复测

[三表专项证据](../../qa/uat/suites/hive-partition-upgrade/runs/2026-12-14-hive-detail-simulation/report.md)。两个独立实例均在维护包发布中返回 run_sync_index，不追加同步也能恢复 proven。首次无基线时明细受保护，需区分两种操作建议。

配对文档 · [Spec](../../specs/lucy-20261214-detail-publication-guidance-spec.md) · [Plan](../../plans/lucy-20261214-detail-publication-guidance-plan.md)
