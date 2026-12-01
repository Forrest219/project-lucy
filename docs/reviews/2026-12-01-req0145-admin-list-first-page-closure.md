# REQ-0145 治理列表第一页打开 — 功能合同收口记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0145 治理列表第一页打开 — 功能合同收口记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-01 |
| 撰写人 | Kscc (Claude) |
| 委托人 | xingchen |
| 基于材料 | UAT-SUITE-ADMIN-LIST-FIRST-PAGE 跑次（inbox/alp-uat/）、Spec SC-01–SC-08、实施提交 3713dd9d/e5951941/309f29dc |
| 适用范围 | 功能合同收口（S5）取证；不表示可上线 |
| 输出位置 | docs/reviews/2026-12-01-req0145-admin-list-first-page-closure.md |
| 稳定 ID | REQ-0145 |

## 收口判定

SC-01–SC-08 对应 ALP-01–08 于 2026-12-01 23:39 在本机 Docker 规模档（compose-lucy-1，seed 20261123，基线全项 PASS）实跑通过，套件 verdict **PASS（8/8）**。判定器：`scripts/uat/admin-list-first-page.mjs judge`；回执与判定证据：`inbox/alp-uat/receipts.json`、`inbox/alp-uat/verdict.json`。

## 关键实测（Chrome 158 前台 1920×1080，headed）

| 指标 | 实测 | 红线 |
|---|---|---|
| agents 第一页解码 | 52,790 B | ≤65,536 B（SC-01） |
| roles 第一页解码 | 35,605 B | ≤65,536 B（SC-03） |
| tokens / ops-steps 第一页 | 21,622 B / 50 行 | ≤50 行 |
| 五页行数 | 均 50 行 | ≤50 行 |
| 压缩 | agents/tokens/roles/ops-steps 均 br | 客户端接受时压缩 |
| ALP-06/07 | direct open 与侧栏五页：名单请求与路由脚本重叠且不重复 | SC-06/SC-07 |
| ALP-08 | 已授权 MCP 问数成功（lucy-demo-agent-token），详情/刷新入口可用 | SC-08 |

## 实现与修复轨迹

- `58c8aeb3`/`b8c40048` 分页主体；`b7eab911` ops-steps 服务端筛选；`0571fc91` 分页 400 迁移提示
- `e5951941` S4 登记＋裁决落档＋ALP 跑器入库
- `3713dd9d` pending 分支退役（委托人裁决）；`309f29dc` 名单行裁剪至列表级契约（第一页解码收敛 64KiB，设计 inbox/20261201-req0145-alp-c-class-fix-design.md v1.1）
- 失败回路记录：首轮 7/8（采集口径＋MCP token 失效）→ 修正后 8/8

## 遗留（不阻塞本条收口）

- ALP 跑器 `browser` 子命令为单次全量采集，未做跑次固化归档（证据已落 inbox/alp-uat/）
- compose-lucy-1 周期性重启（ExitCode 0、非 OOM）另立排查项
- S5 ≠ 可上线：发布取证按 DEVELOPMENT 另走 X_REL
