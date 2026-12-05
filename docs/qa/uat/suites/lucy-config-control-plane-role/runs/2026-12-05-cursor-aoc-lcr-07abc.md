# 2026-12-05 Cursor — REQ-0170 同候选 LCR-07A／07B／07C

| 项 | 内容 |
|---|---|
| 范围 | LCR-07A（竞态／失权重授／陈旧预览）、LCR-07B（故障矩阵）、LCR-07C（概念写→Wave-1 扩权 vs 概念只读→首次 Wave-1） |
| 环境 | 隔离 `lucy-aoc-req0170`＠`http://127.0.0.1:55181`／MCP `57886`；同候选 [LCR dep](2026-12-05-cursor-aoc-lcr-dep.md) |
| 证据 | [lcr07abc-probe.json](2026-12-05-cursor-aoc-lcr-07abc/evidence/lcr07abc-probe.json)（无明文 Token／密码） |
| 总判定 | **LCR-07A＝PASS WITH GAP**；**LCR-07B＝BLOCKED**；**LCR-07C＝PASS**。**整套 LCR 仍非 PASS**。≠ 功能合同收口 |

## 结果

| 用例 | 结果 | 说明 |
|---|---|---|
| LCR-07A | **PASS WITH GAP** | A1 凭据先提交→`FIRST_GRANT_TOKENS_NOT_REVOKED`，吊销后授予成功，旧 Token initialize＝401；A2 Ops 签发／续期／吊销均 `OWNER_REQUIRED`；A3 失权后再授同拒绝／吊销后成功；A5 陈旧 `previewToken`／bov→`VERSION_CONFLICT`，新鲜提交仍拒绝未吊销。**GAP**：共享 Role 多 Agent 整笔拒绝臂（A4）本跑次 Role PATCH 未再现 `FIRST_GRANT_*`（需复核绑定／Role 初态）；Owner renew 遇 `EXPIRES_AT_NOT_EXTENDED`（非本条主断言） |
| LCR-07B | **BLOCKED** | 本镜像无 UAT 可达故障注入（revoke 持久失败／ACL 确认失败／终态未确认）；不得以单测代替。B1–B4 **NOT RUN**（含重启） |
| LCR-07C | **PASS** | C1：概念写 Agent 有效 Token 经 Owner 扩 Wave-1，**同 Token** initialize 仍 200，`tools/list` 同时见 Wave-1＋概念写；Ops 扩权 `OWNER_REQUIRED`。C2：概念只读→首次 Wave-1 未吊销拒绝，吊销后授予成功 |

## 对 AOC-18 的影响

- LCR-07A／07C 同候选独立结果已具备（07A 带 GAP）。
- **AOC-18 仍 BLOCKED**：缺 **LCR-07B**；且需概念套件 **SC-23／UAT-OPS-CONCEPT-06／08** 同候选独立结果（本臂不替代）。

## 夹具（本候选新建／复用）

- Agents：`aoc_lcr07a_a0`／`m1`／`m2`／`a5`；`aoc_lcr07c_cwrite_agent`／`aoc_lcr07c_cro_agent`
- Roles：`aoc_lcr07a_shared`；`aoc_lcr07c_cwrite`／`aoc_lcr07c_cro`
- 管理面写入须 `dryRun`→`previewToken`＋`operationId`；Agent PATCH 正文为 `patch.roles`（非 `agent.roles`）

## 非结论

- 不以本跑次主张 LCR 整套 PASS 或 REQ-0161／0170 S5。
- 未跑 AC11／MIP；未改产品运行代码。
