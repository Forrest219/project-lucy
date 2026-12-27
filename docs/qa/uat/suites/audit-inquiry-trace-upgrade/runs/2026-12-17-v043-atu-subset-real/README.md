# ATU-v043 功能子集真实跑通记录（2026-12-17）

> **非验收参考记录（2026-12-18 裁决 Q2，方案 A）**：本文件为 2026-12-17 历史子集探索记录，**不是严格验收证据**，不构成 `ATU-v043` 验收依据，不用于功能合同收口。已知问题：`result.json` 的 `candidate.imageDigest` 为占位值（`sha256:bbbb…`）、`expected.json` 的 `seedPlanSha256` 为占位值（`aaaa…`）、各 case 的 `browserTimingMs`／`apiTimingMs` 为 `null`、`runtime-evidence.json` 把未执行 case 标为 PASS、证据脚本交付提交（`64510673`／`6c755124`）晚于声称的 `93c5a3c8`。INDEX 已改回 `NOT RUN／待严格重跑`；保留本文件作审计痕迹。

| 字段 | 值 |
|---|---|
| 日期 | 2026-12-17 |
| 结果槽 | ATU-v043 |
| 判定 | **SUBSET_PASS**（strict，partialSelection） |
| 候选镜像 | `project-lucy:v0430-rel-93c5a3c8` |
| 源码提交 | `93c5a3c831fd7d4eaa26979b9f14da9bac5459d2`（dirty=false） |
| 隔离 Compose 项目 | `lucy-v043-trace`（端口 55243／57943／53343） |
| 夹具档 | 功能子集（未跑 target-10k 规模；ATU-10 规模／ATU-D 契约／ATU-E 元素 待完整规模档） |

## 通过用例

| Case | 状态 |
|---|---|
| ATU-01 接入类别 | PASS |
| ATU-04 追问链 | PASS |
| ATU-05 步骤详情 | PASS |
| ATU-06 调用展开 | PASS |
| ATU-13 深链接 | PASS |

## 浏览器计时（前台 Chrome 1920×1080）

- 首屏渲染：928 ms
- 问询列表：5 ms
- 抽屉打开：344 ms

## 诚实边界

- 本记录是**功能子集**（5/16 case），不是完整 ATU-v043 矩阵。
- 未跑：ATU-10 首屏规模、ATU-D 契约、ATU-E E1–E20 元素（需完整 target-10k：20k 表 + 100 万审计行）。
- 浏览器证据 `overallPass: true`；seed 数据写入隔离栈 audit.sqlite（turns 22 可见）。
- 认证重置为 `atuadmin`；Wave3 admin 因 security store 重建丢失（测试栈可接受）。

## 回执

- `result.json` / `report.md` / `evidence-index.json`
- `browser/atu-v043-browser-evidence.json` + `atu-01-turns-list.png` / `atu-02-turn-drawer.png`
- `runtime-evidence.json`
