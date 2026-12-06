# 2026-12-06 Cursor — REQ-0170 Phase 3b（AOC-12／17／18 差集解锁）

| 项 | 内容 |
|---|---|
| Suite / REQ | `UAT-SUITE-ENTERPRISE-AOC-ROLES` / **REQ-0170** |
| 范围 | Plan Lane U／Phase 3b：重判并尝试解锁 **AOC-12／18**；复核 **AOC-17**；不重跑已 PASS 的 R0／W-A／W-C／AOC-06 |
| 环境 | 隔离 `lucy-aoc-req0170`；WebUI `http://127.0.0.1:55181`；MCP `http://127.0.0.1:57886/mcp`（**未**写共享 Demo `55176`；**未**动 Stack-S／AWL） |
| 候选／健康 | Docker **healthy**；`/api/health` ok；`lucyVersion=0.40.0`；`gitSha=8214d4b9…`；`gitDirty=true`；ktx ready；policy healthy；Owner／Ops（`aoc_owner`／`aoc_ops`）登录成功 |
| 镜像 | **未对齐 digest D**。运行中容器 Image=`sha256:50d6901c2c94…`（启动后 host 已把 `project-lucy:demo` 重标到 D=`sha256:467d92300bea…`）。按授权**禁止无授权 rebuild／recreate**，本跑次保留现栈并诚实登记 digest 差 |
| 证据 | [evidence/](evidence/)（[phase3b-probe](evidence/phase3b-probe.json) · [environment](evidence/environment.json) · [fault-probe](evidence/fault-probe.json) · [agents-snapshot](evidence/agents-snapshot.json)） |
| 上游指针 | [wb-remain-unlock](../2026-12-05-cursor-aoc-wb-remain-unlock.md) · [aoc12-mip](../2026-12-05-cursor-aoc12-mip.md) · [aoc17](../2026-12-05-cursor-aoc17.md) · [LCR-07ABC](../../lucy-config-control-plane-role/runs/2026-12-05-cursor-aoc-lcr-07abc.md) · [concept-0608](../../ops-concepts/runs/2026-12-05-cursor-aoc-concept-0608.md) · [seed-candidate](../../mcp-inquiry-performance/runs/2026-12-05-cursor-aoc12-seed-candidate.md) |
| 总判定 | **AOC-17＝PASS（维持）**；**AOC-12＝BLOCKED（维持）**；**AOC-18＝BLOCKED（维持）**。整套仍 **NOT PASS**。开发台仍 **S4**。**不建议整套收口／升 S5**。≠ 功能合同收口；≠ 可上线 |

## 用例重判

| 用例 | 原 | 本跑次 | 说明 |
|---|---|---|---|
| AOC-17 | PASS | **PASS** | 同候选夹具 `aoc_sc20_explorer` 仍在（roles=`demo_readonly`）；前跑 [aoc17](../2026-12-05-cursor-aoc17.md) 步骤 1–8 证据继续有效；本轮未改写受试主体 |
| AOC-12 | BLOCKED | **BLOCKED** | SEED 候选仍 `status=SEED_ONLY`；`acceptedBy=null`；**无** `baselines/LATEST.json`；相对门禁未跑。未获委托人具名 `acceptBaseline` 口令，**禁止自晋级** |
| AOC-18 | BLOCKED | **BLOCKED** | 复探全部候选故障注入路径 **GET／POST＝404**（见 [fault-probe](evidence/fault-probe.json)）。LCR-07B／CONCEPT-06 step5 仍无 UAT 可达注入；不得以单测冒充。同候选非故障臂（概念 08 PASS／06 非故障 PASS WITH GAP／LCR-07A／07C）维持既有解锁，**故障矩阵仍挡出口** |

## 阻塞项（诚实）

1. **AOC-12**：须委托人审阅 SEED 候选并具名接受 → 写 `LATEST.json` → 同指纹再跑两组相对门禁。
2. **AOC-18**：须产品侧提供 UAT 可达故障注入（吊销持久失败／ACL·运行确认失败／终态未确认；含重启收束）并另获开发授权落地后，同候选重跑 LCR-07B＋CONCEPT-06 step5。
3. **digest D 对齐**：现栈≠D；若要对齐须**明示授权** recreate／换标（保留卷），本 Phase 3b **未**执行。

## 未做（禁区遵守）

- 未写 `55176`；未重启／重建 AWL；未改运行代码；未 git commit；未升 S5；未自晋级 MIP `LATEST.json`。

## 非结论

- 不以本文件主张套件 PASS、功能合同收口或可上线。
- AOC-17 已绿不构成 12／18 解锁；故障注入缺失 → AOC-18 保持 **BLOCKED**。
