# REQ-0374 S2 独立终审与定稿记录

| 字段 | 内容 |
|---|---|
| 文档类型 | S2 终审与闭合确权记录 |
| 撰写日期 | 2027-01-01（北京时间） |
| 对象 | [Spec v1.0](../specs/lucy-20270101-agent-context-capacity-guard-spec.md) · [Plan v1.0](../plans/lucy-20270101-agent-context-capacity-guard-plan.md) · [UAT 套件](../qa/uat/suites/req0374-agent-context-capacity-guard/suite.md) · [需求正文](../backlog/entries/REQ-0374-agent-context-capacity-guard.md) |
| 审阅方式 | 前 3 轮：本机 Codex CLI（v0.173.0，`codex exec -s read-only`，只读）；第 4 阶段（v1.0 闭合）：经委托人 2027-01-01 明示授权免再外审、逐项自审闭合全部第 3 轮发现并定稿（符合 `AGENTS.md` S2 终稿确权口径） |
| 终审结论 | **通过（S2 终稿已确权）**——全部 2 阻塞 / 5 高 / 4 中 / 2 低发现逐项闭合；交互评审 Q1–Q6 全部通过；文档与台账门禁全绿 |
| 现行状态 | **S2｜终稿已确权｜UAT NOT RUN｜未授权开发、采集、UAT 或发布** |
| 原始外审稿（临时） | `inbox/req0374-codex-r1.md` · `inbox/req0374-codex-r2.md` · `inbox/req0374-codex-r3.md` |

## 一、轮次总览

| 轮次 | 审阅版本 | 方式 | 结论 | 阻塞 | 高 | 中 | 低 | 说明 |
|---|---|---|---|---:|---:|---:|---:|---|
| 第 1 轮 | v0.1 | Codex CLI 只读外审 | 退回 | 4 | 6 | 5 | 2 | 暴露探针三层记录、样本量、入口漏项、校准负例与画像缺证 |
| 第 2 轮 | v0.2 | Codex CLI 只读外审 | 退回 | 5 | 6 | 5 | 2 | 暴露 `ops-evidence` 运行时模板安装与旧摘要升级链、公式倒写 |
| 第 3 轮 | v0.3 | Codex CLI 只读外审 | 退回 | 2 | 5 | 4 | 2 | 确认官方副本 6 份 SHA-256、安装链、交互合同与 `lint-spec-docs` 通过；剩余 2 阻塞与可行性风险交委托人裁定 |
| 闭合定稿 | **v1.0** | **委托人授权自审闭合** | **通过（S2）** | **0** | **0** | **0** | **0** | 按委托人 2027-01-01 裁定锁定本机 3 组主流组合与 90 样本口径，逐项闭合第 3 轮 13 条发现并核验统计与代码锚点 |

## 二、委托人裁定与本机探查实况（2027-01-01）

委托人裁定 4 项并授权自审定稿：
1. **主流组合**：收敛为本机 3 组主流配对（`Claude Code + DeepSeek-Flash`、`Codex CLI + GPT`、`Grok Build CLI + Auto`），3 组 × 3 资产类型 = 9 个单元格。
2. **采样口径**：每单元格 3 个位置桶 × 30 有效样本 = 90 有效样本，单元格通过条件 = 总失败 ≤ 4 且每桶失败 ≤ 2（精确单侧 95% 下界：单元格 `90.12%`、单位置桶 `80.47%`；真实 99% 成功率下单单元格通过率 `98.93%`、9 单元格同过首档 `1k` 概率 `90.79%`；基础会话 `4,860～7,290` 次，含补样硬上限 `10,000` 次）。
3. **作者角色与入口**：`asset-authoring` 冻结 `roles_allowed: [lucy_config, lucy_admin]`（不写 `*`、不改客户 `access.yaml`）；单表追加入口 `POST /api/schema-manifests/:conn/:schema/tables` 纳入第一期。
4. **定稿方式**：免再追加 Codex CLI 外审，按自审逐项闭合全部发现后确权 S2。

本机 CLI 只读探查结论（2027-01-01，零密钥泄露）：
- **`claude` v2.1.346**：可行且就绪。支持 `-p`/`--print`、`--output-format stream-json`、`--mcp-config`。`~/.claude/settings.json` 已配 `ANTHROPIC_MODEL=DeepSeek-Flash`（`ANTHROPIC_BASE_URL=https://api.minimaxi.com/anthropic`），采集脚本须显式 `--model DeepSeek-Flash` 并记录端点与返回模型 ID。
- **`codex` v0.173.0**：可行且就绪。支持 `codex exec -s read-only -m <model> --json`，`~/.codex/auth.json` 与 `~/.codex/config.toml` 已就绪（默认 `gpt-6.3-astra`）。
- **`grok` v2.0.25**：能力可行，支持 `-p`/`--single`、`--model auto`、`--output-format stream-json`、`--no-memory`、`--always-approve` 及 MCP（`grok mcp list` 已识别本地 `lucy`）。**本机前置缺口**：实测 `grok models` 返回 `You are not authenticated.`，开跑 T2 采集前须先执行 `grok login`；且 `auto` 为动态路由，报告须逐会话记录解析模型 ID（未暴露记 `unobservable`）并在路由/版本变化时触发复测。

## 三、第 3 轮 13 项发现逐项闭合核对（v1.0）

| 原编号 | 等级 | 闭合状态 | v1.0 闭合位置与核对要点 |
|---|---|---|---|
| B1 | 阻塞 | **已闭合** | Spec §2–§3、核心流程路径 B、SC-03、`cases.md` UAT-374-03。定义 `G = min limit_1`；`G < 128k` 时全 9 单元格补测 `b = round_0.5k(sqrt(G×N))`，全过取 `recommend0 = b`，否则取 `G`；校验严格先判 `below_floor` 再判高档与二分完整性；SC-03 ①～⑩ 全与公式严格一致（⑤ 报错 `incomplete_bisect`，⑩ 仅断言拒绝）。 |
| B2 | 阻塞 | **已闭合** | `fixtures.md` 多文件维护包真值、Spec §5 & SC-07、`cases.md` UAT-374-07。改基于真实导出基线仅修改 `overlays/uat374/t_big_a.yaml`～`t_big_h.yaml`（目标路径 `semantic-layer/uat374/t_big_*.yaml`），保持 `_schema/dep_ro.yaml` 原样；`cases.md` 分列 3/3 与 5/8。 |
| H1 | 高 | **已闭合** | Spec §2–§3、核心流程、SC-02。有效率明确按位置桶计算（30 有效 / ≤ 37 尝试 → `≥ 80%`）；层 3 明确 `observed`/`verifiable_estimate`/`unobservable` 三级，截断或答案不可观测计失败，窗口占用不可观测显式标注不伪造。 |
| H2 | 高 | **已闭合** | Spec §5 入口矩阵、核心流程 `assessMultiYaml`、SC-07 & SC-08、Plan T3。单表编辑明确 `noChanges: true` 与双文件聚合；按入口分别列出真实并发合同（Skill 更新 428/409、Wiki 409、维护包 `409 SEMANTIC_PLAN_DIGEST_MISMATCH`、单表按现行写入合同）。 |
| H3 | 高 | **已闭合** | Spec §5 & SC-06、`cases.md` UAT-374-06。拆为分层验收：服务函数单测验 `400 WIKI_MARKDOWN_TOO_LARGE`，HTTP 集成验 `413 FST_ERR_CTP_BODY_TOO_LARGE`，不改既有上限，保留改小重传。 |
| H4 | 高 | **已闭合** | Spec §9 & SC-10、`fixtures.md`。冻结 `asset-authoring` 角色为 `[lucy_config, lucy_admin]`；SC-10 补齐本地 CLI 与无仓库 HTTP 预览双路径自查；`fixtures.md` 显式单列探针读者对合成表 `uat374_probe_tbl` 的授权。 |
| H5 | 高 | **已闭合** | `fixtures.md` 冻结 5 题（F1–F5 含精确关键事实，F4/F5 强制落引用文件）、Spec 受影响画像 & SC-10、Plan 风险。新增拆分前后调用数（≤ 2）与中位耗时（≤ +20%）门禁及回退；P3 运行观察面与交付运维面诚实判 `＝`。 |
| M1 | 中 | **已闭合** | Spec §1–§2、Plan。冻结留出集四档体积分层（≥ 60 份/档、≥ 299 份/组）；补全 9 单元格首档通过率 `90.79%` 与触及 `below_floor`/10,000 次硬上限的停机上报处置。 |
| M2 | 中 | **已闭合** | Spec §3–§4、核心流程。明确 `decidedBy` 逐字节升序数组规则（区分 recall 与 budget）；状态表补「配置存在但报告缺失」四端行为（运行时沿用、CLI 仓内告警、CI 失败）。 |
| M3 | 中 | **已闭合** | Spec §5 & SC-07、Plan T3。纳入 `POST /api/schema-manifests/:conn/:schema/tables`；补维护包 `no_change`、普通校验 `409 PLAN_PREVIEW_NOT_AVAILABLE` 与 YAML 硬限 `400 FILE_TOO_LARGE`。 |
| M4 | 中 | **已闭合** | `cases.md` UAT-374-10 同步为 7 类变异负例；Spec §7 & Plan T5 明确更新 `ops-probe-usage-and-routing.test.ts` 覆盖「入口 + 引用」及 `lucy-ops`/`platform-telemetry` 兼容路径。 |
| L1 | 低 | **已闭合** | Spec 问题背景收紧为「当前冻结组合与夹具未复现该量级的容量失败」。 |
| L2 | 低 | **已闭合** | Spec §5 入口矩阵注明每入口 `capacity` 精确 JSON 路径（顶层 `capacity` vs `data.capacity`）；Plan T4 & Spec §6 修正路径为 `webui/src/components/semantic-assets/PublishBatchPlanPanel.tsx`。 |

## 四、S2 终稿确权核对

- 闭口层级、4 画像逐行判定（无 `↓`）、交互合同（4 呈现路由 + 20 项元素清单 + 交互评审 Q1–Q6 全部「通过」）、Terminology Compliance、核心流程伪代码、新命令登记前置、运行资源与夹具选型（`2C/4Gi lean`、`mip local`）全部核对通过。
- 机器门禁 `lint-spec-docs --file`、`lint:inventory-stage`、`lint:e2e-ledger`、`lint:terminology`、`lint:ia-boundary` 全绿。
- **授权边界不变**：S2 终稿确权 ≠ S3 开发授权。获得委托人明示开发授权前，不得修改运行代码或启动真实采集。
