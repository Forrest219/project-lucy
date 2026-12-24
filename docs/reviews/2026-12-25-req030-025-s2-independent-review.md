# REQ-030-025（原 P0-6）Eval 选表正确性与真实问句回灌骨架 S2／R2-F 独立终审记录

| 字段 | 记录 |
|---|---|
| 日期与基线 | 2026-12-25，`docs/v045-batch1-roots-s2`，基准 `origin/main @ 2a8feae9` |
| 审阅对象 | [Spec](../specs/lucy-20261107-eval-source-selection-correctness-spec.md)（v0.5） · [Plan](../plans/lucy-20261107-eval-source-selection-correctness-plan.md)（v0.5） · [O1–O3 决策纸](../reviews/2026-11-13-p0-6-o1-o3-decision-package.md) |
| 审阅方式 | 独立只读对抗审阅代理执行 R2-F 终审：逐条核验 Spec／Plan、现网源码锚点（`main @ 2a8feae9`）、`REQ-0262` Eval YAML 契约与既有 O1–O3 闭环，修订者闭合全部阻断项后完成复验 |
| 轮次结论 | Round 1 `BLOCKED`（4 项 Major） → Round 2 闭合全部 4 项 Major，裁决 **READY（S2／R2-F 终稿确权）** |
| 授权边界 | 仅完成 R2-F 独立终审与 S2 设计冻结；未修改运行时代码、未执行 LLM Eval 跑批、未获 S3 开发授权、UAT `not_registered` |

## 1. Round 1 对抗审阅发现与 Round 2 闭环处置

| 编号 | 严重度 | 风险与审阅依据 | Round 2 修订与闭环验证 | 状态 |
|---|---|---|---|---|
| M-01 | Major | **`REQ-0262` Eval YAML 协议键双读单写冲突与校验缺失**：Spec §5.1 虽引入 `eval_schema_version`／`kind: eval_suite`，但伪代码与校验流程未覆盖新旧键并存异值冲突（`CONFLICTING_SCHEMA_ALIAS`）及单写输出约束 | Spec §5.1、核心流程（伪代码）与 Plan 补齐 `verifyDualSchemaAliasConsistencyOrReject(doc)`：兼容窗内双读新旧键、异值冲突 API 返回 400／CLI 非零退出、导出与结果 JSON 仅输出中性字段（`eval_schema_version`／`eval_suite`／`eval_result_version`／`offline_batch`） | CLOSED |
| M-02 | Major | **候选表列表顺序导致的金标首位偏置（Position Bias）**：`composeQuestion` 拼接 `candidate_sources` 时若保留手工书写顺序，金标常排首位导致选表正确性评测失真 | 核心流程（伪代码）补齐 `deterministicNeutralSort(case.candidate_sources ?? [])`，按确定性字典序归一化候选表列表，消除首位偏置且保持可复现性 | CLOSED |
| M-03 | Major | **正则表达式构造与工具断言字段契约边界**：`eval-runner.mjs:735,752` 若 `value` 缺失或空串会生成 `new RegExp('', 'i')` 导致恒真假绿；同时须在导入/校验阶段明确拒绝带非法 `tool:` 字段或无效正则语法的断言 | Spec §5.1 与伪代码强化校验：强制校验 `value` 非空且为合法正则，显式拒绝带 `tool:` 字段的 regex 断言与空 pattern，避免 SC-03／SC-04 假绿 | CLOSED |
| M-04 | Major | **现网代码行号漂移与缺失 S2 必选治理章节**：原 2026-11-13 行号（如 `PublishWorkbench.tsx:415-416`）在 `main @ 2a8feae9` 已漂移；Spec 缺少 `受影响画像`、`交互合同豁免`、`夹具与验证边界` 与规范 `核心流程（伪代码）` 标题 | 按 `main @ 2a8feae9` 逐一重核并更新 §1.2 代码行号；补齐 `受影响画像`、`交互合同豁免`、`夹具与验证边界` 与规范 `## 核心流程（伪代码）`；目标版本统一更新为 `v0.45.0`（P1 飞轮核心） | CLOSED |

## 2. 现网源码锚点复核（`main @ 2a8feae9`）

- `scripts/eval/eval-runner.mjs:616,735,751-754,1382,1414,1425-1432`（regex 断言执行面与 `composeQuestion` `superstore_orders.*` 泄漏分支）
- `webui/server/eval/runner.ts:310-312`（`trigger` 写死 `manual`）
- `webui/server/eval/cases.ts:51`、`webui/server/eval/suite-schema.ts:428,436`（`review_status: "active" | "needs_review"`）
- `webui/src/pages/publish/PublishWorkbench.tsx:434,1228-1231`（`postPublishEvalDomains`）
- `webui/src/pages/eval/RunList.tsx:43`（本地 `useState("")`，尚无 `useSearchParams` 消费 `?domain=`）

## 3. S3 实施阶段观察项与独立复核补正（2026-12-25 Round 3）

- **独立复核闭环**：① 清理 Spec §4 与 Plan S0 残留的「不是 R2-F」「待 R2-F」旧门禁句；② 在 Plan §2 明确与 `REQ-0262` Wave P0-B 的代码实施先后依赖——由于现网 `suite-schema.ts:132` 与 `lucy-eval-runner.mjs:65` 当前仅识别 `lucy_eval_schema_version`／`lucy_eval_suite`，S3 须先合入 `REQ-0262` Wave P0-B 双读单写解析器（或同任务首个子提交优先落地），再创建采用 `eval_schema_version` 的五域新骨架 YAML。
- S3 启动前须登记独立 UAT 套件（当前勾连表为 `not_registered`），严格遵守 `lean` 档位与禁止在 CI 中触发 full LLM Eval 的约束（D10）。
- SC-10／SC-11 涉及 `RunList`／`CaseEditor` WebUI 最小面时，须在真实前台浏览器核验 `?domain=` 联动并与 API 耗时分列。

## 4. 终审判定

**READY（S2／R2-F 终稿确权）**。O1–O3（建议包 S）与 R2-F 4 项 Major 全部闭环，Spec／Plan v0.5 冻结为 `v0.45.0` AI 飞轮核心度量底座。S2 终稿确权 ≠ S3 开发授权 ≠ UAT PASS ≠ 可上线。
