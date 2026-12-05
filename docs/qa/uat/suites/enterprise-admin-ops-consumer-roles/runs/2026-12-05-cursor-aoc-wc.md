# 2026-12-05 Cursor — REQ-0170 W-C（同候选隔离栈）

| 元数据 | 内容 |
|---|---|
| Suite / REQ | `UAT-SUITE-ENTERPRISE-AOC-ROLES` / **REQ-0170** |
| 范围 | W-C：AOC-07、AOC-08／SC-10、AOC-13（SC-18b／18c）；复核 SC-18a |
| 环境 | 隔离 `lucy-aoc-req0170`＠`http://127.0.0.1:55181`／MCP `57886`；同候选 [R0](2026-12-05-cursor-aoc-isolate-r0.md)／[W-A](2026-12-05-cursor-aoc-wa.md)／[W-B](2026-12-05-cursor-aoc-wb.md) |
| 证据 | [evidence/](2026-12-05-cursor-aoc-wc/evidence/)（[wc-api-probe.json](2026-12-05-cursor-aoc-wc/evidence/wc-api-probe.json)） |
| 总判定 | **W-C 本波 PASS**。整套仍 **NOT PASS**（W-B 的 06／12／18 BLOCKED、17 NOT RUN 未解）。开发台仍 S4。≠ 功能合同收口；≠ 可上线 |

## 用例矩阵

| 用例／子项 | 结果 | 要点 |
|---|---|---|
| AOC-07／SC-08 | **PASS** | 正式 Role `lucy_admin` 说明以「全启用表」起笔；兼容旧称 Platform Explorer／平台探索；机器 ID 仍 `lucy_admin`，文案明示不是站点 Admin／不是第四站点角色。[API](2026-12-05-cursor-aoc-wc/evidence/wc-api-probe.json) · [Agent 绑定「lucy_admin 全启用表」](2026-12-05-cursor-aoc-wc/evidence/aoc07-agent-bind-pe.png) · [Role 详情](2026-12-05-cursor-aoc-wc/evidence/aoc07-lucy-admin-role.png) · [手册摘录](2026-12-05-cursor-aoc-wc/evidence/aoc07-handbook-snippets.txt) |
| AOC-07／SC-09 | **PASS** | `lucy_ops_reader`／`lucy_config` 说明标明授权角色／配置助手能力包，**非第四站点角色**（同 API hits） |
| AOC-08／SC-10 | **PASS** | 伪造 create／patch role → `ADMIN_ROLE_INVALID`（400），无 Ops 回退；旧值 `admin` create → 归一化为 `operator`；API 枚举仍仅 `owner`／`operator` |
| AOC-08／SC-18a 复核 | **PASS** | API 仍返回 `owner`／`operator`；账户页显示 Admin（所有者）／Ops（运维） |
| AOC-13／SC-18b | **PASS** | required：账户页明示仅 Admin／Ops 两档登录路径；不为 Explorer／全启用表／配置助手新增登录枚举。[截图](2026-12-05-cursor-aoc-wc/evidence/aoc13-required-accounts.png) |
| AOC-13／SC-18c | **PASS** | open：临时 compose override（`LUCY_DEPLOYMENT_MODE=development`＋`LUCY_WEBUI_AUTH=off`；customer 默认永不解析 open）→ 账户页「不提供账户隔离／不能借开放模式宣称…」；无「新建账户」。验后已恢复 customer／required，`aoc_owner` 登录成功。[截图](2026-12-05-cursor-aoc-wc/evidence/aoc13-open-accounts.png) |

## 计时（观察窗）

| 证据项 | 模式 | 浏览器 | API |
|---|---|---|---|
| required 账户页诚实边界可见 | 前台 | 进 `/admin/accounts` 后即时可见 | `GET /api/admin/admins` mode=required |
| Agent 绑定区「全启用表」主称 | 前台 | 进 `/admin/agents/aoc_pe_1` 后即时可见 | `GET /api/admin/roles` |
| open 账户页诚实边界 | 前台 | override 后进 `/admin/accounts` 即时可见 | `GET /api/auth/status` → open |
| SC-10 伪造枚举拒绝 | API | — | create／patch ＜1s → 400 `ADMIN_ROLE_INVALID` |

## 未执行／缺口（诚实）

- 整套仍受 W-B：**AOC-06／12／18 BLOCKED**；**AOC-17 NOT RUN**
- AOC-14／15 远期；AOC-19–24 架构后续波
- 本波未重跑 W-B 全量复核（Plan 要求套件 PASS 前须同候选齐；当前不以本波冒充套件 PASS）

## 判定

W-C 首次出口子项（SC-08／09／10／18b／18c）本候选通过 → **本波 PASS**。  
因 W-B 必做项仍 BLOCKED／NOT RUN → **整套仍 NOT PASS**；不得升 S5。下一步：补同候选 LCR（解锁 06／18）与 MIP／Explorer 夹具，或保持诚实 INDEX。
