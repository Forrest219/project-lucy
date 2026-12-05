# UAT-SUITE-OPS-CONCEPTS — 概念运维工具（Ops MCP）

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-OPS-CONCEPTS` |
| 合同版本 | 概念 Spec v0.7；2026-12-03 SYNC-05 文档映射定稿 |
| 总账 ID | **P1-11**／REQ-030-032；伴生修复 **P1-27**／REQ-030-048 |
| 目标 | 客户／运维场景：问数 Token 不可调概念运维工具；具备 `allow.ops` 的 Agent 可经 MCP 完成只读 list／scan（容器拆卷、内容根无 `scripts/`）；测后清理临时 Role／Agent |
| 合同回链 | [P1-11 Ops Spec](../../../../specs/lucy-20261109-concept-registry-lucy-ops-control-plane-spec.md)；[P1-27 代码根修复 Spec](../../../../specs/lucy-20261115-ops-concept-code-root-runtime-fix-spec.md)；勾连 [e2e-ledger](../../../../governance/e2e-ledger.md)（GAP-UAT-P1-11-RUNTIME） |
| cases | [cases.md](cases.md) |
| fixtures | [fixtures.md](fixtures.md) |
| runs | [runs/](runs/) |
| 最近执行跑次（历史范围） | [2026-11-15-cursor-p1-27-ops-retest](runs/2026-11-15-cursor-p1-27-ops-retest.md)＝**PASS**（R0／R0-FIX／01／02／03）；首跑 FAIL 保留为历史对照 |
| SYNC-02／05 新增范围 | UAT-OPS-CONCEPT-07 **NOT RUN**；[2026-12-05 AOC 同候选](runs/2026-12-05-cursor-aoc-concept-0608.md)：**08 PASS**、**06 非故障 PASS WITH GAP**、**06 step5 BLOCKED**；SC-23 因故障臂未齐 **不得 PASS** |

## 必做／可选

| 波次 | 必做 | 可选 |
|---|---|---|
| P1-11 首跑（已执行） | UAT-R0、UAT-OPS-CONCEPT-01、02、03 | UAT-OPS-CONCEPT-04 |
| **P1-27 修复复测**（历史已执行） | **UAT-R0-FIX**、UAT-OPS-CONCEPT-01、**02**、03 | UAT-OPS-CONCEPT-04；UAT-OPS-CONCEPT-05（运行时不可用信封，缺注入则 SKIPPED） |
| **SYNC-02／05 新增合同** | UAT-OPS-CONCEPT-07 仍 NOT RUN；06／08 见 [2026-12-05](runs/2026-12-05-cursor-aoc-concept-0608.md)；关联 AOC-18 | 故障臂未齐 ⇒ SC-23／AOC-18 不得 PASS |

## 复跑入口（后续执行方）

1. 读 [fixtures.md](fixtures.md) → [cases.md](cases.md)。  
2. **先**跑 `UAT-R0-FIX`：health `gitSha`＝含 P1-27 修复的提交且 **`gitDirty=false`**；`/data/lucy` **无** `scripts/`；`/app/scripts/concepts` 存在。不满足 → **STOP**，写 `BLOCKED`／不冒充 PASS（Spec SC-08／D7）。  
3. 顺序：01 → 02 → 03；04 默认 SKIPPED。  
4. 新跑次文件名：`runs/YYYY-MM-DD-<agent>-p1-27-ops-retest.md`；更新 [`INDEX.md`](../../INDEX.md) 最近跑次；关闭或保留 GAP-UAT-P1-11-RUNTIME 以 INDEX 为准。  
5. **禁止**用 vitest／CR／脏树书面确认冒充本套件 PASS；**禁止**为绿而往 `/data/lucy` 拷 `scripts/`。

## 边界

- 本套件主张 **Ops MCP 控制面** 客户场景 UAT，**≠** 可上线，**≠** 业务问数注入 canonical。  
- 临时资源 id／name 前缀必须为 `uat-ops-concept-`；测后必须清理。  
- 默认**不**对概念库做 set_canonical／reject commit。  
- P1-27 关闭的是部署态代码根装配缺口；不改写 P1-11 已收口的授权／审计合同语义。
- SC-23 的首次转换／并发／失败恢复由 06／08 验收，实例范围与只读分授由 07 验收；新增纯 MCP 合同不强制浏览器，跨用 AOC-21 的 WebUI 展示须另有前台浏览器与计时。
- 历史 PASS 仅属于具名跑次的旧用例。新增范围无跑次为 NOT RUN；行为错误为 FAIL，尝试后缺实现／夹具／故障注入证据为 BLOCKED，全部必做证据齐全才可判新增范围 PASS。
