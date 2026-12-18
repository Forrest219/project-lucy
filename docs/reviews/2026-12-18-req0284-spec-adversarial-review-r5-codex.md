# REQ-0284 第五轮对抗性评审记录（Codex CLI，只读）

| 项目 | 内容 |
|---|---|
| 日期 / 轮次 | 2026-12-18 · 第 5 轮（委托人授权追加；与 tl 独立评审并行） |
| 评审对象 | REQ-0284 v0.5-draft 套件 · REQ-0212 v0.2-draft 联合合同 · R1–R4 评审记录与三台账登记 |
| 评审方式 | 本机 Codex CLI 0.173.0，`codex exec -s read-only --skip-git-repo-check --ephemeral -C /Users/forrest/GitHub/project-lucy-req0284`；只读，未修改文件、未运行 lint/测试/Docker/UAT。原始输出：`inbox/req0284-codex-review/r5-output.md`（worktree tmp）。 |
| 评审基线 | worktree `docs/req0284-spec-review` @ `96459d91`，工作树干净 |
| **总体裁决** | **BLOCKED（退回修订，维持 S1，不进入终稿确权）**：REQ-0284 v0.5-draft 与 REQ-0212 联合合同均 BLOCKED；9 项 P0、6 项 P1、4 组 P2；R4 的 9 项 P0 全部「部分闭合」，6 项 P1 中 5 项部分闭合、1 项未闭合；SC 完整可验收 0/10、部分 6/10、不可验收 4/10 |

## 一、第五轮 P0 阻断项

| 编号 | 摘要 |
|---|---|
| R5-P0-01 | 别名目标等价判定仍早于最终规范化：`orders.region` vs `sales.orders.region` 同目标在阶段 5 被行 5 拒绝；裸字段补前缀后与带点声明比较键未区分（`originalKey` 缺失） |
| R5-P0-02 | 6.2 重建 `finalRefs` 未进入伪代码，授权/曝光仍消费旧 `binding.finalRefs`；acl 曝光先于 capability/行策略的既有顺序、三段式后 `checkCaliberBindingGate()` 未纳入；不可解析聚合前缀保留与不可解析拒绝冲突 |
| R5-P0-03 | 引用载体全集遗漏 `sort`/`sorts`/`groupBy`/`group_by`；`joins`/`join`/`having` 未与 `FORBIDDEN_QUERY_SHAPE_KEYS`/REQ-0137/0285 形态门禁区分优先级；未知载体 fail-closed 无界；表达式依赖把未实现的 REQ-0137 AST 当既有事实源，正例与 fail-closed 互斥 |
| R5-P0-04 | 阶段 6.3/发送许可/预算/终态审计未闭环：伪代码未生成 `detailPlan`、未对适配结果复验、执行函数自行结算、来源变化仍返回未登记码；`leaseId`/`sendPermit` 语义未定义 |
| R5-P0-05 | 失败信封优先级与可信清洗仍存在绕过空间：普通失败优先于已提交状态、D 类可信资格不明、原字段保留与 reason 折叠冲突、无 recovery 时 trace 断言错误 |
| R5-P0-06 | 上游分类白名单与既有消费者互斥：`LEGACY_UPSTREAM_SAFE_REASONS` 与既有 `UPSTREAM_TRUSTED_REASONS`/`KNOWN_PUBLIC_CODES` 冲突；既有方言文本识别与伪造负控冲突；过滤下推/运行态二次分类遗漏；逐引擎计数未同步到 SC/Plan/UAT |
| R5-P0-07 | REQ-0212 映射错误归因/不可达：`baseline_missing` 条件不一致；`attempt_reference_invalid`/`release_reference_invalid` 等仍误归代次失配；成功 proof 后缺表分支不可达；`recovery_open` 仍可能得到同步指引；canonical explain 分流错误 |
| R5-P0-08 | 来源级状态/全局确认：来源映射算法、完整性、状态优先级未冻结；现有身份无法进入普通查看者分支；摘要必填与既有调用合同冲突；DSG 实际用例未补齐 |
| R5-P0-09 | 主路径补偿仍未成立：大小写不符在 §6 写成「本地确定性拒绝」与判定表矛盾；OAE 缺逐类修复证据链；REQ-0212 治理方画像仍不准确 |

## 二、P1 摘要

- R4-P1-01 未闭合（`row_policy_*` 仍笼统归 authorization，`field_not_exposed` 仍写或既有实测）；R4-P1-02 部分闭合；R4-P1-03 部分闭合（Plan/UAT 仍写“如实记录”）；R4-P1-04 部分闭合；R4-P1-05 部分闭合（缺 MIP 链接/用例分母）；R4-P1-06 部分闭合（伪代码仍多处 `audit()` 与执行期结算）。

## 三、处置

维持 REQ-0284 / REQ-0212 均为 **S1**；终稿未确权；未获开发授权；UAT NOT RUN。原始评审全文另存 host `inbox/req0284-codex-review/r5-output.md`。
