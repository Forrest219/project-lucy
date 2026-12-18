# REQ-0284 第五轮独立评审记录（tl 子代理，只读）

| 项目 | 内容 |
|---|---|
| 日期 / 轮次 | 2026-12-18 · 第 5 轮 · 独立技术负责人（tl）视角评审（与 Codex CLI 并行） |
| 评审对象 | 同轮 REQ-0284 v0.5-draft 与 REQ-0212 v0.2-draft 联合合同、Plan、UAT、R1–R4 记录、三台账登记 |
| 评审方式 | tl 只读审查（Read/Grep/Glob/Bash 只读）；未修改文件、未运行 lint/测试/Docker/UAT |
| 评审基线 | worktree `docs/req0284-spec-review` @ `96459d91` |
| **总体裁决** | **BLOCKED（8 项 P0）**；R4-P0 9 项中 4 项基本闭合、5 项部分闭合、0 项未闭合；R4-P1 6 项中 3 项未闭合、3 项部分闭合。不建议进入终稿确权（S2） |

## 一、tl 新增 P0（编号沿用 tl 报告）

| 编号 | 摘要 |
|---|---|
| P0-1 | §2.5.4④ `LEGACY_UPSTREAM_SAFE_REASONS` 事实归属错误：把审计 ReasonCode 注册表 `{upstream_error, hive_query_failed}` 当作上游可信透传白名单；实际可信集合在 `inquiry-feedback.ts:307-315` `UPSTREAM_TRUSTED_REASONS`（7 个能力边界码），新集合会删既有可执行指引、授予不应透传的上游自报码，并与 golden/零回归冲突 |
| P0-2 | §2.2.4 载体全集漏 `sort`/`sorts`/`groupBy`/`group_by`（acl.ts 现扫描）；`joins`/`join`/`having` 被列为收集载体但未说明 `FORBIDDEN_QUERY_SHAPE_KEYS` 与 REQ-0137/0285 形态门禁优先；未知载体 fail-closed 无界且与“保留既有拒绝语义”互斥 |
| P0-3 | §2.2.4 把未实现的 REQ-0137 白名单 AST 当作既有表达式提取事实源；合法 ad-hoc 表达式正例与 fail-closed 兜底互斥；REQ-0137 未列为子合同 A 前置依赖（抑或需如实登记残余缺口） |
| P0-4 | REQ-0284 §2.6.3 对四类子码统一「引导管理员同步后重试」与 REQ-0212 `recovery_pending`「先完成/关闭恢复流程，不提供同步 CTA」矛盾（恢复未关闭时手动 reindex 实际被 409 拒绝） |
| P0-5 | REQ-0212 穷举表 stage 覆盖不全、D2 行过宽：实际 `detail-grain.ts` 还有 `manifest_absent`、`physical_table_mismatch`、`published_content_unavailable` 等；`published_content_unavailable` 属 `PublishedContentUnavailableError` 归 `definition_or_generation_unavailable`，不得归 `detail_grain_internal_error` |
| P0-6 | §2.1.1/阶段 7（外层请求生命周期唯一结算）与伪代码 `executeOnce` 内 `settleBudgetOnce` 自相矛盾；「释放」语义在既有 `bindQuestionBudgetSettlement` 中不存在；终态→结算 flags 未逐项冻结 |
| P0-7 | `index_not_synced` 的「来源级待发布差异检测」在 MCP 查询路径上未定义（接口/缓存/失败降级/披露边界/热路径成本），唯一现成 `readPublishPendingSnapshot` 是全量扫描且带写闸门要求 |
| P0-8 | §6 画像称「大小写不符 → 本地确定性拒绝」与冻结判定表矛盾（区分大小写精确匹配，未命中走普通字段路径，可能被 `REQ-030-113` 限定为同名真实列而非拒绝） |

## 二、tl P1 摘要

- P1-1 阶段 4 别名保护需修改 `REQ-030-113`（`inferSingleSourceQueryArgs` 会限定裸字段并把 `{expr:语义键,name}` 归一为字符串丢 `name`），但未列入 §5/Plan；
- P1-2 「受保护审计 detail」通道不存在（`audit-privacy.ts` 仅脱敏；`field-exposure` attribution 含隐藏列名）；
- P1-3 公开 reason 折叠实现未指定单一实现，`publicFailureCode` 正则/长度与 Spec 不一致；折叠后修复载体未定义；
- P1-4 既有公开码 `detail_true_rows_unavailable` 未登记，且 REQ-0212「对外机器码保持 field_exposure_unavailable」对 `no_grain` 等不成立；
- P1-5 `detail-recovery.ts` 授权正则以 `origin=upstream` 正文做判定，与「既有恢复域原样」冲突且移除后有误导风险；
- P1-6 REQ-0212 权限分支无实现依据（仅 `owner|operator`，reindex 无 owner 门禁，无只读管理员身份）；
- P1-7 DSG 用例未按 Plan Task 4 补齐（来源级接口/全局确认/并发冲突/越权 POST/恢复未关闭/旧版本可用/聚合准入）；
- P1-8 MIP `suite-faces.json` 仍为 `local`，按开发治理应预登记 linked/专项及关联套件；
- P1-9 A4/A5/A6/B1u/B2u/B3 上游重投影的 `failureDimension`/`repair`/`retryable` 无映射；
- P1-10 F3b 坏包判定缺少谓词（`finalizeDecodedFailure` 解析失败直接 return body，可能误替换非 JSON 成功响应）；
- P1-11 `detailFailureData` 的 `next_step.action:"diagnose_source"`/`calls` 与 REQ-0212「不引导反复重读/explain」冲突但无用例断言；
- P1-12 `detailExecutable` 新字段落位未定；
- P1-13 既有 `recoveryForPlanningDenial` 不为新子码返回 governance handoff，`denialCategory` 落 input，耦合未说明；
- P1-14 explain 分支当前不产出 recovery；
- P1-15 「来源身份变化」元组未定义。

## 三、tl 建议优先处理顺序与需委托人裁定事项

1. 优先顺序：P0-1／P0-5／P0-7（事实归属与组件定义）→ P0-2／P0-3（跨合同优先级与 REQ-0137/0285/030-113 对齐）→ P0-4／P0-6／P0-8（文档自相矛盾）。
2. 需委托人裁定三项：① 粒度别名排序收紧；② 大小写不符是新增本地拒绝还是如实保留残余风险；③ REQ-0212 只读身份/operator 权限是否新增服务端门禁。
3. 压缩范围选项：把类型化引用缩窄为现有 5 载体＋既有 ACL 键原样保留，把 `having`/`joins`/`group_by` 收口归 REQ-0137/REQ-0285。

## 四、处置

与 Codex 第 5 轮结论一致：**BLOCKED**，维持 S1，不进入终稿确权、不获开发授权、UAT NOT RUN。
