# REQ-0294 对抗性审阅报告（第 3 轮 / R3：UAT 可执行性、三账一致性与严格门禁终审）

| 元数据 | 内容 |
| --- | --- |
| 审阅对象 | `REQ-0294` 正式优化 Spec 套件（`v1.0-rc3` → `v1.0-rc4`） |
| 审阅轮次 | 第 3 轮（终审，共 3 轮） |
| 审阅日期 | 2026-12-21 |
| 审阅模式 | UAT 夹具与用例闭环、Backlog/Spec/Plan 口径一致性、全量门禁严格校验（零运行代码改动） |
| 审阅覆盖文档 | `REQ-0294` Spec / Plan / Backlog / UAT (`suite.md`, `cases.md`, `fixtures.md`) 及三账索引 (`docs/backlog/README.md`, `docs/README.md`, `docs/plans/README.md`, `docs/qa/uat/INDEX.md`, `docs/governance/e2e-ledger.md`) |
| 结论 | 发现 **4 项收口缺陷**（1 High、2 Medium、1 Low），全部已回写至 `v1.0-rc4` 闭环；三项仓库门禁（`lint:spec-docs` 含严格单文件模式、`lint:e2e-ledger`、`lint:inventory-stage`）达到 **0 报错、0 未跟踪告警**，套件具备 S2 终稿确权条件。 |

---

## 1. 发现清单

| 编号 | 级别 | 位置（`v1.0-rc3`） | 审阅发现 | 处置与 `v1.0-rc4` 修订 |
| --- | --- | --- | --- | --- |
| `R3-F01` | **HIGH** | UAT `fixtures.md` ↔ `cases.md` | **夹具与用例断言存在两处失配**：<br>1. `fixtures.md` 定义 `role_mixed` 绑定 1 活跃 + **4 个**停用 Agent（`agent_disabled_1..4`），但 `cases.md` 的 `RSDP-01` 断言 `disabledSkippedCount === 2`。<br>2. `RSDP-01` 要求验证“停用 Agent 同时绑定无关宽角色时不拖入幽灵表”，但 `fixtures.md` 尚未定义该无关宽角色夹具。 | 在 `fixtures.md` 新增 `role_unrelated_wide`（10 张表，仅绑定 `agent_disabled_1`，不绑定 `agent_active_1`），并将 `RSDP-01` 断言对齐为 `disabledSkippedCount === 4`（与 `RSDP-04` >3 折叠展开共用同一夹具且零矛盾）。 |
| `R3-F02` | **MEDIUM** | Backlog 正文 (`REQ-0294-*.md`) | **Backlog 仍残留 R1/R2 修订前的旧契约措辞**：<br>1. 第 47 行仍要求 `409 ACCESS_WRITE_BUSY` 返回 `holder / operationId / lockAgeMs`，与 `R1-F02`（严守 `REQ-0143` 脱敏边界、禁止向浏览器暴露 `operationId`）冲突。<br>2. 第 25 行未同步 `handleWalRolePatch` WAL 路径（`R2-F01`）与 `connection_fence_busy`/`candidate_rebuild_exhausted`（`R1-F04`）。 | 全面同步 Backlog 正文现状事实与期望方向至 `v1.0-rc4` 口径，并补链 R1/R2/R3 三份审阅报告。 |
| `R3-F03` | **MEDIUM** | UAT `cases.md` (`RSDP-05`, `RSDP-09`, `RSDP-10`) & `suite.md` | **关键边界回归断言未显式写入 UAT 步骤**：<br>1. `RSDP-05` 未显式要求以**纯 `{ enabled: true }`（不改 `roles`/`constraints`）**触发 `R1-F05` 漏检路径。<br>2. `RSDP-09` 未覆盖 `connection_fence_busy` 与 `candidate_rebuild_exhausted`。<br>3. `RSDP-10` 未显式覆盖代理改写非 JSON / HTML `504` 的兜底与“禁止静默自动重试”验证。 | 补齐 `RSDP-05`、`RSDP-09`、`RSDP-10` 具体验证步骤与断言，并同步更新 `suite.md` 验收目标措辞。 |
| `R3-F04` | **LOW** | Spec `交互合同` 第 20 行 & 三账版本标注 | **严格单文件门禁实测发现 `状态` 字段内嵌全角分号导致段数误判（8 段 ≠ 7 段）**，以及三账索引版本号需同步升级至 `v1.0-rc4` 并补链三轮审阅报告。 | 将 Spec `状态` 引号内全角分号改为逗号（精确 7 段），通过 `lint-spec-docs.mjs --file` 严格校验 0 报错；同步 Spec/Plan/索引台账版本至 `v1.0-rc4`。 |

---

## 2. 三轮对抗性审阅总收敛结论

- **累计发现与闭环**：R1（6 项：3 Critical / 2 High / 1 Medium）+ R2（6 项：2 Critical / 3 High / 1 Medium）+ R3（4 项：1 High / 2 Medium / 1 Low）= **16 项实质性问题全部闭环**。
- **核心架构与安全红线复核**：
  - `webui/server/proxy/acl.ts` 零修改（运行态停用 Agent fail-closed 100% 保持）；
  - `.ktx-ui/semantic-publish.lock` 格式零修改、`REQ-0143` `PublicBusyHolder` 脱敏边界零破坏；
  - Legacy 与 WAL 双路径全覆盖，无漏网 `holder: null` 409 来源；
  - 零运行代码修改，严格停留于 `S1` 等待 S2 终稿确权与 S3 开发授权。
