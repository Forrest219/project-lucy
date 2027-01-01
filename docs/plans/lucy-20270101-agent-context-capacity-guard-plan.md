# REQ-0374 Agent 上下文容量基线与导入门禁（第一期）Plan

| 字段 | 内容 |
|---|---|
| 文档类型 / 版本 | 实施 Plan / v1.0 |
| 稳定 ID | `REQ-0374` |
| 台账号 | 无 |
| 需求台 | [REQ-0374](../backlog/entries/REQ-0374-agent-context-capacity-guard.md) · 需求 P0（不入既有核心分母）· 目标版本 `v0.46.0` 第一期 |
| 目标版本 | v0.46.0（第一期） |
| 独立终审 | [REQ-0374 S2 终审与定稿记录（3 轮 Codex CLI 外审 + 委托人授权自审闭合定稿）](../reviews/2027-01-01-req0374-s2-independent-review.md) · 2027-01-01 |
| 验收夹具 | [lean](../qa/uat/suites/req0374-agent-context-capacity-guard/fixtures.md)（最低配置 `2C/4Gi`，小批量自建） |
| 配对 Spec | [lucy-20270101-agent-context-capacity-guard-spec.md](../specs/lucy-20270101-agent-context-capacity-guard-spec.md) |
| 适用域 | 产品取舍、架构、WebUI |
| 对齐依据 | [配对 Spec](../specs/lucy-20270101-agent-context-capacity-guard-spec.md) · [需求正文](../backlog/entries/REQ-0374-agent-context-capacity-guard.md) · [愿景](../governance/vision.md) §1、§5、§6 · [架构框架](../roadmap/lucy-20261212-product-architecture-framework.md) §2–4 |
| 设计章节 | [状态呈现](../../webui/docs/design-system/16-patterns-states.md) · [页面布局](../../webui/docs/design-system/20-patterns-page-layout.md) |
| 架构对齐 | MCP §6.3 · AR-02 · AR-05 · AR-06 |
| 状态 | S5｜功能合同已收口（SC-01～SC-11 全部 PASS，建议值 `4000` estTokens 已落库；[收口记录](../reviews/2027-01-01-req0374-s5-closure-record.md)；≠ 可上线） |
| 授权边界 | 2026-12-31 委托人授权起草与外审；2027-01-01 委托人授权 S2 定稿、S3 开发与方案 A 正式采集。功能合同已收口，未授权发布或交付 |
| 验收 | [UAT-SUITE-REQ0374-AGENT-CONTEXT-CAPACITY-GUARD](../qa/uat/suites/req0374-agent-context-capacity-guard/suite.md) · SC-01～SC-11 · **PASS**（[2027-01-01 跑次](../qa/uat/suites/req0374-agent-context-capacity-guard/runs/2027-01-01-antigravity-req0374/report.md)） |
| 输出位置 | `docs/plans/lucy-20270101-agent-context-capacity-guard-plan.md` |

## 目标

落实配对 [Spec](../specs/lucy-20270101-agent-context-capacity-guard-spec.md)（v1.0，S2 终稿已确权）第一期：基于本机 3 组主流 Agent+模型实测得出统一最保守的容量建议值，并在全部第一期预览、保存、CI 与本地命令中以同一判定函数给出一致的软提示。不阻断，不改既有硬上限与并发拒绝合同。

## 产品取舍

继承配对 [Spec](../specs/lucy-20270101-agent-context-capacity-guard-spec.md#产品取舍)。

任务：治理方入库前知道资产是否过大及如何拆分，作者写入前自查。

取舍：先测后定，本机 3 组主流配对 + 方案 A（每桶 5 有效样本 / 单元格 15 样本，允许每桶及单元格 ≤ 1 次失败），统一取最保守值（实测推导 `4000` estTokens），只提示不阻断，一套判定函数，纳入单表追加入口、排除整源 manifest 写入。

可验证结果：SC-01～SC-11。

## 开工前置

1. 配对 Spec 与本 Plan 已于 2027-01-01 完成 S2 终稿确权（见[终审记录](../reviews/2027-01-01-req0374-s2-independent-review.md)）。
2. 等待委托人明示授予 **S3 开发授权**。未获授权前严禁修改 `webui/server/`、`webui/src/`、`scripts/` 运行代码，也不得新增 npm 命令。
3. 获授权后从最新 `main` 另建隔离分支与 worktree。
4. 核对 [v0.46.0 范围勘误](../backlog/README.md#req0374-errata)的容量约束：容量不足时先缩 REQ-0374 软提示范围，不动 REQ-0198。
5. **采集（T2）前置核验**：
   - 核验 `claude --model DeepSeek-Flash`、`codex exec -m gpt-6.3-astra`、`kimi -p -m kimi-code/k3.2-flash` 均已认证并可在隔离栈非交互调用 Lucy MCP（2027-01-01 委托人裁定由原 `grok-auto` 切换为 `kimi-k32`）；
   - 委托人确认采集成本上限（Spec §2 方案 A：每桶 5 有效样本 / 单元格 15 样本，基础 810～1,215 次会话，含补样与二分硬上限 2,000 次）并冻结 `scripts/capacity/probe-matrix.json`。
6. 新命令 `capacity:probe`、`capacity:check`、`lint:capacity` 落地时同批登记到[测试门禁文档](../governance/test-layers-and-release-gates.md)的 §2、§8。

## 实施步骤（获授权后）

| 步骤 | 触及模块（预期） | 内容 | 关联验收 |
|---|---|---|---|
| T0 估算与判定核心 | 新增 `webui/shared/context-capacity.ts` 及单测 | `estimateTokens`、`assessCapacity`、`assessMultiYaml`、配置加载与 6 态状态表，TDD 先写失败基线；分层独立留出集（每组 ≥ 299 份）校准 | SC-01、SC-04 |
| T1 探针与推导工具 | 新增 `scripts/capacity/probe.mjs`、`derive-threshold.mjs`、`probe-matrix.json` 及单测 | 三层记录与证据等级、每桶 5 有效样本/≤6 尝试、夹具独立生成、阶梯与全局二分、桩 Agent 空跑、推导函数 10 例精确数值断言 | SC-02、SC-03 |
| T2 本机一次真实采集 | 隔离 `lean` 栈，本机 3 组主流配对（`claude-deepseek`、`codex-gpt`、`kimi-k32`） | 委托人确认成本与采样档位后执行；采集落机器可读 `.json` 与 `.md` 报告至 `docs/reviews/`，生成 `webui/config/context-capacity.json`；若触发 `below_floor` 或达 2,000 次硬上限即停止并上报，不写配置 | SC-04 |
| T3 服务端接线 | `webui/server/admin/skills.ts`、`wiki.ts`、`semantic-assets.ts`、`semantic-batch-routes.ts`、`index.ts`（含单表追加 `POST /api/schema-manifests/:conn/:schema/tables`；排除整源 manifest 写入） | 按 Spec §5 入口矩阵与精确 JSON 路径全部接入；预览与保存共用最终候选装配；既有 `400`/`409`/`413`/`428` 合同零回归 | SC-05～SC-08、SC-11 |
| T4 WebUI 提示行 | `webui/src/pages/WikiEditor.tsx`、`webui/src/pages/skills/**`、`webui/src/pages/TableEditor.tsx`、`webui/src/pages/publish/**`、`webui/src/components/semantic-assets/PublishBatchPlanPanel.tsx`（承接 `Catalog.tsx` 整包有变更跳转） | 在既有预览与结果区加行内提示，复用现有提示样式，过 `lint:design-system` | SC-09 |
| T5 内置资产、安装链与 CI | `skills/lucy-ops/**`、3 份官方 Skill 与 3 份官方 Wiki 副本、`webui/config/ops-evidence/`、`webui/server/ops-evidence/assets.ts`、`stock-digests.ts`、`ops-probe-usage-and-routing.test.ts`、`scripts/capacity/check-builtin.mjs` | 先登记旧摘要；瘦身 `ops-questioning.md` 为短入口 + 同域引用；新增 `asset-authoring.md`（≤ 8 行，`roles_allowed: [lucy_config, lucy_admin]`）；同类型官方副本同步；更新既有细则单测覆盖入口+引用；冻结 5 题拆分前后 5/5 对照；接入 CI 与 7 类变异负例 | SC-10 |
| T6 本地自查命令 | `scripts/capacity/check.mjs` | 复用同一 `assessCapacity`；正常/超建议值/未测量退出码 0，文件不可读或参数错误退出码 2 | SC-10 |
| T7 收口 | 测试台与三台账 | 跑 UAT 套件（含前台浏览器与纯 MCP），写收口记录，同批更新阶段镜像 | SC-01～SC-11 |

## 验收

[UAT 套件](../qa/uat/suites/req0374-agent-context-capacity-guard/suite.md)：隔离 Docker `lean`，最低配置 `2C/4Gi`，纯 MCP 加前台浏览器。成对覆盖提示生效与合法用户仍可保存、读取。无故障注入、无专项 MIP。普通 MCP 默认 `mip local`。

## 完成定义

- SC-01～SC-11 全部 PASS，且保留首败记录。
- 探针报告（含机器可读 `.json`）落库，CI 重新推导 7 字段与配置逐项一致。
- `lint:capacity` 在 CI 生效，官方副本与新增引用资产全部不超过建议值，新装与旧模板升级测试通过。
- 术语、设计系统与 `lint:spec-docs` 门禁全绿，并逐条核对落盘清单。
- 收口不表示可上线。

## 风险

- **本机 Agent 宿主截断与工具外溢**：不同 Agent CLI 对大 MCP 返回的宿主截断策略差异极大（例如 Claude Code 在高体积下可能触发宿主截断或借本地读文件绕过）；探针须在隔离空目录运行并记录 `toolsCalled` 与 `hostTruncated`，确保可复现与公平对照。
- **采集触及 `below_floor` 或硬上限**：方案 A（15 样本/单元格，≤1 失败通过）在 99% 真率下首档全过概率达 91.66%，若某组合在 1k 仍无法达标，须停止推导并输出诊断报告，由委托人决定调整组合或排查原因，绝不外推。
- **保守阈值偏低导致提示面过大**：第一期只提示不阻断；报告显式标出 `decidedBy` 与 `binding`，便于模型升级后上调。
- **预览与保存口径漂移**：共用候选装配与 `assessCapacity`，由 SC-08 守护。
- **内置资产拆分回归**：拆分后用 `fixtures.md` 冻结的 5 道固定题与关键事实对照（拆前 5/5、拆后 5/5、读取 ≤ 2 次、中位耗时增幅 ≤ 20%）。超阈值即回退拆分前模板。
- **WebUI 提示行挤占既有区域**：复用既有提示样式，通过 1440×900 前台浏览器验证并分列计时。

## 周期复测（不属于本条出口）

- 触发：每个版本候选；新增主流模型或 Agent；主力模型或 CLI 大版本更新；配置陈旧告警（超过 `staleAfterDays`）。
- 责任：版本负责人发起，委托人确认成本。
- 成本：方案 A 全量 3 组合基础 810～1,215 次会话，含补样与二分硬上限 2,000 次。
- 增量复测：历史单元格仅在（Agent 与模型版本、端点、MCP profile、夹具生成器版本、估算除数、冻结矩阵）全部未变时可复用；任一变化即失效重测。合并后的报告须整体重新推导并通过 CI 核对。
- 阻断范围：陈旧只告警，不阻断发布。更新阈值须经 CI 重新推导核对。

## 浏览器验证

- 路由：/wiki、/skills、/catalog/:conn/:schema/:table、/publish/workbench
- 视口：1440×900
- 状态：E1、E2、E3、E4、E5、E6、E7、E8、E9、E10、E11、E12、E13、E14、E15、E16、E17、E18、E19、E20
- 证据：docs/reviews/2027-01-01-req0374-s5-closure-record.md
