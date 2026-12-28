# MCP 问询端到端性能跑次槽

[测试台](../../../INDEX.md)当前正式判定为 **BLOCKED**。暂停真实 Agent 与 nightly。当前没有可供正式放行的认可基线。

| 归档 | 用途与边界 |
|---|---|
| [2026-12-28 正式排查记录](2026-12-28-formal-diagnostic/report.md) · [脱敏样本](2026-12-28-formal-diagnostic/agent-observations.json) | C 类仅归档，保留网关 HTTP 402、真实工具错误、长链失败和测程中止。不得并入正式样本、补足分母或晋级基线。 |
| [2026-12-28 PR 轻量档](2026-12-28-pr-baseline/report.md) | 仅供 PR 与主干同档比较。 |
| [2026-12-08 正式 nightly](2026-12-08-kscc-nightly-record.md) | 两次失败及一次中止，保留原判与修复记录。 |

## 正式跑次归档要求

正式跑次文件名：`YYYY-MM-DD-<agent>-<baseline-seed|formal|scheduled-proof|upgrade|optimization-ab>.md`。

每份跑次必须链接同 `runId` 的公开 `summary.json／attempts.ndjson／negative-controls.json`、独立 verifier 结果和候选／环境／题库／配置／预算／客户端／模型指纹。私有凭据与客户材料不得放入本目录。

## 2026-11 历史判定摘录

以下保留当时的样本、阈值和结论。当前状态以测试台为准。

[2026-11-26 baseline-seed](2026-11-26-claude-baseline-seed.md)（MCP lane，隔离栈 `lucy-mip-uat`，终轮 runId `mip-mwwwsrq0-k8cgto`）；[2026-11-26 optimization-ab（listSources readdir 优化臂）](2026-11-26-kimi-optimization-ab-list-sources.md)（runId `mip-mwx6wvyo-76qsck`，对冻结基线相对门禁）；[2026-11-27 正式臂首次尝试中止留证](2026-11-27-claude-formal-attempt-aborted.md)（runId `mip-mwycqzh3-jcgf7h`，宿主负载污染＋哨兵门禁 FAIL，不作判定依据）；[2026-11-30 正式 MCP nightly 臂（FAIL）](2026-11-30-cursor-mip-d2-formal.md)（runId `mip-mx2wddax-y7in6f`，dirty 构建，独立复算 FAIL。C50 warm journey p95 约 19.6 秒，预算 10 秒。该轮 `releaseReady=false`）。

**SEED_ONLY（具名冻结收口，2026-11-26）**（跑次授权＋裁定 B（隔离栈舱壁扩容）＋预算选项 2 同日委托人裁定；2920 尝试全保留，意外拒绝 0，无 timeout／crash／wrong_answer；唯一 FAIL 项＝C50 档 initialize P50 超预算（316／234 vs 200 ms，并发排队），按选项 2 维持预算作为优化目标；SEED_ONLY 候选基线已固化 29 场景实测值，`LATEST.json` 待全绿后具名接受；`SOAK`＝**NOT RUN**（宿主额度已实测登记满足 D21⑦——50 路零限流；委托人 2026-11-26 暂缓执行）；`LONG_FOLLOW`＝**FAIL（试点）**（真实宿主单进程多轮执行引擎已建立，3 链×21 轮真实轨迹留证：processId／session 恒定、角色覆盖 3 类；FAIL＝oracle 非 exact kind 待实现＋真实轮次 wall 超预算＋宿主模型波动；见跑次记录 Task 7 增量）。非 PASS、非发布证据）。**2026-11-26 optimization-ab 对照（listSources readdir 优化臂）**：相对门禁 8 组回退判 FAIL，归因候选树差（基线后 8 提交＋P1-75 未提交面）＋主机高负载，机制证据豁免本次优化（夹具 15 表下每查询差异 ≈2 次系统调用；5000 表函数级 13.8× 无回退）；不构成基线接受输入，SEED_ONLY 地位不变
