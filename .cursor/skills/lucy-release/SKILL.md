---
name: lucy-release
description: >-
  Orchestrate a Lucy release end-to-end (tag -> GitHub Release -> CHANGELOG -> ledger
  -> release notes), validating each step with lint:release-consistency. Use when the
  user asks to 发版、打 tag、建 Release、发布 0.x.y、/release，或复盘发版流程。
metadata:
  authoring_revision: "20261218.1"
  lucy_target: "0.43.x+"
---

# Lucy 发版编排（`/release <version>`）

把 [发版 runbook §3.3](../../../docs/runbooks/lucy-release-train-workflow.md) 的 8 步固化成可执行链路，
避免 v0.43.0 复盘暴露的碎片化返工（打 tag 后才发现 CHANGELOG 缺段、Release 手写、Spec 目标版本漏改）。

## 何时用
用户说「发版 / 打 tag / 建 Release / 发布 `0.x.y` / `/release`」时。

## 铁律（v0.43.0 教训）

1. **CHANGELOG 是 release notes 的唯一源**：
   ```bash
   gh release create "v$VERSION" --title "Lucy v$VERSION" \
     --notes-file <(sed -n "/^## $VERSION/,/^---/p" CHANGELOG.md)
   ```
   禁止手写 notes，否则 CHANGELOG / Release / 台账三源漂移。
2. **一个发版 PR 收敛**：scope 裁剪 + 台账 + CHANGELOG + release notes + 所有 Spec 的「目标版本」对齐，不要拆成 4–5 个 PR。
3. **停止点**：打 tag 前必须报告全 SHA / 平台 / 风险，等委托人**明确同意**（tag 会启动发布 CI）。
4. **每步后跑** `npm run lint:release-consistency`（B 门禁）。
5. **干净隔离检出**：发版用 `git worktree add /tmp/lucy-release-<ver> <sha>`，禁止夹带其他会话 WIP。

## 8 步

| 步 | 动作 | 校验 |
|---|---|---|
| 1 | 预检：`node scripts/release/release-runner.mjs plan <version>` | VERSION/HEAD/clean/一致性/tag |
| 2 | 写 `CHANGELOG.md ## <version>`（从 scope 生成 Added/Changed/发布边界） | — |
| 3 | 回填 `docs/releases/v<version>.json`（commit 先 `PENDING` + gates） | — |
| 4 | 文档一致性 | `npm run lint:release-consistency` |
| 5 | 打 annotated tag → push（**停止点：等授权**） | — |
| 6 | 等 tag CI（`spec-and-webui`/`docker-smoke`/`k8s-static`/`k8s-upgrade-gate`/`customer-amd64-native`） | `gh pr checks` / `gh run view` |
| 7 | 回填 `runs[]`（main push + tag run） | `lint:release-ledger` |
| 8 | `gh release create --notes-file <(sed CHANGELOG)` + 核 Release==CHANGELOG | `lint:release-consistency` |

## 快速开始

```bash
node scripts/release/release-runner.mjs plan 0.44.0
```

预检只读，输出「能否发版 + 待办清单 + 停止点」。

## 常见返工（被 B 门禁拦住）

- CHANGELOG 顶部没有 `## <VERSION>` 段 → 门禁红。
- `v<version>.json` 的 `commit` ≠ tag deref → 门禁红。
- release notes 文件与 CHANGELOG 段不一致 → 门禁红。
- 某 Spec 的「目标版本」与常青池 targetVersion 不一致（如 REQ-0273 挂 v0.44.0）→ 人工核对。
