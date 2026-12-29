# REQ-0306 与 Moz SPEC-007（I4 异步建模编排与样本预演）S2 独立终审报告

| 元数据 | 内容 |
| --- | --- |
| 审阅对象 | `project-lucy` `REQ-0306` 正式 Spec 套件（`v0.1-draft` → `v0.2`）与 `project-moz` `SPEC-007`（`v0.1-draft` → `v0.2`） |
| 审阅目标 | 双仓 S2 独立终审并评估推进至 `S2`（终稿已确权），同步核对双仓真实源码契约、分支基线前置与 S3 开线条件 |
| 审阅日期 | 2026-12-23 |
| 审阅范围 | **Lucy 仓**：`REQ-0306` Spec、Plan、Backlog 正文、`docs/backlog/README.md`、`docs/plans/README.md`、`docs/README.md`、`docs/releases/v0.50.0-scope.md`、真实源码核对（`webui/server/mcp/tool-registry.ts`、`webui/server/modules/data-modeling/config.ts`、`webui/server/modules/data-modeling/handoff.ts`、`webui/server/modules/data-modeling/schemas/status.v1.schema.json`、`capabilities.v1.schema.json`）；<br>**Moz 仓**：`docs/specs/spec-007-async-modeling-worker-and-preview-bridge.md`、`docs/specs/README.md`、真实源码核对（`origin/main` `dw/spi_server.py` / `dw/lifecycle.py` / `dw/lucy_bridge.py` 与 `feat/v0.11-openrefine-p0` `dw/preview.py` / `dw/registry.py`） |
| 审阅结论 | **通过（READY FOR S2）**。独立终审发现 **5 项问题**（0 阻断、2 高、2 中、1 低），全部已在 `v0.2` 中原地闭环；双仓源码契约核对一致、积木开关与高敏预览隔离红线完整、落盘清单逐条可答、四画像五问与架构对齐复核通过、双仓机器门禁全绿。准予推进至 **`S2`（终稿已确权）**。**终稿确权 ≠ 开发授权**，未获委托人明示 `S3` 开发授权前严禁修改任何运行代码。 |

---

## 1. 本轮独立终审发现与闭环

| 编号 | 级别 | 位置（`v0.1-draft`） | 发现内容 | 闭环处置（`v0.2`） |
| --- | --- | --- | --- | --- |
| `S2-F01` | **HIGH（Moz 源码契约与基线分叉漂移）** | `project-moz` `SPEC-007` 头部、§1、§2、§3、`T-BRIDGE-03` | 核对 Moz 双分支源码发现 4 处真实漂移：<br>1. **函数名漂移**：§3 与 `T-BRIDGE-03` 误写为 `create_product_from_lucy()`，`dw/lucy_bridge.py:178` 真实函数名为 **`build_lucy_product_artifacts()`**。<br>2. **分支基线分叉**：`origin/main`（`218e8ab`）含 `SPEC-006`（`dw/spi_server.py`、`dw/lifecycle.py`）但尚未合入 `feat/v0.11-openrefine-p0`（`dw/preview.py`、`dw/registry.py`）；`dw/spi_server.py:39` 与 `dw/registry.py` 当前各有一套 `OPERATIONS` 定义。<br>3. **预览上限漂移**：`dw/preview.py` 的 `MAX_PREVIEW_LIMIT = 100`，SPI 层不能直接沿用 `resolve_limit()`，必须显式夹紧 `min(limit, 50)`。 | 修订 `SPEC-007`：更正为 `build_lucy_product_artifacts()`；显式写明 S3 开发前置须将 `feat/v0.11-openrefine-p0` 与 `SPEC-006` 合入统一 `main` 基线并统一由 `dw/registry.py` 输出 `OPERATIONS`；明确 SPI 层显式夹紧 `min(limit, 50)` 并将 `PreviewOutcome.payload` 映射为 `moz.preview.v1`。 |
| `S2-F02` | **HIGH（双仓 SPI 查态契约与 ToolRegistry 字段缺口）** | `REQ-0306` Spec §1/§2.1/§5、Plan Task 1/2；Moz `SPEC-007` §2 | 核对 Lucy 源码与 `status.v1.schema.json` 发现 3 处缺口：<br>1. `REQ-0306` §2.1 允许仅传 `handoff_id` 查进度，但 Moz 侧 `/spi/products/<id>/status` 仅按 `product_id` 寻址，缺少 `handoff_id` 查态端点，直接调用会 404。<br>2. `status.v1.schema.json` 与 `dw/lifecycle.py` 尚无 `gate_summary` 字段，若直接强依赖会破坏向后兼容。<br>3. `webui/server/mcp/tool-registry.ts:274–279` 实行参数白名单过滤，`data_handoff_prepare` 新增 `submit_async` 必须补入 `paramWhitelistMap`，新工具亦须配齐 `operationNamespaceId` / `legacyAliases: []`。 | 1. 在 `SPEC-007` §2 增补只读快路径 `GET /spi/handoffs/<handoff_id>`（`< 500ms`），同步更新 `REQ-0306` §2.1/§5 路由分支；<br>2. 明确 `SPEC-007` 在 `/spi/products/<id>/status` 增量扩展可选 `gate_summary`、`REQ-0306` 缺失时优雅降级为 `null`；<br>3. 在 `REQ-0306` Spec §1 与 Plan Task 1 补齐 `paramWhitelistMap: { submit_async: ["submitAsync"] }` 与 `op.data.modeling.status.get` / `op.data.modeling.preview.get`。 |
| `S2-F03` | **MEDIUM（高敏样本预览 ACL 隔离边界）** | `REQ-0306` Spec §2.2；Moz `SPEC-007` §1/§2/§4 | 沙箱预演产出表尚未进入 Lucy `access.yaml` `enabled_tables`，仅凭 `checkToolChannelOnly` 无法做表级 ACL 裁剪，存在敏感行预览越权风险。 | 明确 `data_modeling_preview` 为高敏只读预演工具，仅限显式授权的建模/治理协作角色调用（严禁自动授给普通问数角色、`lucy_admin` 模板或 `*`）；双侧契约新增 `row_policy_protected: true` 告警字段与 Moz 侧超长/疑似 PII 字段脱敏截断要求。 |
| `S2-F04` | **MEDIUM（Wave 2 PR #193 基线前置显式化）** | `REQ-0306` Spec §3、Plan 开工前置 / Task 2 | `REQ-0306` Plan Task 2 复用的本地状态缓存（`freshness-cache.ts`）与审批状态路由（`staging-routes.ts`）当前位于尚未合入 `main` 的 Wave 2 Draft PR #193。 | 在 `REQ-0306` Spec §3 与 Plan 开工前置/Task 2 中显式标注依赖 PR #193 合入基线，S3 分支须基于 Wave 2 合入后的 `main` 切出。 |
| `S2-F05` | **LOW（三台账阶段同步与终审回链）** | `REQ-0306` Spec/Plan/Backlog 及三处索引；Moz `SPEC-007` 及 `docs/specs/README.md` | `S2-F01`–`S2-F04` 全部原地闭环后，需将版本由 `v0.1-draft` 升至 `v0.2`，Lucy 阶段同步推进至 `S2`、Moz 同步至 `ready` 并统一回链本终审报告。 | 双仓全量文档同步至 `v0.2` / `S2`（Moz `ready`）并回链本报告，严格保持「未获开发授权；禁止改运行代码」。 |

---

## 2. 落盘清单与核心治理项逐条核对

| # | 审查项 | 结论 | 核对依据 |
| --- | --- | --- | --- |
| 1 | 落位与命名（清单 #1, #9） | **通过** | `docs/specs/lucy-20261223-data-modeling-async-orchestration-and-preview-spec.md` 与配对 `docs/plans/lucy-20261223-data-modeling-async-orchestration-and-preview-plan.md` 日期与 slug 严格成对，台账号「无」 |
| 2 | 头部元数据、阶段码与中文状态词（清单 #3, #19, #20） | **通过** | Spec/Plan/Backlog/索引统一 `S2`，`v0.50.0-scope.md` 不手抄阶段码与 UAT 判定，无禁用英文状态词，未越权写入「开发授权已获得」 |
| 3 | 闭口层级与作废句检查（清单 #11, #12） | **通过** | `## 闭口层级`（层级：功能合同；最低充分夹具档：`lean` + `scale-baseline.md §0`；上线关系：本条收口不表示可上线），无已作废句 |
| 4 | 核心流程伪代码（清单 #2） | **通过** | `## 5. 核心流程（伪代码）` 完整覆盖模块开关检查、`REQ-0200` 鉴权先于参数校验、`product_id` / `handoff_id` 双路径、递归凭据拦截与 `submit_async` 降级 |
| 5 | 积木开关与故障隔离红线 | **通过** | `SC-01`/`SC-05`/`SC-07`/`SC-08`/`SC-09` 覆盖关闭态零暴露/零探测、能力不支持 fail-closed、`submit_async` 失败降级 `degraded_local_only`、预算零消耗与对端宕机零影响探针/问数 |
| 6 | 安全与防绕过红线 | **通过** | `SC-02`/`SC-04`/`SC-10`/`SC-12` + `S2-F03` 覆盖高敏预演隔离、`limit <= 50` 硬上限、递归凭据扫描、`preview_only: true` + `publish_approval_required: true` + `row_policy_protected`、审计留痕与禁止自动激活 Airflow / 绕过审批 |
| 7 | 导航 IA 与交互合同豁免（清单 #13, #21） | **通过** | 纯 MCP 只读封装与 SPI 客户端，零 WebUI 变更，完整登记 `## 交互合同豁免` 与 `## 7. 导航 IA` |
| 8 | 架构对齐与四画像判定（清单 #17, #24） | **通过** | 头部 `架构对齐` 覆盖 `MCP §2.2/§6.1/§6.3`、`AUTH-06/12`、`AR-02/05`、`ADJ-004/005`；四画像无 `↓` 行，无 `[arch-align]` 告警 |

---

## 3. 受影响画像评审五问（`user-personas.md` §6.1）

1. **触及画像与子面**：P1 问数方（问数面 ↑、报告面 ＝）、P2 治理方（权限授权面 ＝、语义口径面 ↑）、P3 运维方（交付路径 ＝、运行观察面 ↑）、P4 管理层（口径质量面 ↑）。
2. **变更前后可观察行为**：变更前从 `handoff.v1` 到建模完成与样本核对依赖工程师线下回传；变更后开通模块并显式授权后，对话内即可查进度、核对 `<= 50` 行脱敏样本并携带 `publish_approval_required: true` 衔接工作台审批，关闭态 100% 零足迹。
3. **`↓` 行补偿路径**：无 `↓` 行；关闭模块或对端不可达时自动回退至既有离线交接/手工提单路径。
4. **产品级复核**：未触发。
5. **画像集漏检**：无漏检。

---

## 4. 终审结论与 S3 开线前置建议

- **S2 终稿确权结论**：**READY FOR S2**。全部 5 项发现（0 阻断、2 高、2 中、1 低）已在 `v0.2` 原地闭环，双仓机器门禁全绿，正式推进至 **`S2`（终稿已确权）**（Moz `SPEC-007` 同步为 `ready`）。
- **S3 开线前置（必须先满足，再批复 S3）**：
  1. **Lucy 侧**：Wave 2（PR #193，`REQ-0249` + `REQ-0250`）完成合入 `main`（或显式指定以 Wave 2 分支为基线）；
  2. **Moz 侧**：将 `feat/v0.11-openrefine-p0`（`dw/preview.py`、`dw/registry.py`）与 `origin/main`（`SPEC-006` `dw/spi_server.py`、`dw/lifecycle.py`）合入统一 `main` 基线；
  3. **委托人明示授权**：获得 `REQ-0306` + `SPEC-007` 的 S3 开发授权批复后方可动工。
