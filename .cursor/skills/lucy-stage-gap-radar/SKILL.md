---
name: lucy-stage-gap-radar
description: >-
  Explores project-lucy specs currently at S3/S4, reports their current stage
  and status, and computes the gap to S5 (test-bed PASS + runs evidence +
  closure record). Use when the user asks 哪些 spec 卡在 S3/S4、S3/S4 清单与现状、
  推进到 S5 缺什么、stage gap radar、what is blocking S5, or a release-gap
  inventory, inside the project-lucy repo.
---

# Lucy 阶段缺口雷达（S3 / S4 → S5）

把「当前有哪些 Spec 停在 S3、S4，各自现状，离 S5 还差什么」做成一次可复跑、可交叉验证的只读盘点。

## 何时用 / 何时不用

**用：** 用户问 S3/S4 清单与现状、推进到 S5 的缺口、哪些项卡住、release-gap / stage-gap 盘点。

**不用：** 单一 Spec 的深入评审、UAT 跑次执行、状态变更/收口落盘（那要按 `docs/governance/DEVELOPMENT.md` 正式流程）。

## 前置校验（必须）

只在 project-lucy 仓库根运行。三件真源须存在，缺一即停并说明：

- `docs/specs/`
- `docs/qa/uat/INDEX.md`
- `scripts/pm/release-gap-radar.mjs`

```bash
cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
test -d docs/specs && test -f docs/qa/uat/INDEX.md && test -f scripts/pm/release-gap-radar.mjs || echo "NOT in project-lucy root"
```

## 真源与口径（不要混用）

| 层 | 真源 | 说明 |
|---|---|---|
| 阶段 | Spec 头部 `\| 阶段 \| <CODE> \|` | **唯一 SOT**；本雷达只看 `S3`／`S4`／`S4.1`／`S4.2` |
| 状态 | Spec 头部 `\| 状态 \| … \|` | 一行散文现状 |
| 测试结果 | `docs/qa/uat/INDEX.md` | UAT 唯一 SOT |
| 派生分档 | `node scripts/pm/release-gap-radar.mjs` | 按 INDEX 把头部 `S4` 联表派生为 `S4.1`（NOT RUN/BLOCKED）或 `S4.2`（FAIL/NOT PASS） |

历史变更行、Changelog、复核快照、实施笔记 **都不是**现值。

## S5 准入门槛（这就是「gap」的定义）

产品需求从 S4 晋级 S5 必须同时满足：

1. 测试台 `INDEX.md` 对应必做套件实测 `PASS` / `PASS WITH GAP` / `PASS WITH FINDINGS`；
2. 有 `runs/` 落盘跑次证据；
3. 补齐收口记录。

纯工程门禁／无产品运行时改动项：以单测或出口记录代替套件。

口径红线：**功能合同收口 ≠ UAT PASS ≠ 可上线**。gap 只算 S5 准入，不把「可上线／发布取证」当 gap。

## 工作流

0. 每次**现扫**，不要复用上一轮清单（仓库在演进，随时有项晋级）。
1. 扫阶段并导出：`bash .cursor/skills/lucy-stage-gap-radar/scripts/scan-stage-gaps.sh`
2. 每条取头部 `状态` 行（脚本已输出，或按下述内联命令）。
3. 取主 REQ（读 `功能编号`／`稳定 ID` 行），再 grep INDEX 找套件与最近结果。
4. 跑实时雷达做交叉验证与汇总数字：`node scripts/pm/release-gap-radar.mjs`
5. 按「输出模板」产出分组报告。

内联等价命令（脚本不可用时）：

```bash
# 阶段（只匹配表格行，取第 3 列）
for f in docs/specs/*.md; do
  stage=$(awk -F'|' '/^\| *阶段 *\|/ {gsub(/^[ \t*]+|[ \t*]+$/,"",$3); print $3; exit}' "$f")
  case "$stage" in S3|S4|S4.1|S4.2) echo "$f|$stage";; esac
done | sort -t'|' -k2

# 状态
awk -F'|' '/^\| *状态 *\|/ {gsub(/^[ \t]+|[ \t]+$/,"",$3); print $3; exit}' docs/specs/<file>.md

# 主 REQ + INDEX 交叉
grep -nE 'REQ-XXXX|SUITE-NAME' docs/qa/uat/INDEX.md
```

## 陷阱（必读）

- **全文 `grep 阶段` 会误命中正文**（例如 question-budget Spec 里的「Plan S3」）。必须匹配 `| 阶段 |` 表格行并取第 3 列。
- 头部「阶段」是 SOT；Plan 状态行、`docs/README.md`／`docs/plans/README.md` 索引、需求池「阶段」列只是同码镜像。冲突以 Spec 头部为准。
- `pm:gaps` 的 `S4.1`／`S4.2` 是**测试台派生**，可能与头部字面 `S4` 不同；报告同时给「头部字面」与「派生」两种，不要二选一。
- **附件型 Spec**（如 `lucy-20261124-p175-degraded-read-ui-contract-spec.md`）不另立状态，跟随主 Spec（同 `REQ-030-096`）；不要重复计数或单列 S5。
- 只读探查默认；除非用户明确要求，不改状态、不写文件、不提交。
- 已收口项会随时晋级（示例：`REQ-0151`、`REQ-0183` 已从 S4 晋级 S5）。每次现扫，别抄旧表。
- gap 只列「未达 S5 准入门槛的必做证据」；可选分支、发布取证、客户现场不在主 gap 表。

## 输出模板

1. **概览**：总数 + 分档计数（S3／S4／S4.1／S4.2），并注明 `pm:gaps` 实时数（红/黄、S5 收口比例）与「本轮较上轮出清/晋级」。
2. **每档一张表**：`REQ | Spec（可点击仓库内路径） | 现状（阶段 + 关键测试台判定/跑次链接） | 推进 S5 的 gap`。
3. **结尾要点**：最硬阻塞、依赖解耦、轻量可快收项、本轮出清项。

Spec 路径用仓库相对路径（如 `docs/specs/lucy-…-spec.md`），便于点击；不要写 `file://`/URI。
