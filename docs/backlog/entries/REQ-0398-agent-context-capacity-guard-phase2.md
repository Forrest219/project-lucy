# REQ-0398：Agent 上下文容量门禁二期（三档分级阻断、受审计豁免与写入口全覆盖）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0398` |
| 类型 | `需求` |
| 优先级 | `P1`（建议，待排期，不入既有核心分母） |
| 阶段 | `S0`（无独立 Spec 占位，仅留草稿线索） |
| 目标版本 | —（0.48.x 及以后评估） · [2027-01-02 规划](../README.md#plan-046-0102) |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。2027-01-01 委托人裁定：一期优化随 `v0.46.0` 发版，二期仅留 `S0` 草稿记录背景、实测依据与关联 Spec；进入开发前须按 `DEVELOPMENT.md` 完成需求澄清 → 独立 Spec → 配对 Plan → 终稿确权（S2）→ 委托人另发开发授权（S3） |

## 来源与背景

- **任务**：运维与业务建模人员经 WebUI 导入／编辑或经 MCP 控制面工具写入语义 YAML、业务 Wiki 与业务 Skill 时，需避免超出主流 Agent 客户端单次 MCP 回包截断墙的超大资产被静默落库，同时保证存量资产与确有业务必要的超限写入有清晰、受审计的逃生路径。
- **证据（复用 `REQ-0374` 一期 1,215 会话实测报告）**：
  - 2027-01-01 在隔离栈对三组真实 Agent＋模型（Claude Code + DeepSeek-Flash、Codex CLI + gpt-6.3-astra、Kimi Code CLI + k3.2-flash）完成 81 格 × 15 样本 = 1,215 次全矩阵探查（见[实测报告](../../reviews/2027-01-01-req0374-capacity-probe.md)与原始数据 `docs/reviews/2027-01-01-req0374-capacity-probe.json`）。
  - 实测发现真正的消费瓶颈不是模型标称窗口，而是 **Agent 客户端单次 MCP 工具回包截断墙（约 50,000 字符）**：Claude Code 与 Kimi Code CLI 在英文 `skill`／`semantic_yaml` `22.5k`～`32k estTokens` 与中文 `wiki` `64k estTokens` 处均 100% 触发 `host_truncation`（`0/15` 召回）；而 Codex CLI 在 `1k`～`128k` 全阶梯 `405/405` 无截断通过。
  - 一期（`REQ-0374`，`v0.46.0`）已落地统一最保守建议值 `recommendTokens = 4,000 estTokens`（约 12 KB UTF-8，`binding = "budget"`，`decidedBy = ["claude-deepseek"]`），并在 WebUI 预览／保存软提示、5 个 Ops 作者 Skills（`.cursor/skills/lucy-*`）及审查脚本、CI `lint:capacity` 门禁与 Help 手册选型指引中完成统一收口。
  - 一期遗留缺口：
    1. WebUI 仅设两档（`ok` / `advise`），超过 `16,000 estTokens`（约 48 KB UTF-8，实测悬崖红线）仍仅软提示，无法在误导入超大文件时阻断确认；
    2. 整源 Manifest 覆盖写入（`PUT /api/schema-manifests/:conn/:schema`）与 MCP 控制面写工具（如 `lucy_ops_source_import`）尚未返回统一容量评估回执；
    3. `cliffTokens`（`16,000`）尚未由 `derive-thresholds.mjs` 从探针报告 `recallLimit` 自动派生并落入 `webui/config/context-capacity.json`。
- **决定**：**留作二期草稿（`S0`），不纳入 `v0.46.0`**。待 `v0.46.0` 上线并收集一期软提示与 Ops Skill 真实使用反馈后，再评估立项节奏与三档阻断粒度。

## 任务与依据

- **用户／Agent 任务与主路径保护**：
  - 治理侧（管理员／运维／建模作者）通过 WebUI 导入或 MCP 写入维护语义 YAML、Wiki、Skill；消费侧（纯 MCP 问数 Agent）通过工具读取并消费这些资产。
  - 原有主路径：存量超限资产的读取、编辑与问数消费仍必须保持可达；硬门禁不得把合法用户或纯 MCP 场景变为无逃生的不可用（立项时须完整做 `docs/governance/user-personas.md` 四画像判定，凡判 `↓` 须配补偿路径与验收用例）。
- **愿景与规范依据**：
  - 契合[产品愿景](../../governance/vision.md) §1／§5／§6（受治理的业务上下文可信消费、防静默失效与渐进门禁）；
  - 延续 `REQ-0374` 一期合同（[Spec](../../specs/lucy-20270101-agent-context-capacity-guard-spec.md)），不新增导航一级／二级菜单或分页 Tab（若未来 Spec 涉及导航 IA 变更，须另获委托人独立明示确认）；
  - 任何新增 WebUI 阻断交互或豁免弹窗须遵循设计系统规范并做前台浏览器验证。
- **可观察的改善与正反验收线索（待 Spec 细化）**：
  - 正向：`≤ 4k` 无干扰放行；`4k～16k` 保持黄色软提示放行；`> 16k` 展示悬崖风险说明并默认阻断保存／导入；
  - 逃生路径：管理员填写明确豁免原因后可放行，且豁免记录完整写入配置审计日志；
  - 存量保护：既有超限资产在升级后不被静默删除或禁用，只读与按豁免修改主路径均可用；纯 MCP 写工具与 WebUI 预览／入库口径完全一致。

## 期望方向（二期线索，非实现承诺）

1. **WebUI 三档分层门禁与受审计豁免（`ok` / `advise` / `critical`）**
   - `estTokens ≤ recommendTokens (4,000)`：`ok`，静默放行；
   - `4,000 < estTokens ≤ cliffTokens (16,000)`：`advise`，保持一期黄色非阻断建议提示；
   - `estTokens > cliffTokens (16,000)`：`critical`，默认阻断保存／导入并提示“主流 Agent 客户端存在约 50,000 字符单次 MCP 截断墙”，提供显式豁免逃生口（填写豁免原因 → 记入配置审计日志 → 允许本次写入）。
2. **写入口全覆盖与口径统一**
   - 补齐整源 Manifest 覆盖接口（`PUT /api/schema-manifests/:conn/:schema`）的 `capacityAdvice` 回执与门禁；
   - 补齐 MCP 控制面写工具（如 `lucy_ops_source_import` 等）的容量评估回执与一致阈值，避免 WebUI 与纯 MCP 写入口径割裂。
3. **探针驱动的 `cliffTokens` 自动推导**
   - 扩展 `scripts/capacity/derive-thresholds.mjs` 与 `webui/config/context-capacity.json`，从每次周期复测报告的 `recallLimit` 自动计算并校验 `cliffTokens`，取代手工常量，继续执行“阈值不硬编码魔法数字”的治理约束。
4. **离线校验工具可选严格模式与存量资产治理**
   - 为 `.cursor/skills/lucy-semantic-author/scripts/lint-semantic-yaml.py` 与 `.cursor/skills/lucy-semantic-reviewer/scripts/review.py` 增加可选 `--strict-cliff` 模式（默认仍不阻断，开启后对 `> cliffTokens` 升为阻断错误，便于严格交付流水线选用）；
   - 按需评估存量超限资产的盘点提示与拆分迁移指引，禁止任何自动删除或静默禁用存量资产的行为。

## 非目标与边界

- **不在 `v0.46.0` 范围内**：本条目仅作需求草稿与未来演进线索，不修改运行代码，不提前撰写 Spec／Plan。
- **不替代底层物理传输上限**：继续保留既有的传输与防滥用物理上限（语义 YAML 单文件 8 MiB／整包 16 MiB、Wiki 1 MiB 等），两者职责分离。
- **不承诺第三方 Agent／模型厂商的长期上限**：所有阈值仍以最新周期复测报告为事实源。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)（含 [REQ-0374 分期勘误](../README.md#req0374-errata)）
- 一期需求正文：[REQ-0374 Agent 上下文容量基线与导入门禁](REQ-0374-agent-context-capacity-guard.md)
- 一期主 Spec / Plan：[Spec](../../specs/lucy-20270101-agent-context-capacity-guard-spec.md) · [Plan](../../plans/lucy-20270101-agent-context-capacity-guard-plan.md)
- 一期实测报告：[2027-01-01 三组 Agent 容量探查报告](../../reviews/2027-01-01-req0374-capacity-probe.md)（原始数据 `docs/reviews/2027-01-01-req0374-capacity-probe.json`）
- 一期收口记录：[REQ-0374 S5 收口记录](../../reviews/2027-01-01-req0374-s5-closure-record.md)
- 二期配对 Spec / Plan：待立项
