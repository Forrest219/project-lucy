# REQ-0286 v1.2 热修需求套件评审与 S3 确权记录

| 元数据 | 内容 |
|---|---|
| 评审日期 | 2026-12-22 |
| 评审目标 | 针对 `REQ-0286` `v1.2` 设计优化热修（挂入 `v0.44.1`）执行对抗性评审，核验修复闭环并推进至 S3 开发授权 |
| 评审对象 | [Spec v1.2](../specs/lucy-20261218-upgrade-restart-detail-readiness-self-check-spec.md) · [Plan v1.2](../plans/lucy-20261218-upgrade-restart-detail-readiness-self-check-plan.md) · [需求正文](../backlog/entries/REQ-0286-upgrade-restart-detail-readiness-self-check.md) · [v0.44.1 范围单](../releases/v0.44.1-scope.md) · [UAT Suite](../qa/uat/suites/upgrade-restart-detail-readiness/suite.md) · [Cases](../qa/uat/suites/upgrade-restart-detail-readiness/cases.md) |
| 评审结论 | **PASS（阻断项与技术契约缺口已全部闭合；经委托人 2026-12-22 批准修复并推进至 S3，开发授权已获得）** |
| 评审方法 | 只读核对运行代码（`webui/server/detail-readiness-runtime.ts`、`webui/server/detail-readiness-self-check.ts`、`webui/server/mcp-runtime-state.ts`、`webui/server/admin/mcp-runtime.ts`、`webui/src/components/semantic-assets/DetailReadinessSelfCheckCard.tsx`、`webui/src/pages/Onboarding.tsx`）＋ 全量文档与台账机器门禁 |

## 1. 逐项审查意见与闭合结果

| # | 审查项 | 结论 | 核对依据 | 意见与闭合动作 |
|---|---|---|---|---|
| 1 | 交互合同机器门禁（`lint:spec-docs`） | 通过 | Spec `## 交互合同` 状态行；`node scripts/lint-spec-docs.mjs` | 首轮评审检出「首访」段多余中文分号导致 8 段报错；已改为逗号分隔，单文件与全量门禁通过 |
| 2 | 三台账与 `v0.44.1` 镜像一致 | 通过 | `v0.44.1-scope.md`、Plan v1.2、`docs/backlog/README.md`、`docs/README.md`、`docs/plans/README.md`、`e2e-ledger.md`、UAT Suite/Cases | 已全量同步 `REQ-0286` v1.2（S3）与 `v0.44.1` 挂车，补齐 Plan Task 6–8 与 UAT `URD-08`–`URD-10`，保留 v1.1 合入 `v0.44.0` 与 Wave 1/2 PASS 历史事实 |
| 3 | 阶段码与 WebUI 浏览器验收红线 | 通过 | Spec 头部、闭口层级、SC-08–SC-10 | 阶段统一推进为 `S3`（避免 `S5` 掩盖 `v0.44.1` 在途编码）；闭口层级补齐 SC-08–SC-10 并强制要求真实前台 Chrome（1440×900）截图与 API/交互分列计时 |
| 4 | SC-08 `owner` 内联重载闭环可行性 | 通过 | `detail-readiness-runtime.ts:123-139`、`mcp-runtime-state.ts:50-60`、`mcp-runtime.ts:735-896` | 补齐两项契约：① `reloadState.activation==="active" && verification.state==="verified" && staleConnections===0` 时 `status="ready"` 且 `detailReadiness` 可转 `"ready"`，同时遵循 Spec 191 §5.4 不伪造单连接观测；② 前端严格按 `data.reloadStatus==="succeeded"` 判成功，对 `failed`/`unsupported`/400/403 就地报错 |
| 5 | `LUCY-041` 时间戳与状态防粘滞 | 通过 | `detail-readiness-runtime.ts:195-207`、Spec §2.2 & 伪代码 & SC-09 | 除 `pickLatestIsoTimestamp(cached, probe)` 外，补齐禁止旧缓存 `"ready"` 覆盖实时探针 `"reload_required"` 的状态防粘滞约束并同步至伪代码与 SC-09 |
| 6 | `degraded_unverified` 文案与 `/overview` 落位 | 通过 | `detail-readiness-self-check.ts:127-133`、Spec §2.3 & E7 & SC-10 | 区分 `unknownConnections > 0`（重启冷态）与 `unknownConnections === 0 && status === "reload_required"`（配置待重载）的 `info` 文案；固定 `/overview` 冷态单行轻量提示落在 `ServiceHealthSummaryView` 底部（`overview-detail-readiness-cold-hint`），不增加「待处理事项」计数 |
| 7 | 受影响画像判定（4 画像） | 通过 | Spec §5；`docs/governance/user-personas.md`；`mcp-runtime.ts:735` | 4 画像与子面齐全、无未补偿 `↓`（`operator` 隐藏重载按钮对齐服务端既有 `requireOwner`，消除 403 误点）；已补齐 P2/P3 v1.2 体验描述与 `SC-08`–`SC-10` 依据 |

## 2. 终稿确权与 S3 开发授权

- 2026-12-22 经委托人明确批示（「批准修复，推进至 S3」）：完成 `REQ-0286` v1.2 评审修复与 S2 终稿确权，授予 **S3 运行代码开发授权**（范围：Plan v1.2 Task 6–8，按主干开发规范开单任务短分支 `fix/req0286-v1p2-readiness-ux-and-lucy041` 实施并提 PR 回 `main`；≠ 可上线）。
