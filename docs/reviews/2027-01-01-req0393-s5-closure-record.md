# REQ-0393（A1 个人静态 HTML 报告托管 M1）S5 功能合同收口记录

| 字段 | 内容 |
|---|---|
| 稳定 ID | [REQ-0393](../backlog/entries/REQ-0393-html-snapshot-hosting-mvp.md)（历史编号 `REQ-0374`；母蓝图 [REQ-0373](../backlog/entries/REQ-0373-agent-app-hosting.md)） |
| 配对文档 | [Spec v0.9](../specs/lucy-20261231-html-snapshot-hosting-mvp-spec.md) · [Plan v0.9](../plans/lucy-20261231-html-snapshot-hosting-mvp-plan.md) · [核心技术合同 v0.6](../design/design-2027-01-01-app-hosting-core-contracts.md) |
| S2 独立终审 | [2027-01-01-req0393-m1-s2-independent-review.md](2027-01-01-req0393-m1-s2-independent-review.md)（APPROVED，裁定 `ADJ-036`） |
| 测试台跑次 | `UAT-SUITE-REQ0374-HTML-SNAPSHOT-MVP` → [2027-01-01-m1-docker-uat.md](../qa/uat/suites/req0393-html-snapshot-hosting-mvp/runs/2027-01-01-m1-docker-uat.md)（**PASS WITH FINDINGS**） |
| 候选提交与构建 | `43e1a90f279c23a4ec8cd3ff3bca4b363a613906`（`gitDirty=false`，`lucy-req0393:m1`，PR #361 分支 `feat/req0393-html-snapshot-hosting-mvp`） |
| 收口日期 | 2027-01-01 |
| 收口结论 | **S5（M1 功能合同已收口）** · 不表示可上线；不代表 `B1-a`（`REQ-0394`，维持 S1）或母蓝图 `REQ-0373`（维持 S0）已完成 |

## 1. 验收与工程门禁汇总

1. **隔离 Docker `lean` `2C/4Gi` 三阶段 UAT（PASS WITH FINDINGS）**：
   - Phase 1（默认关闭 + 负载前 `mip local` 10 次）：开关关闭下个人路由与管理作者路由全 404 + `Cache-Control: no-store`，MCP 工具清单 0 个 `app_*` 工具；原只读问数 10/10 0 错（P50 `428.33 ms`）。
   - Phase 2（启用全链路 + 真实前台 Chrome `159.0.8154.113` 1440×900）：Owner 角色作者绑定区、重复绑定 409、Author A 独立激活与登录、无管理员权限 401、取消阻断、15 项定点数字对账、恶意脚本与期名错位模板拦截、双 `dry_run` 与幂等重放、待确认不激活、本人确认生效（`199 ms`）、D2 壳层（`sandbox=""` + `pointer-events: none` + `tabIndex=-1` + `aria-hidden="true"` + 外层可访问复制 + `sr-only`）、20 次冷首访（P50 `255.89 ms` / P95 `435.35 ms`）、20 次同版复访（P50 `106.34 ms` / P95 `155.28 ms`）、20 次独立 API 读取（P50 `9.41 ms` / P95 `14.81 ms`）、10 次加载期并发 `mip local`（0 错，P50 `567.12 ms`）、Author B / Admin / 匿名严格隔离全部通过。
   - Kimi CLI `2.11.1` 实机 MCP 探针（独立空技能目录）：本地 HTML 对照 0 次托管调用；显式托管 3/3 独立会话在实机 Docker MCP 网关拿到真实 `correlationId`。
   - Phase 3（`docker compose down + up -d --wait` 重启复访 + 在线撤权 + 保守恢复 + 卸载后 `mip local`）：重启后原书签复访 `282 ms`、摘要一致且零新增查库；在线前台来源撤销 `20.442 s ≤ 30 s` 自动卸载停显；保守恢复检测回滚立即冻结、解冻后旧撤销快照永久返回 404 不复活；卸载后 10 次 `mip local` 0 错；容器实测峰值 `CPU 19.45% / Mem 389 MiB / 4 GiB (9.50%)`。
   - 清理完成：已执行 `docker compose -p lucy-req0393-uat ... down`（0 残留容器，保留命名卷 `lucy-req0393-uat_lucy-demo-data`），全程未使用 `docker restart`。
2. **首败修复闭环**：
   - `e28c37e4b`：将 `app_capture_prepare` / `app_snapshot_apply` / `app_snapshot_publish` 登记到 `META_TOOLS` 并在 `role-templates.ts` 显式排除出 `LUCY_ADMIN_TOOLS`，解决角色保存 `tool_unclassified`。
   - `43e1a90f2`：为 `app_capture_prepare` 的 `inputSchema` 补齐自描述字段说明，解决干净 Kimi CLI 猜测未登记 `source_key` 的首败。
3. **静态门禁与自动化回归**：
   - `tsc --noEmit` 0 错误、`vite build` 通过；
   - `webui` `pretest` 6 项全绿（`terminology`、`ia-boundary`、`url-driven-input`、`copy-surfaces`、`button-feedback`、`design-system` DS-R1..R5=0）；
   - `lint:server-sync-io`、`lint:uat-verdict`、`lint:uat-anti-greenwash`、`lint:e2e-ledger`、`lint:evidence-redaction`、`lint:spec-docs` 均通过；
   - Vitest 专项与回归全绿。

## 2. 收口边界与保留 Findings

- **收口范围**：仅收口 M1（`REQ-0393` / `A1` 单进程默认 Docker 拓扑下的个人纯静态 HTML 快照托管功能合同）。
- **明确不收口 / 留待后续**：
  - `REQ-0394`（B1-a 实名分享与撤回）：维持 `S1`（`NOT RUN`），M1 已按 `ADJ-036` 冻结最小预留引用字段与失效语义。
  - `REQ-0395`（A3 交互增强）与母蓝图 `REQ-0373`：维持 `S0`。
  - 多进程 split/WAL 拓扑支持与发布档 `UAT-MIP` 压测归 Release Gate；split 拓扑下托管默认 fail-closed 关闭。
  - Kimi CLI `2.11.1` 客户端侧 `select_tools` 偶发路由回退（F-01）与未等自然 24 小时跨夜时钟（F-03）已在跑次报告如实披露，不阻断 M1 功能合同收口。
