# REQ-0374 S5 功能合同收口记录

- **需求 ID**：`REQ-0374`（Agent 上下文容量基线与导入门禁，第一期）
- **目标版本**：`v0.46.0` 第一期（P0，不入既有核心分母，不改 `REQ-0198` 唯一阻断项地位）
- **收口日期**：2027-01-01
- **阶段结论**：**S5｜功能合同已收口**（SC-01～SC-11 全部 PASS；**≠ 可上线**，发布需走版本发布取证）

## 1. 交付摘要

1. **量化实测与最保守阈值**：
   - 按委托人批准的方案 A（每位置桶 5 有效样本 / 单元格 15 样本，`front`/`mid`/`tail` 全覆盖 + 全局二分 `22.5k`），在隔离栈上完成本机 3 组主流配对（`claude-deepseek`、`codex-gpt`、`kimi-k32`）共 **81 个单元格、1,215 次真实会话**采集。
   - 发现 Claude Code 与 Kimi Code CLI 在约 **50,000 字符**处触发单次 MCP 工具结果宿主截断（英文/YAML 在 `32k` 截断、中文 Wiki 在 `64k` 截断），Codex CLI 全阶梯通过。
   - 按 `deriveThreshold` 统一推导最保守建议值为 **`4,000 estTokens`**（约 12 KB UTF-8，`binding = "budget"`，`decidedBy = ["claude-deepseek"]`，纯召回下界 `16,000`）。
   - 证据落库：[机器可读报告 JSON](2027-01-01-req0374-capacity-probe.json) · [人类可读摘要 MD](2027-01-01-req0374-capacity-probe.md) · [生效配置](../../webui/config/context-capacity.json)。
2. **产品侧非阻断软提示与前后端一致性**：
   - 统一纯逻辑事实源 [`webui/shared/context-capacity.ts`](../../webui/shared/context-capacity.ts) 与服务端配置加载 [`webui/server/context-capacity.ts`](../../webui/server/context-capacity.ts)。
   - 接入全部第一期预览与保存入口（Skill 四入口、Wiki 四入口、单表编辑/导入/追加、语义校验与维护包预检/计划/发布；明确排除整源 manifest 写入），预览与保存共用候选装配，既有硬上限与并发 `409`/`428` 合同零回归。
   - WebUI 新增行内提示组件 [`CapacityAdviceNotice.tsx`](../../webui/src/components/CapacityAdviceNotice.tsx)，仅 `advise` 时渲染，不阻断主保存路径，通过 `lint:design-system`（`DS-R1..R5 = 0`）与 `lint:terminology`。
3. **内置运维资产瘦身、作者指引与 CI 门禁**：
   - 将官方 `ops-questioning.md`（Skill 与 Wiki 各 3 份官方副本）拆分为短入口（`~1,660–2,026 tokens`）与同域引用文件（`~1,706–1,807 tokens`），旧摘要登记在 `stock-digests.ts`，新装与升级链测试全绿。
   - 新增 [`asset-authoring.md`](../../skills/lucy-ops/asset-authoring.md)（6 行规则 ≤ 8 行，`roles_allowed: [lucy_config, lucy_admin]`，`<!-- capacity-threshold:4000 -->`）。
   - 落地 `npm run lint:capacity`、`npm run capacity:check`、`npm run capacity:probe` 与 7 类变异负例测试。

## 2. 验收与门禁证据

- **UAT 跑次报告**：[2027-01-01-antigravity-req0374/report.md](../qa/uat/suites/req0374-agent-context-capacity-guard/runs/2027-01-01-antigravity-req0374/report.md)（SC-01～SC-11 全部 PASS）
- **真实前台 Chrome 浏览器验证（合同路由 `/wiki、/skills、/catalog/:conn/:schema/:table、/publish/workbench`，视口 `1440×900`，控制台报错 `0`）**：
  - `/skills`（加载 868ms，API 44ms，提示行可见 50ms）：[01-skills-advise.png](req0374-browser-evidence/01-skills-advise.png)
  - `/wiki`（加载 1,008ms，API 46ms，提示行可见 48ms）：[02-wiki-advise.png](req0374-browser-evidence/02-wiki-advise.png)
  - `/catalog/:conn/:schema/:table`（加载 1,020ms，API 582ms，单行提示可见 591ms）：[03-table-editor-advise.png](req0374-browser-evidence/03-table-editor-advise.png)
  - `/publish/workbench`（`/catalog` 导入 `no_change` 停留不跳转；8 超限包跳转工作台持续展示前 5 列表，API 7,723ms，工作台提示可见 8,031ms）：[04-publish-workbench-advise.png](req0374-browser-evidence/04-publish-workbench-advise.png)
  - 元素清单逐项实测判定：E1：通过 · E2：通过 · E3：通过 · E4：通过 · E5：通过 · E6：通过 · E7：通过 · E8：通过 · E9：通过 · E10：通过 · E11：通过 · E12：通过 · E13：通过 · E14：通过 · E15：通过 · E16：通过 · E17：通过 · E18：通过 · E19：通过 · E20：通过
- **关键门禁**：`npm run lint:capacity` PASS、`npm run lint:capacity:test` 7/7 PASS、`context-capacity.test.ts` 9/9 PASS、`context-capacity-endpoints.test.ts` 3/3 PASS、`capacity-advice-notice.test.tsx` 3/3 PASS、`ops-probe-usage-and-routing.test.ts` 12/12 PASS、`typecheck` 0 errors、`lint:design-system` PASS、`lint:terminology` PASS、`lint:e2e-ledger` 0 违规。

## 3. 边界声明

- 本记录仅标志 `REQ-0374` 第一期功能合同收口（S5），**不代表 `v0.46.0` 可发布或可上线**。
- 硬拒绝门禁、存量超限资产迁移与豁免、整源 manifest 写入探测按范围勘误保留在后续期次。
