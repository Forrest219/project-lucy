# REQ-0331 未来版本合并门禁 Codex CLI 交叉审核与 CR 记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0331 未来版本合并门禁 Codex CLI 交叉审核与 CR 记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-28 |
| 撰写人 | Codex CLI（gpt-5.3-codex）执行三轮只读审查；主会话整理并落盘 |
| 委托人 | 委托人（xingchen） |
| 基于材料 | 工作树 `feat/future-version-merge-gate` 未提交 diff：门禁脚本、单测、Lucy CI 接线、root 测试登记与治理文档 |
| 适用范围 | REQ-0331 未来版本合并门禁合并前独立审核 |
| 输出位置 | `docs/reviews/2026-12-28-req0331-future-version-merge-gate-cr.md` |

## 审核方式

- 审核方：Codex CLI `0.180.0`，模型 `gpt-5.3-codex`，`--sandbox read-only`，仅阅读 `git diff --cached` 与相关文件，不修改文件。
- 轮次：最多三轮；每轮按「阻断／重要／建议」输出，主会话修复后进入下一轮。

## 轮次结论

### 第 1 轮

- 阻断 2：版本 token 解析仅识别小写 `v`，可用 `V0.46.0` 绕过；未限制 PR 作者自确认（按单所有者仓库设计保留，详见下节）。
- 重要 3：评论确认依赖可改写的 commit 时间，存在伪造/重放窗口；`github.repository_owner` 在组织仓库不是个人登录名；分支名无 `v` 前缀会把 `2026.12` 等业务数字误判为版本。
- 建议 2：补齐大写 `V`、确认绑定 head SHA、分支名边界单测；补充 workflow 契约断言。
- 处理：版本正则加 `i`；评论确认改为独立行 `APPROVED: future-version <当前完整 head SHA>` 并移除时间比较；分支名解析要求 `v`／`V` 前缀；workflow 白名单改为 `vars.FUTURE_VERSION_APPROVERS || github.repository_owner`；补齐单测与契约断言。

### 第 2 轮

- 阻断 0。
- 重要 1：组织仓库未设置 `FUTURE_VERSION_APPROVERS` 时会落入「只阻断、无法放行」的可用性陷阱，需显式告警并写入文档。
- 建议 3：补嵌套分页数组 `[[...]]` 单测、`DISMISSED` 最新态单测、分支名 `v/V` 前缀文档说明。
- 处理：阻断报告输出 approvers 列表与组织仓库配置提示；文档明确组织仓库必须设置 `FUTURE_VERSION_APPROVERS`；补齐两个单测与文档说明。

### 第 3 轮（最终）

- 结论：**可交付**；阻断 0，重要 0。
- 非阻断建议：`release-ci.md` 使用「组织仓库必须设置」与 `DEVELOPMENT.md` 文案强度一致；已在同批同步。

## 设计保留决定

- **单所有者仓库允许作者本人显式确认**：本仓库唯一所有者常为 PR 作者，GitHub 不允许自审批准。人工确认按「白名单账号 + 对当前 head SHA 的显式 review/评论」定义，不要求第二自然人；多人／组织仓库可通过 `FUTURE_VERSION_APPROVERS` 指定其他白名单账号。确认绑定完整 head SHA，新提交自动失效，且 Agent 无法在无人工动作的情况下产生有效确认。
- **默认阻断链路**：门禁作为 `spec-checks` 步骤运行于全部 `pull_request`，其失败会令必检 `spec-and-webui` 失败，同时令 `ci-required` 失败；无需修改现有分支保护清单。`gh api` 读取失败按 fail-closed 处理。
- **只统计 PR 新增／改动声明**：目标版本按 baseline 与 head 的身份键做差集，修改同一文件中无关行不会因既有未来版本条目误报。

## 本地验证（主会话）

- `node --test scripts/gates/future-version-merge-gate.test.mjs scripts/gates/lucy-ci-workflow.test.mjs scripts/gates/ci-required-gate.test.mjs scripts/gates/root-test-registry.test.mjs`：74 项通过
- `node scripts/lint-spec-docs.mjs`、`node scripts/uat/check-e2e-ledger.mjs`、`node scripts/gates/handbook-tool-surface.mjs`、`node scripts/release/version-target-check.mjs`：通过
- 端到端：以 PR #278 分支（`feat/ai-s5-qa-1227`）对 `origin/main` 运行为 `exit=1`，命中 `docs/specs`、`docs/plans`、`docs/backlog`、`docs/roadmap` 的 `v0.46.0` 声明并输出默认阻断提示。
