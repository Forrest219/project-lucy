# REQ-0262 非 MCP 系统功能契约与内置标识去项目名化迁移 S2 独立终审记录

| 字段 | 记录 |
|---|---|
| 日期与基线 | 2026-12-25，`docs/v045-batch1-roots-s2`，基准 `origin/main @ 2a8feae9` |
| 审阅对象 | [Spec](../specs/lucy-20261212-system-contracts-decodenaming-spec.md)（v0.4） · [Plan](../plans/lucy-20261212-system-contracts-decodenaming-plan.md)（v0.4） · [需求正文](../backlog/entries/REQ-0262-system-functional-contracts-decodenaming.md) |
| 审阅方式 | 独立只读对抗审阅代理逐条核验 Spec／Plan、现网源码锚点（`main @ 2a8feae9`）与治理合同，修订者闭合全部阻断项后完成复验 |
| 轮次结论 | Round 1 `BLOCKED`（3 项 Major） → Round 2 闭合 3 项 Major → Round 3 独立复核发现并闭合 2 项 Major（M-04 34 项冻名头 1:1 闭合、M-05 `REQ-0171` WAL 权威同步/回滚），裁决 **READY（S2 终稿确权）** |
| 授权边界 | 仅完成 S2 设计冻结与文档评审；未修改运行时代码、未迁移现网 `access.yaml`、未获 S3 开发授权、未执行 UAT（`not_registered`） |

## 1. Round 1 对抗审阅发现与 Round 2 闭环处置

| 编号 | 严重度 | 风险与审阅依据 | Round 2 修订与闭环验证 | 状态 |
|---|---|---|---|---|
| M-01 | Major | **Wave P1 出站头清点遗漏与入站冲突/敏感头日志边界**：`admin/audit.ts:5342-5656` 与 `eval/suite-import.ts:576-578` 存在未列明的 `X-Lucy-Export-Row-Count`、`X-Lucy-Export-Next-Cursor`、`X-Lucy-Audit-Enriched-Turns`、`X-Lucy-Suite-Id`、`X-Lucy-Suite-Hash`；新旧入站头并存且冲突时需明确常量时间比较与禁止回显原始凭据 | Spec §1、§2.2 与 Plan 补齐全部 5 个遗漏出站头及其目标中性名（`X-Audit-Export-*`、`X-Audit-Enriched-Turns`、`X-Eval-Suite-Id`、`X-Eval-Suite-Hash`）；冻结入站敏感头常量时间比较、冲突 400 `AMBIGUOUS_PROTOCOL_HEADER` 且严禁回显原始 Token／Attestation | CLOSED |
| M-02 | Major | **认证与 OIDC 双 Cookie 幽灵会话与登录 CSRF 边界**：升级期若客户端同时携带新旧会话 Cookie 或 OIDC 事务 Cookie（`lucy_admin_session`／`lucy_oidc_transaction`），未规定主体冲突、单边吊销/过期及登出 Cookie 属性精确对齐规则 | Spec §2.2 补齐双 Cookie 冲突/单边吊销 fail-closed 拒绝并双清规则；明确 OIDC 回调 `state`／`nonce`／PKCE verifier 冲突中止；明确 `POST /api/auth/logout` 必须以与旧 Cookie 签发完全一致的 `Domain`／`Path`／`SameSite`／`Secure`／`HttpOnly` 同时清除双 Cookie | CLOSED |
| M-03 | Major | **`access.yaml` v2→v3 迁移并发锁、碰撞真值表与回滚合同缺口**：多副本并发启动迁移竞争、新旧内置 ID 同时定义且等价/不等价分支、及 `v0.45.0 → v0.44.x` 降级回退机制未封闭 | Spec §2.3 与 Plan 补齐新旧 ID 碰撞真值表（不等价 fail-closed 拒绝并输出可操作差异，逐项等价幂等去重）；要求单实例配置写锁内串行迁移、持久化带时间戳 `access.yaml.v2.bak` 及显式审计化回滚／降级命令；补充 Wave P0 Eval 别名键归一化哈希稳定性（`X-Eval-Suite-Hash`）与冲突 `CONFLICTING_SCHEMA_ALIAS` 合同 | CLOSED |
| M-04 | Major（Round 3 独立复核） | **Wave P1 漏检 11 个现网小写 `x-lucy-*` 生产头且未与 `codename-freeze-baseline.json`（34 项）1:1 闭合**：大小写不敏感扫描实测遗漏 `x-lucy-session-id`/`platform`/`device-name`/`question-continue`/`attempt-id`/`event-id`/`operation-id`/`request-id`/`audit-upper-seq`/`uat-projection-lag`/`ipc-error`，且 `X-Lucy-Host-Attestation` 在现网生产代码暂未启用 | Spec §1、§2.2 与 Plan 逐项补齐 `codename-freeze-baseline.json` 全部 34 个 `x-lucy-*` 冻名基线头（Wave P1 入站 10 项含预留头标注 + 出站 15 项；Wave P2 内部 UDS IPC 线头与 E2E/UAT 脚手架头 9 项），并要求 Wave P1 完成后与基线 1:1 对账削减 | CLOSED |
| M-05 | Major（Round 3 独立复核） | **`access.yaml` v2→v3 与现网 `permission_model_version` 及 `REQ-0171` WAL 权威双轨未对齐**：现网 `acl.ts:1758` 仅存在 role 级 `permission_model_version: 1\|2`，且 `REQ-0171` 非 legacy 模式权威在 WAL/SQLite（`roles.ts:4110` 禁回读 legacy `access.yaml`），仅替换磁盘文件会引发权威分裂 | Spec §2.3、核心流程伪代码与 Plan 冻结根级字段 `builtin_id_schema_version: 3`（严禁混淆 role 级 `permission_model_version`），强制迁移器在单实例配置写锁内同步更新 WAL 权威＋`access.yaml`＋`ktx.yaml`＋遥测目录，`v3→v2` 降级命令同步回滚 WAL 权威与文件快照 | CLOSED |

## 2. 委托人裁定与现网源码锚点复核（`main @ 2a8feae9`）

- **Wave P0 第 4 项（`client-skills/lucy-connect` 接入包身份）**：按 2026-12-25 委托人明示裁定固化为「规则冻结、命名挂窗口」——本条在 S2 冻结双读兼容与 `manifestSha256` 归属校验规则，具体中性包名随 `REQ-0261` `brandSlug` 与 `REQ-0254` 公开发布窗口落定，不阻塞本条 S2。
- **现网代码锚点已核实**：
  - `webui/server/proxy/acl.ts:1895`（`LUCY_ADMIN_ROLE_ID = "lucy_admin"`、`lucy-ops`）
  - `webui/server/admin/roles.ts:815`（`lucy_config`）、`webui/server/admin/ensure-system-formal-roles-cli.ts:20`
  - `webui/server/proxy/timeout-diagnostics.ts:67-68,1556`（`originLayer`／`gateway_inactivity_timeout`／`gateway_hard_deadline`，与 `v0.44.0` `REQ-0252` `ADJ-004` 一致）
  - `webui/server/eval/suite-schema.ts:132-141`（`lucy_eval_schema_version`）
  - `webui/server/entry-performance-timing.ts:46-51`、`webui/server/display-http.ts:66`、`webui/server/eval/suite-import.ts:576-578`、`webui/server/admin/audit.ts:5342-5656`
  - `webui/server/auth/session.ts:8`、`webui/server/auth/oidc-routes.ts:23`、`webui/server/proxy/detail-result-projection.ts:12`

## 3. S3 实施阶段非阻断观察项

- S3 启动前须登记独立 UAT 套件（当前勾连表为 `not_registered`），覆盖 SC-01–SC-10 及 `access.yaml` v2→v3 前后纯 MCP 对照。
- Wave P0 与 Wave P1 严禁对存量 SQLite 物理表执行锁表物理列重命名（保留至 Wave P2）。

## 4. 终审判定

**READY（S2 终稿确权）**。全部 5 项 Major 阻断项（Round 1–2 M-01–M-03 + Round 3 M-04–M-05）已闭合，Spec／Plan v0.4 达成内部一致且与 `codename-freeze-baseline.json`、`REQ-0171` WAL 权威及 `REQ-0252`／`REQ-0251`／`REQ-030-025` 契约对齐。S2 终稿确权 ≠ S3 开发授权 ≠ UAT PASS ≠ 可上线。
