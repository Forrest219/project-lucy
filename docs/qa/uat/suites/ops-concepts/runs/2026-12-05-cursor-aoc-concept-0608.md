# 2026-12-05 Cursor — REQ-0170 同候选 UAT-OPS-CONCEPT-06／08

| 项 | 内容 |
|---|---|
| 范围 | UAT-OPS-CONCEPT-08（Wave-1→概念写扩权）；UAT-OPS-CONCEPT-06（非故障臂：首次授写／吊销重签／旧钥拒绝／失权重授／共享 Role；故障臂 step5） |
| 环境 | 隔离 `lucy-aoc-req0170`＠WebUI `http://127.0.0.1:55181`／MCP `http://127.0.0.1:57886/mcp`；同候选 [LCR-07A／B／C](../../lucy-config-control-plane-role/runs/2026-12-05-cursor-aoc-lcr-07abc.md) |
| 证据 | [concept-0608-probe.json](2026-12-05-cursor-aoc-concept-0608/evidence/concept-0608-probe.json)（无明文 Token／密码） |
| 总判定 | **CONCEPT-08＝PASS**；**CONCEPT-06 非故障＝PASS WITH GAP**；**CONCEPT-06 step5／LCR-07B＝BLOCKED**。**AOC-18 仍 BLOCKED**。≠ 功能合同收口 |

## 结果

| 用例 | 结果 | 说明 |
|---|---|---|
| UAT-OPS-CONCEPT-08 | **PASS** | Wave-1 Agent 有效 Token 冻结后：Ops 加概念写 → `OWNER_REQUIRED`、ACL 未写；Owner 扩 `aoc_lcr07c_cwrite` **未吊销** → **同 Token** initialize＝200，`tools/list` 同时见 Wave-1＋三项概念写；`lucy_ops_concept_scan`／`set_canonical`／`reject` 的 `dry_run` 均返回 `mode=preview`＋`plan_id`／`confirm_digest`（非空计划假通过）。反向概念写→Wave-1 由同候选 **LCR-07C PASS** 覆盖 |
| UAT-OPS-CONCEPT-06（非故障） | **PASS WITH GAP** | 仅数据面（`demo_readonly`）与仅概念只读（`aoc_lcr07c_cro`）未吊销首次授概念写均 `FIRST_GRANT_TOKENS_NOT_REVOKED`；吊销→授予→重签后新钥可见三项写工具且 preview 合法；旧钥 initialize＝401；失全部写权后再授仍拒绝未吊销。共享 Role 两 Agent 未吊销整笔拒绝（blocking 两 Agent），吊销后授予成功、两新钥均见写工具、旧钥 401。**GAP**：完整签发／授予并发双提交竞态未单独编排（仅覆盖「先签后授拒绝／先吊销授后再签成功」两顺序） |
| UAT-OPS-CONCEPT-06 step5（故障） | **BLOCKED** | 本镜像无 UAT 可达吊销持久失败／ACL·运行确认失败／终态未确认注入（`/api/admin/fault` 等 404）；不得以单测代替 |
| LCR-07B（同候选对照） | **BLOCKED** | 与 [07abc](../../lucy-config-control-plane-role/runs/2026-12-05-cursor-aoc-lcr-07abc.md) 一致；本跑次复核无新注入钩子 |

## 对 AOC-18 的影响

**仍 BLOCKED**，但同候选依赖有进展：

| 依赖臂 | 本跑次／同候选状态 | 对 AOC-18 |
|---|---|---|
| LCR-07A | PASS WITH GAP（既有） | 部分解锁 |
| LCR-07C | PASS（既有）＝概念写→Wave-1 | 已解锁 |
| **CONCEPT-08** | **PASS（本跑次）**＝Wave-1→概念写 | **已解锁** |
| **CONCEPT-06 非故障** | **PASS WITH GAP（本跑次）** | 首次授写／吊销／共享 Role 有证；并发竞态 GAP |
| LCR-07B | BLOCKED | **仍挡** |
| CONCEPT-06 step5 | BLOCKED | **仍挡** |
| SC-23 整包 | 故障臂缺证 | 不得因本跑次主张 SC-23／AOC-18 PASS |

**Unlocked vs still BLOCKED（摘要）**

- **Unlocked**：双向扩权（08＋LCR-07C）；数据面／概念只读→概念写首次转换与旧钥拒绝；共享 Role 多 Agent 整笔拒绝／吊销后授予；概念写工具合法 preview。
- **Still BLOCKED for AOC-18**：故障注入矩阵（LCR-07B＋CONCEPT-06 step5）；完整并发双提交竞态（记 GAP，不冒充 PASS）。

## 夹具（本候选新建／复用）

- Roles 复用：`aoc_lcr07c_cwrite`／`aoc_lcr07c_cro`；新建共享：`aoc_concept06_shared`
- Agents 新建：`aoc_concept08_wave1`；`aoc_concept06_data`／`aoc_concept06_cro`／`aoc_concept06_m1`／`aoc_concept06_m2`
- 未改 `demo_agent`／`demo_config`；未重启 Docker；未跑 MIP；未改 INDEX／Spec／backlog

## 非结论

- 不以本跑次主张 ops-concepts 整套 PASS、SC-23 PASS 或 REQ-0170／AOC-18 PASS。
- 首轮 revoke 曾因 DELETE 误带空 JSON body 失败（`FST_ERR_CTP_EMPTY_JSON_BODY`）；修正后 v2 臂为有效转换证据（见 probe `*_v2` 字段）。
