# UAT-SUITE-BUDGET-CONTINUITY — 问询预算触顶不断用（自动续窗）

| 元数据 | 内容 |
|---|---|
| Suite ID / 版本 | `UAT-SUITE-BUDGET-CONTINUITY` / **v1.0** |
| 日期 | 2026-11-28 |
| 总账 / 合同 | **REQ-0125** · [Spec](../../../../specs/lucy-20261128-question-budget-continuity-agent-context-spec.md) **v0.2** SC-BC-01–08 · [Plan](../../../../plans/lucy-20261128-question-budget-continuity-auto-escape-plan.md) |
| 目标 | 证明同问询 MCP 会话预算触顶后，在未显式调用 `lucy_continue_question` 时仍可自动续窗成交；审计／`_meta` 可区分自动续窗；真实 Claude Code 长问询不断用 |
| 运行环境 | 本机 demo Docker **lean**＋纯 MCP `:57881`；脚本臂（R0／BC-01／02）无条件必做；BC-07＝宿主有 `claude` 二进制时必做，缺则该臂 `SKIPPED`＋跑次披露；无浏览器臂（非 WebUI）；**≠** `scale`；**≠** QDS ST-03 |
| 压力档 | **lean**（默认 demo 水位）；**≠** 全局 `scale` 表水位门禁；**≠** `target-3m`；**≠** QDS／`UAT-SUITE-QUERY-DETAIL-STRESS` ST-03 整套 |
| 剧本 | [用例](cases.md) · [夹具](fixtures.md) · [跑次](runs/) |
| 判定 | [INDEX](../../INDEX.md) 为唯一结果事实源。当前 **PASS**（S5 复跑见 INDEX；前跑 2026-11-28 [跑次](runs/2026-11-28-cursor-claude-budget-continuity.md)）。开发台已 **S5 功能合同收口**（[收口记录](../../../../reviews/2026-11-28-req0125-s5-closure-record.md)）；≠ 可上线；缺 `claude` 时不得主张 Agent 臂已验 |
| mip | **exempt**（预算不断用语义；问询热路径时延归 `UAT-MIP-*`） |

## 与姊妹套件分工

| 套件 | 分工 |
|---|---|
| `UAT-SUITE-BUDGET-ESCAPE`（P1-74） | 显式 `lucy_continue_question` 主合同 |
| `UAT-SUITE-BUDGET-ANALYST-UX`（REQ-0122） | 并发／慢源／显式静默逃生（Agent 会调 continue） |
| **本套件** | Proxy **自动**续窗；禁止依赖 Agent 显式 continue；Claude Code 交叉验证 |

## 必做／可选

| 必做 | 可选 |
|---|---|
| UAT-BC-R0、UAT-BC-01、UAT-BC-02（无条件）；UAT-BC-07（宿主有 `claude` 二进制时必做；缺二进制＝该臂 `SKIPPED`＋跑次明示，不得主张「Agent 臂已验」） | UAT-BC-03、UAT-BC-04、UAT-BC-05（demo 翻环境）、UAT-BC-06；SC-BC-08 画像文档臂 |

## 判定口径

1. **成交**：计费 `lucy_query` 成功返回事实行（或合法空结果），不得以 `question_budget_exhausted` 断用主路径。
2. **禁止** vitest／CR 冒充必做臂；单测仅可作可选／旁证。
3. **同桶**：必做 BC-01／07 须在**同一 MCP session** 内越过 60 次；`claude -c` 新开 session 不得冒充同桶。
4. 跑次不得写入 Bearer／密码明文。

## 边界

- 档位 **lean**；**≠** 全局 `scale`／`target-3m` 表水位门禁。
- **≠** QDS／`UAT-SUITE-QUERY-DETAIL-STRESS` ST-03 整套压力 PASS；QDS 挂钩可另窗。
- 不主张可上线；开发台 S5 收口史实见 INDEX／收口记录，本套件 PASS **≠** 可上线。
