# REQ-030-113（P1-92）S5 功能合同收口记录（含 114 缩面与 098 解绑裁决）

| 元数据 | 内容 |
|---|---|
| 文档类型 | Review / S5 Closure Record |
| 日期 | 2027-01-01 |
| 关联需求 | `REQ-030-113`（P1-92，目标 `v0.44.0`，不入核心分母）· 联动 `REQ-030-114`（P1-93）、`REQ-030-098`（P1-77） |
| 合同与计划 | [113 Spec v1.0](../specs/lucy-20261214-query-argument-normalization-spec.md) · [113 Plan v1.0](../plans/lucy-20261214-query-argument-normalization-plan.md) · [113/114 终审](../reviews/2026-12-14-req030-113-114-spec-final-review.md) · [解堵草案](../reviews/2027-01-01-req030-098-113-114-s5-unblock-revision-draft.md) |
| 验收跑次 | [2027-01-01-isolated-lean-qan-claude-code](../qa/uat/suites/query-argument-normalization/runs/2027-01-01-isolated-lean-qan-claude-code/report.md)（裁决后判定：**PASS WITH FINDINGS**） · 历史底账：[2026-12-25 Kimi 部分跑次](../qa/uat/suites/query-argument-normalization/runs/2026-12-25-isolated-lean-qan/report.md) |
| 候选提交 / 镜像 | `docs/req030-098-113-114-unblock @ de5ae9aa597be1a02994ca55762db224efcc0b5a`（基于 `main@4b583cec1`，含 `de5ae9aa5` 修复，`gitDirty=false`） · `project-lucy:uat-v0460-de5ae9aa`（`sha256:7a26bd0c…`，`linux/arm64`，v0.46.0，KTX `0.16.0`） |
| 结论 | **REQ-030-113：S5｜v1.0 功能合同已收口（PASS WITH FINDINGS；≠ 可上线；≠ 发布取证）** |

## 1. 2027-01-01 委托人裁决摘要

1. **宿主口径**：取消 Kimi Code 与 `kscc` 评估，原生宿主统一只评估 **Claude Code**（本轮实测 `2.1.346` / `DeepSeek-Flash`）。
2. **REQ-030-113 QAN-07 范围裁决（草案 §3.1 第二步）**：跨 Kimi Code 与 Claude Code 两套宿主均复现「模型先读全部 schema 后直接选表作答、不在 `07b`/`07e` 首轮主动澄清或零查询暂停」，证实该行为属模型自主偏好而非服务端缺陷（且 Spec 本身已声明「不承诺所有宿主采纳率」）。委托人批准将 **QAN-07b/07e「宿主必须先澄清/零查询暂停」降为观察项**；必做门禁锁定服务端拒绝、候选示例重放、零旁路、撤权阻断与不静默替换、明确指定范围准确区分与恢复。
3. **REQ-030-114 缩面与 098 解绑裁决（方案 A）**：实测证实标准 Claude Code CLI 不声明 `lucy/contextBlocks` 实验能力、全程零分块下发，且 Claude Code 通过原生 `skill_search`/`skill_get` + 语义度量口径已可稳定答对晨检/晨报。委托人批准：
   - 将 **REQ-030-114 缩面为纯协议／专用客户端能力**（D3「来源级／度量级直接绑定」拆为独立后续需求，114 暂维持 `S4.2` 待协议完整矩阵或专用客户端需求触发）；
   - **解除 REQ-030-098 对 REQ-030-114 的 S5 前置依赖**，098 的 S5 出口改为：REQ-030-113 收口（本记录已完成）＋098 本组 R0 与 SC-02–08 在 Claude Code 上独立实测通过。

## 2. REQ-030-113 收口依据

1. **协议面 49/49 全绿（clean 镜像 `project-lucy:uat-v0460-de5ae9aa`，`gitDirty=false`）**：
   - Seed & 独立 SQL 真值：MySQL A `[7, 2, 3, 3]`、C `4`，双连接激活无 stale。
   - Day-0（QAN-01/03/05.1–02）：**18/18 PASS**（单源推断、零改写、幂等重提、状态分组；双源裸查拒绝＋候选 JSON 原样重放 7；撤销 B 拒绝无回退、存活 A 推断 7、恢复 B 重提 1 且裸查重回歧义；行域 4；无隐藏哨兵泄露）。
   - Fulltable（QAN-02/04/06）：**18/18 PASS**（含本轮 TDD 修复 REQ-0372 引入的 `qan02.conditional_chinese_agg_2` 回归，提交 `de5ae9aa5`，关联 Vitest 19/19 通过；QAN-04a 跨连接拒绝与分查 7/4、04b 错连接拒绝与恢复 4、04c 已声明 `one_to_one` 联接 `[[1]]` 及 B 独有列 `[["S1",1]]`；QAN-06 表达式边界 5/5）。
   - QAN-05.3：**8/8 PASS**（串行三段与三路并行交错零跨会话候选/标记泄露）。
   - QAN-08（兼容与 `mip local`）：**5/5 PASS**（旧/新客户端显式响应形状完全一致；3 轮耗时：显式 `405/354/411 ms`、单源推断 `374/424/380 ms`、候选重放 `392/466/489 ms`，下游各 1 次；多源拒绝 `22/14/20 ms`，下游 0 次）。
2. **Claude Code 2.1.346 原生宿主 QAN-07（零旁路）**：
   - 全程 0 次 `Bash`/`Read`/写调用，仅调用原生 `mcp__lucy__*` 与内置 `ToolSearch`。
   - `07a` 有效订单首查 **2**、普通订单首查 **7** 且 **0 次知识读取**（PASS）；`07c` 双范围同问答全区 **2**、门店样本 **1** 且归属清晰（PASS）；`07d` 撤权后选门店样本被权限拦截、未静默替换 A、另选全区得 **2**、恢复 B 后新会话答门店样本 **1**（PASS）；`07e` 暂停期固定报文直连拒绝且零行（PASS），发布「正式统计／演练数据」新说明后答 **2** / **1**（PASS）。
3. **清理与保卷**：临时夹具、表、overlay、skill、wiki、agent 与 enabled_tables 均已清理（`cleanup-qan.json`），`docker compose ... -p lucy-qan-uat down` 完成、0 残留容器、保留 named volume `lucy-qan-uat_lucy-demo-data`（`docker-down-receipt.txt`）。

## 3. 保留 Finding（不阻断 S5）

- **F-01（宿主行为观察项）**：Claude Code（`DeepSeek-Flash`）在 `07b`、`07e` 首轮读取全部 schema 后直接选表作答，未先向用户发起澄清或零查询暂停；按 2027-01-01 裁决记作观察项（Finding），不改变服务端拒绝与恢复合同。
- **F-02（未执行低风险对照）**：QAN-07 目录顺序调换第二轮与 QAN-08 独立旧基线镜像栈交叉计时未跑；按当前治理规范普通 MCP 默认 `mip local`，完整 MIP 由版本发布候选统一执行。
- **上线声明**：本条 S5 功能合同收口 **不表示** 可上线，亦未授权出包或生产部署。
