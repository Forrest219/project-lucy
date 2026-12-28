# GitHub Releases 正式版+预览双通道（仅委托人可打）

| 字段 | 内容 |
|---|---|
| 文档类型 | 路线图／治理编排文档（不是功能 Spec，不授权实现） |
| 版本 / 日期 | v0.4 / 2026-12-27 |
| 状态 | 生效中（2026-12-11 委托人指示：往下落；**只有委托人有资格打** Latest／Pre-release）。≠ 开发授权；≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |
| 授权边界 | 仅约定源码仓 GitHub Releases 的双通道展示、命名、正文模板与打版资格。**不**授权改 CI、出包脚本、`VERSION` 门禁、客户交付仓流程；**不**宣称 `productionReady`；**不**代替 [版本轴 Spec](../specs/lucy-20261118-version-axis-naming-spec.md)（P1-51／REQ-030-072）或 [REQ-0332](../specs/lucy-20261227-version-axis-candidate-delivery-spec.md)（暂缓开发） |
| 委托人裁定 | 2026-12-11：借鉴 openai/codex Releases 的「Latest + Pre-release」并列；**只有 xingchen 可打** tag／GitHub Release |
| 借鉴对象 | [openai/codex Releases](https://github.com/openai/codex/releases)（例：Latest `0.177.0` ＋ Pre-release `0.178.0-alpha.2`） |

## 与日常 Preview 的关系

[版本轴一期](../specs/lucy-20261118-version-axis-naming-spec.md)让普通 Docker 构建显示数字与 Preview。它不生成 GitHub 预发布、候选号或可发布证明。采用新工作流的 `vX.Y.Z-rc.N` 仅可只读检查，不能进入客户镜像写路径。旧 ref 仍须在打标签前独立核查，原发布授权边界不变。

## 目标

在 `Forrest219/project-lucy` 的 GitHub Releases 页形成与 Codex 同形的双通道：

1. **Latest**＝当前正式产品版本（`prerelease=false`）。
2. **Pre-release**＝下一列车（或同列车收口前）的预览切口（`prerelease=true`），不顶替 Latest。
3. 正式版正文用清晰三节清单；预览版正文可极简。
4. **资格唯一**：只有委托人 xingchen 可创建／推送这些 tag 与 GitHub Release；agent／协作者默认禁止代打。

## 开工前置

- 当前 Latest 事实：`v0.40.0`（正式 Release 已存在）。
- 现行产品线：`lucy-v0.42`／`VERSION=0.42.0`；范围单见 [`v0.42.0-scope.md`](../releases/v0.42.0-scope.md)。Latest 仍为 `v0.41.0`（hotfix 自该 tag）。
- 仓内已有受众双层文案（`user-facing`／`release-notes`／`CHANGELOG`）；本文件只加 **GitHub 通道** 约定，不合并三层职责。
- 与版本轴分期的关系：预览通道用语采用 **`rc.N`**（不用 Codex 的 `alpha`），避免与已决「候选用 rc」口径打架。自动起号／`CANDIDATE_VERSION`／`candidate-amd64-…` 镜像轴已拆至 REQ-0332 并暂缓开发，本文件不提前实现。

## 通道与命名（最小合同）

| 通道 | GitHub 标记 | Tag | Release 展示名 | 正文 | 可主张 |
|---|---|---|---|---|---|
| **Latest（正式）** | `prerelease=false` | `vX.Y.Z`（annotated） | `X.Y.Z` 或 `Lucy X.Y.Z` | 必填三节（下） | scoped Git 发版事实；是否客户包／`productionReady` 仍以 `docs/releases/vX.Y.Z.json` 为准 |
| **Pre-release（预览）** | `prerelease=true` | `vX.Y.Z-rc.N`（annotated） | `X.Y.Z-rc.N` | 一行即可：`Preview X.Y.Z-rc.N`＋指向提交／分支／范围单 | 仅「可下载／可对照的预览切口」；**不得**写已发布、可上线、`productionReady` |

硬规则：

1. **只有委托人可打**：创建 annotated tag、`git push` 该 tag、`gh release create`／编辑 Release、改 `prerelease`／`latest` 标记——一律委托人本人执行。Agent 最多准备正文草稿与 checklist，**默认不执行**打版命令；除非委托人当次 Explicit 指令「现在打 `<具体 tag>`」。
2. **`VERSION` 仍是纯 `X.Y.Z`**。预览号只出现在 tag／Release 名，不写进 `VERSION`，不占顶层正式台账文件名以外的「定稿」语义。
3. **预览不顶 Latest**：`vX.Y.Z-rc.N` 必须 `prerelease=true`。禁止把预览标成 Latest。
4. **N 由委托人选定**（本通道手工）。这与 P1-51「镜像候选 rc 由流水线自动起号」是两条轴：本文件只管 GitHub 预览 Release；镜像／交付主键自动轴未授权前不混用、不互相推导为同一事实。
5. **预览 ≠ 客户正式包**：客户 amd64 出包、delivery 仓 Release、`productionReady` 仍走既有 runbook／台账；不得因 GitHub 上出现 Pre-release 徽章就宣称客户可领正式包。
6. **历史作废例外不变**：已存在的作废 tag（如 `v2.0.0` 标 prerelease）不改写；不作为本双通道范例。

## 正式版正文模板（GitHub body）

正式 `vX.Y.Z` Release 正文固定三节（借鉴 Codex；内容从仓内已有层蒸馏，不新造事实）：

```markdown
## New Features

- <用户可感知能力一句>。（REQ-… / #PR）

## Bug Fixes

- <修复一句>。（REQ-… / #PR）

## Changelog

Full Changelog: https://github.com/Forrest219/project-lucy/compare/v<prev>...vX.Y.Z

- #<pr> <title>
```

蒸馏来源：

| 节 | 优先取自 | 禁止塞入 |
|---|---|---|
| New Features / Bug Fixes | `docs/releases/vX.Y.Z-user-facing.md`＋`CHANGELOG.md` 对应用户可见项 | CI run id、digest、门禁表、`notExecuted` 长文 |
| Changelog | `git log`／merged PR 列表＋compare 链接 | 把整份 `vX.Y.Z.json` 贴进 body |

证据与边界仍只在：`docs/releases/vX.Y.Z.json`、`vX.Y.Z-release-notes.md`。GitHub body 可链过去，不复制台账。

预览版 body 最小例：

```markdown
Preview 0.41.0-rc.1

- Branch: `lucy-v0.42`
- Commit: `<40-hex>`
- Scope: `docs/releases/v0.41.0-scope.md`
- Not productionReady. Not a customer delivery package.
```

## 委托人打版 checklist

### A. 打 Pre-release（预览）

- [ ] 选定目标提交（通常为 `lucy-v0.42` tip 或明示 SHA）；工作区干净或已知差额已记录。
- [ ] 选定下一个未占用的 `v0.41.0-rc.N`（查既有 tags／Releases）。
- [ ] 写好极简 body（上节模板）。
- [ ] **本人**执行：annotated tag → push tag → `gh release create … --prerelease`。
- [ ] 打开 Releases 页确认：旧正式版仍为 **Latest**；本条为 **Pre-release**。
- [ ] （可选）在范围单或对话记一笔「已露预览 rc.N」，不改 `VERSION`、不改 `productionReady`。

P1-51 一期机制投用后，按[接入边界](../specs/lucy-20261118-version-axis-naming-spec.md)复核目标提交实际使用的工作流与检查器。历史 ref 不因主干更新而自动获得预览隔离。

### B. 打 Latest（正式）

- [ ] 发版范围／台账／user-facing／CHANGELOG 已按既有发版列车准备（本文件不替代列车门禁）。
- [ ] 按既有流程合并／对齐 `main`（若本版需要）并确认发布提交。
- [ ] 蒸馏三节 GitHub body；台账 json 与 release-notes 另行齐备。
- [ ] **本人**执行：annotated tag `vX.Y.Z` → push → `gh release create`（**不要** `--prerelease`）。
- [ ] 确认页面 **Latest** 指向本正式版；若仍有更新列车预览，另打／保留更高版本的 `rc.*` Pre-release。
- [ ] 回填 `docs/releases/vX.Y.Z.json` 等既有台账义务。

### C. Agent 默认禁区

Agent／自动化 **不得**自行：

- `git tag`／`git push origin v*`／`gh release create|edit|delete`
- 把预览 Release 改成 Latest
- 把 GitHub Pre-release 写成客户交付或 `productionReady=true`

允许：起草 body、核对 compare 区间、列出建议 tag 名、生成 checklist 勾选状态——**停在「待委托人执行」**。

## 验收

本约定生效的可观察结果：

1. Releases 页可同时看到 **Latest** 与 **Pre-release**（在至少打过一条 `v*-rc.*` 且保留正式 `v*` 之后）。
2. 正式版 body 含 New Features／Bug Fixes／Changelog 三节；预览版不强制三节。
3. 仓库内可指出本文件为双通道 SOT；无第二套互相矛盾的「谁可打版」口径。
4. 任意 agent 会话在未获当次 Explicit 打版指令时，不创建 tag／Release。

## 完成定义

- [x] 本文件落盘并登记 `docs/roadmap/README.md`。
- [ ] 委托人首次打出一条 `v0.41.0-rc.N` Pre-release（验证双徽章）。
- [ ] 下一正式版（或下一次正式 GitHub 正文修订）采用三节模板。
- [x] [P1-51 一期 §4](../specs/lucy-20261118-version-axis-naming-spec.md) 已对照普通安装、GitHub 预览、二期自动镜像候选和正式源码标签。两个 N 独立。

## 风险

| 风险 | 缓解 |
|---|---|
| 与 P1-51「候选不得打 `v*`／禁止人工起号」表面冲突 | 本通道明确是 **GitHub 预览 Release 轴**，手工、仅委托人；镜像／交付自动轴未接人前不混用同一 N 叙事 |
| Agent 代打造成「假发布」 | 资格条款 + C 禁区；打版命令需委托人当次点名 tag |
| 预览被误读为可上线 | body 固定 Not productionReady；不挂客户交付包必填字段 |
| 高频 rc 噪声（Codex 日更 alpha） | Lucy **不**追求日更；预览按需、由委托人点名切口 |

## 明确不做

- 不改 CI 自动发 GitHub Release。
- 不引入 `alpha`／`beta` 产品版本词（预览统一 `rc.N`）。
- 不把客户 delivery 仓 Releases 改成双徽章（那是交付主键轴）。
- 不在本文件授权任何运行时代码或门禁脚本改动。
- 不把仓内双层 Release Notes 设计废止或合并进 GitHub body。

## 命令速查（仅委托人执行）

```bash
# Pre-release 示例（替换 N 与 SHA／说明）
git tag -a "v0.41.0-rc.1" <40-hex> -m "Preview 0.41.0-rc.1"
git push origin "v0.41.0-rc.1"
gh release create "v0.41.0-rc.1" --prerelease --title "0.41.0-rc.1" --notes-file path/to/preview-notes.md

# Latest 示例（正式；勿加 --prerelease）
git tag -a "v0.41.0" <40-hex> -m "Lucy 0.41.0"
git push origin "v0.41.0"
gh release create "v0.41.0" --title "0.41.0" --notes-file path/to/release-notes-github.md
```

## 变更

| 版本 | 日期 | 内容 |
|---|---|---|
| v0.4 | 2026-12-27 | 原 REQ-030-072 第二阶段拆至 REQ-0332，暂缓开发。本通道打版权不变 |
| v0.3 | 2026-12-27 | 回链 REQ-030-072 第二阶段冻结，暂不开发落地。本通道打版权不变 |
| v0.2 | 2026-12-27 | 回链 REQ-030-072 一期编号对照。保留原打版权限，二期另审 |
| v0.1 | 2026-12-11 | 初稿。委托人确认往下落；资格唯一＝xingchen；命名＝`vX.Y.Z`＋`vX.Y.Z-rc.N`；正式正文三节；与 P1-51／双层文案边界写清 |
