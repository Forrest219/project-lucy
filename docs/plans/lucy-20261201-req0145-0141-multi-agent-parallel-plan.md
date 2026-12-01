# REQ-0145 + REQ-0141 多 Agent 并行收口 Plan

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | 编排 Plan／v1.0 |
| 日期 | 2026-12-01 |
| 状态 | 编排草案。配对功能 Spec 均为 **S3｜已获开发授权**。本文件不另授开发权；≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |
| 授权边界 | 仅覆盖 [REQ-0145 Spec](../specs/lucy-20261201-admin-list-first-page-spec.md) SC-01–08 与 [REQ-0141 Spec](../specs/lucy-20261130-role-save-resilience-spec.md) SC-01–06 的运行代码、隔离注入器与本机 Docker／规模档／target-3m UAT。不授权出包、导航变更、REQ-0143／0144 实现，不把 0141 文末未冻结参数写成验收通过条件 |
| 配对材料 | 0145：[Spec](../specs/lucy-20261201-admin-list-first-page-spec.md) · [Plan](lucy-20261201-admin-list-first-page-plan.md) · [UAT](../qa/uat/suites/admin-list-first-page/suite.md)；0141：[Spec](../specs/lucy-20261130-role-save-resilience-spec.md) · [Plan](lucy-20261130-role-save-resilience-plan.md) · [UAT](../qa/uat/suites/role-save-resilience/suite.md) · [RSR-03 跑次](../qa/uat/suites/role-save-resilience/runs/20261130-2400-rsrr03.md) |
| 目标出口 | 两条均达 **S5｜功能合同收口**（测试台有正式跑次且 SC 全关；写收口记录；回写需求池／INDEX／e2e-ledger）。**≠ 可上线** |

> **For agentic workers:** 推荐用 subagent-driven-development：每个泳道一个 fresh subagent，泳道内按任务串行；波次之间由编排者做合并门禁。步骤用 checkbox 跟踪。

---

## 目标

**Goal:** 并行完成治理列表第一页打开（0145）与角色保存韧性剩余合同（0141），各自闭环到 S5。

**Architecture:** 两条产品线文件面几乎不重叠，按「泳道并行 + 共享锁串行」编排。0145 以绿场实现为主（服务端分页 → 前台消费 → 规模档 UAT）；0141 以已有实现缺口补齐 + 剩余 UAT 矩阵为主（RSR-01／02／04／05／06）。唯一共享热点是 `webui/server/admin/roles.ts`——列表分页属 0145，保存／回执／归因属 0141，用文件锁分时段。

**Tech Stack:** Lucy WebUI（Fastify + React）、本机 Docker demo／规模档、`target-3m`、真实 KTX、前台 Chrome、既有 RSR 注入器与采样器。

## Global Constraints

- 主路径可用性优先：合法问数／MCP 不得因本条改动变成无逃生不可用。
- 导航 IA 不改：不碰 `webui/src/app/navigation.ts`、不新增页内分页 Tab。
- Docker 对齐：验收本机 compose；默认不谈客户 K8s／出包。
- 0145 验收必须用 **规模档**（≥500 Agent／1500 Token／200 正式角色／≥2000 授权表）；lean／腾讯云小数据不得主张通过。
- 0141 验收用隔离栈 `target-3m` + `2C/2Gi`；文末四项未冻结参数不得写进断言默认值。
- 0141 合同第 4 条硬约束：仅本地拥塞导致的缺测 **不** 触发 KTX 重载、MCP 准入暂停或整实例摘流。
- 不改写 REQ-0131／0132／0133／P1-75／P1-81 已收口合同；只复用其接口。
- 提交仅在委托人明示时由编排者统一做；泳道 Agent 默认不 commit、不 push。
- WebUI 用户可见面必须真实前台浏览器＋即时计时（与 API 分列）。

---

## 开工前置

开跑前置＝§0 现状差集核对无阻塞＋§1 泳道与文件锁登记完成＋Wave 0 共享准备（规模档 ensure＋栈健康，见 §2）。Global Constraints 全表作为各泳道开跑前确认项。

## 0. 现状差集（开跑前只读）

| 条目 | 已有 | 缺口 |
|---|---|---|
| **0145** | Spec／Plan／UAT 套件已登记；开发授权已获 | 名单接口仍返回全集；前台无服务端分页／并行预取；规模档 UAT NOT RUN |
| **0141** | 因果诊断、本地拥塞分类、目录复用／保存归因相关代码与单测已在树内；R0 PASS；**RSR-03 部分 PASS**（臂 1／3 PASS，臂 2 越窗 BLOCKED＝注入器天花板） | RSR-01／02／04／05／06 **NOT RUN**；Finding F-R3-1（`localCongestion` 未透出到 status／causal）；文末参数未冻结；未写 S5 收口 |

---

## 1. 泳道与文件锁

### 泳道总览

```text
Wave 0  共享准备（串行，编排者或 Prep Agent）
   │
   ├──────────────┬──────────────┐
   ▼              ▼              ▼
Wave 1A         Wave 1B        Wave 1C
0145 服务端     0141 缺口补齐   0141 UAT 基建复检
分页 API        （F-R3-1 等）   （事故栈／注入器）
   │              │              │
   ▼              │              │
Wave 2A         │              │
0145 前台＋压缩  │              │
   │              ▼              ▼
   │         Wave 2B ────────────┘
   │         0141 UAT 矩阵
   │         （01→02∥04→05→06）
   ▼              │
Wave 3A         Wave 3B
0145 规模档 UAT  0141 全矩阵汇总
   │              │
   └──────┬───────┘
          ▼
Wave 4  双线 S5 收口（串行，编排者）
```

### 文件锁（冲突面）

| 锁名 | 路径 | 持有泳道 | 规则 |
|---|---|---|---|
| **L-ROLES** | `webui/server/admin/roles.ts` | 默认 **A-145-API**；0141 仅在 Wave 1B 需要改保存路径时申请 30 分钟独占 | 同时只许一个 Agent 写 |
| **L-AGENTS** | `webui/server/admin/agents.ts` | **A-145-API** | 0141 不碰列表 GET |
| **L-TOKENS** | tokens 列表路由所在文件（`agents.ts` 或独立 tokens 模块，以现树为准） | **A-145-API** | — |
| **L-OPS** | `webui/server/admin/ops-steps.ts` | **A-145-API** | 0141 注入器可读不可改生产截断语义 |
| **L-ROW** | 行权限列表／选项路由（现树 `RowPolicy*`／admin 路由） | **A-145-API** | 选项小接口新建归本锁 |
| **L-FE-LIST** | `webui/src/pages/admin/{AgentList,Tokens,RoleList,RowPolicyView,OpsSteps}.tsx` 及直接依赖 | **A-145-UI** | 不改 RoleDetail 保存交互 |
| **L-DIAG** | `webui/server/runtime/{causal-diagnostics,self-heal,stuck-watchdog}.ts`、`admin/mcp-runtime.ts`、`admin/causal-diagnostics-routes.ts` | **A-141-FIX** | 0145 不碰 |
| **L-DISPLAY** | `webui/server/display-snapshot.ts` | **A-141-FIX**（仅缺口） | 0145 不碰 |
| **L-UAT-141** | `docs/qa/uat/suites/role-save-resilience/**`、`scripts/uat/role-save-resilience-*.mjs` | **A-141-UAT** | 写跑次／sampler；不改产品代码 |
| **L-UAT-145** | `docs/qa/uat/suites/admin-list-first-page/**` | **A-145-UAT** | — |

无锁路径可并行。任何 Agent 发现需越锁：停手 → 向编排者报路径 → 重新排队。

### Agent 角色卡

| Agent ID | 职责 | 只读必读 | 禁止 |
|---|---|---|---|
| **Prep** | Wave 0：镜像／规模档／栈健康 | DEVELOPMENT Docker 节；本 Plan §2 | 改产品代码 |
| **A-145-API** | 五名单服务端分页＋行权限选项拆分＋压缩中间件 | Spec 0145 §范围／SC；Plan 0145 步骤 1–4 | 改 RoleDetail／自愈／导航 |
| **A-145-UI** | 前台分页条、服务端筛选消费、路由并行预取 | Spec 0145 交互合同／E1–E40；design-system 按钮／网格 | 客户端切全量冒充分页；改导航 |
| **A-145-UAT** | 规模档 ALP-01–08 真实浏览器跑次 | suite.md；CONVENTIONS 浏览器＋计时 | lean 冒充规模档 |
| **A-141-FIX** | F-R3-1 与 SC 缺口补丁；必要时保存路径微修 | Spec 0141 合同 1–5；RSR-03 findings | 放宽合同第 4 条；冻结未决参数进断言 |
| **A-141-UAT** | RSR-01／02／04／05／06（可再拆子 Agent） | cases.md；fixtures；runs/README；既有 injectors | 无隔离栈改宿主；把 PASS WITH GAP 写成 S5 |
| **Closer** | 双线证据审计 → S5 收口记录 → 池／INDEX／ledger | DEVELOPMENT 状态登记；e2e-ledger | 无 UAT PASS 宣称收口 |

---

## 2. Wave 0 — 共享准备（串行，~30–45 min）

- [ ] **W0.1** 确认分支 `lucy-v0.35` 已含最新拉取；工作树无未提交冲突于锁表路径。
- [ ] **W0.2** 平滑升级 demo（保留数据）：`BUILDPLATFORM=linux/arm64 npm run demo:upgrade`（或已有 healthy 栈则跳过 rebuild）。
- [ ] **W0.3** 规模档 ensure：`npm run uat:scale-baseline:ensure`（或 `demo:upgrade:scale`）；`check` 确认 Agent≥500／Token≥1500／正式角色≥200／授权表≥2000。
- [ ] **W0.4** 0141 隔离栈探活：候选栈（历史 `lucy-rsr-uat`）与事故栈（历史 `lucy-rsr-incident`）是否仍可用；不可用则按 `scripts/uat/role-save-resilience-stack.mjs` 重建，**不** `--fresh` 清错卷除非夹具损坏。
- [ ] **W0.5** 记录 WebUI／MCP 实际端口到 `inbox/req0145-0141-ports.md`（编排者共享给所有泳道）。
- [ ] **W0.6** 门禁：两栈 `healthy` + 规模档 check 绿 → 解锁 Wave 1 三线并行。

**产出：** 端口备忘、规模档 check 摘录、0141 栈状态一行表。

---

## 3. Wave 1 — 三线并行

### 3.A A-145-API｜服务端分页（持 L-AGENTS／L-ROLES／L-TOKENS／L-OPS／L-ROW）

**契约（五名单统一查询参数）：**

```text
page: integer ≥ 1，默认 1
pageSize: 固定 50（忽略客户端其它值或 400）
既有 filter／search／sort 查询参数保持语义；先滤再排再切页
响应增加：
  data.items | data.<listKey>  // 仅本页 ≤50
  data.page: { page, pageSize, total }  // total＝筛选后全集口径
```

- [ ] **T145-1** 单测先红：为 agents／tokens／roles／ops-steps／row-policies 列表各写「page=1 返回 ≤50 且 total≥51（规模夹具或合成）」用例；落在既有 `webui/server/__tests__/admin-*.test.ts` 或新建 `admin-list-first-page.test.ts`。
- [ ] **T145-2** 实现 `GET /api/admin/agents`（及 roster／默认列表路径中面向名单页的那条）服务端切页；页头 summary／statistics **不得**依赖下载全部 agent 行到浏览器。
- [ ] **T145-3** 实现 `GET /api/admin/tokens`、`GET /api/admin/roles` 同样契约；角色默认仍 `includeTemplates` 现行默认（正式角色）。
- [ ] **T145-4** 行权限：表清单第一页只编译当前页行授予；**新建**选项小接口（连接／Schema，无逐表授予）；打开页＝一次表清单＋一次选项。
- [ ] **T145-5** 运维步骤：在既有 2000 行／1h 截断之后再切 50；截断原因字段保留。
- [ ] **T145-6** 五条 JSON 在 `Accept-Encoding` 含 gzip／br 时压缩（复用 Fastify 压缩插件或现有中间件；无则最小接入，不改其它路由语义）。
- [ ] **T145-7** 单测全绿；手跑 curl 规模档抽检 Agent `page=1` 行数与 `Content-Encoding`。

**完成定义：** SC-01／03／04／05 的 API 侧可测；交给 A-145-UI。

### 3.B A-141-FIX｜合同缺口补丁（持 L-DIAG，必要时短借 L-ROLES／L-DISPLAY）

- [ ] **T141-1** 关闭 F-R3-1：探针 `timing.localCongestion`（或等价）透出到管理可读 status／causal 事件；种类可检索；**不**因此触发重载。补 `role-save-resilience.test.ts`。
- [ ] **T141-2** 对照 Spec SC-01／02／06 与现码：列出「已有单测覆盖／缺集成断言」差集到 `inbox/req0141-sc-gap.md`。仅对差集补最小代码；目录复用与 idempotent `operationId` 已有则不重写。
- [ ] **T141-3** 若 RSR-02 需要「写入开始后、提交前有界扣留」，扩展隔离注入器（`runs/injectors/` 或 `scripts/uat/role-save-resilience-*.mjs`），默认关闭，仅 UAT 环境变量启用。
- [ ] **T141-4** 不把 Spec 文末未冻结参数写进断言；若 UAT 需要数值，先在 Spec Changelog 追加「冻结记录」小节并请编排者确认后再用。

**完成定义：** 相关 vitest 绿；差集文档交 A-141-UAT。

### 3.C A-141-UAT-Prep｜栈与注入器复检（持 L-UAT-141 只读产品树）

- [ ] **T141-P1** 复检事故镜像 `f5f2eb95`／候选镜像摘要；与当前 HEAD 候选重建策略写明（候选应用含 T141 补丁的新镜像 tag）。
- [ ] **T141-P2** 验证 injectors：`rsr-sched-*`、`rsr-arm*`、display-hold 仍可调用；记录 F-R3-2（饥饿下 MCP 客户端截止）为已知观察。
- [ ] **T141-P3** 输出 Wave 2B 日程表：建议顺序 RSR-01 → RSR-02 →（并行）RSR-04 → RSR-05 → RSR-06；RSR-03 不重跑全量，只在候选镜像变更后抽检臂 1 冒烟。

**完成定义：** 栈表 + 日程交编排者 → 开 Wave 2B。

---

## 4. Wave 2 — 0145 前台 ∥ 0141 UAT 矩阵

### 4.A A-145-UI｜前台（持 L-FE-LIST；API 契约已合并）

- [ ] **T145-8** 五页请求改带 `page`／筛选参数；表格只绑本页 rows；页头展示「本页起止／筛选后 total」。
- [ ] **T145-9** 翻页控件：次级按钮，**不做** primary；页头既有新建／签发／配置／刷新保持单一 primary（E2／E10／E18／E26／E34）。
- [ ] **T145-10** 搜索／筛选打到服务端并 `page=1`；禁止只滤当前 50 行。
- [ ] **T145-11** 并行预取：直接打开与侧栏进入时，第一页请求与路由脚本同时开始（React Router loader 或等价 prefetch）；页面挂载复用同一次结果；首屏前同一名单 URL 不得打两次（SC-06／07）。
- [ ] **T145-12** 行权限页：并行拉表清单第一页 + 选项小接口；去掉第二份全表。
- [ ] **T145-13** 组件／页面测更新；`lint:design-system` 若触碰原语则全绿。

**完成定义：** 本地 lean 冒烟五页可翻页；正式判定留给规模档 UAT。

### 4.B A-141-UAT｜矩阵（可拆 2–3 个子 Agent，共享 L-UAT-141）

子 Agent 建议：

| 子 ID | 用例 | 依赖 |
|---|---|---|
| **UAT-141-A** | RSR-01 事故回放对照 | 事故栈就绪 |
| **UAT-141-B** | RSR-02 A/B/C 保存补写 | 候选含 FIX；前台 Chrome |
| **UAT-141-C** | RSR-04 真 KTX 故障 | 与 B 可并行（不同栈或错峰） |
| **UAT-141-D** | RSR-05 同窗授权／撤权 → RSR-06 进程更替回查 | 建议在 B／C 之后，复用其事件 ID |

- [ ] **T141-U1** RSR-01：自然臂 + 受控对照；未复现则按 cases 记子臂未复现／BLOCKED，不得假 PASS。
- [ ] **T141-U2** RSR-02：三子臂均有前台计时 + API 分段；同 `operationId` 单提交；合法 MCP 同窗金样。
- [ ] **T141-U3** RSR-04：可恢复臂与持续失败臂分列；本地迟到与上游失败分账。
- [ ] **T141-U4** RSR-05：授权／未授权／撤权跨越；目录代次推进时旧映射重核验。
- [ ] **T141-U5** RSR-06：更替后管理员回查因果；非管理员拒绝；诊断写失败不挡问数。
- [ ] **T141-U6** 每用例落 `runs/YYYYMMDD-*.md` + sampler／observations；回填 INDEX 行（仍标未收口直至 Closer）。

**并行注意：** UAT-141-B 与 UAT-141-C 不要共用同一 Lucy 容器写卷；C 可单独故障栈。

---

## 5. Wave 3 — 0145 规模档 UAT ∥ 0141 汇总

### 5.A A-145-UAT（持 L-UAT-145）

前置：含 0145 改动的镜像已 `demo:upgrade`（或 scale 栈）且规模档 check 绿。

- [ ] **T145-U1** ALP-01／02／03：Agent／Token／角色第一页 ≤50；Agent 解码 ≤64KiB；搜索命中第 51+；浏览器与 API 耗时分列。
- [ ] **T145-U2** ALP-04／05：行权限双请求形状；运维步骤压缩 + 截断原因。
- [ ] **T145-U3** ALP-06／07：Performance／HAR 证明并行预取与不重复。
- [ ] **T145-U4** ALP-08：一次已授权 MCP 问数 + 五页详情／刷新入口。
- [ ] **T145-U5** 跑次写入 `suites/admin-list-first-page/runs/`；更新 suite.md 结果与 INDEX。

### 5.B A-141-UAT 汇总

- [ ] **T141-U7** 对照 SC-01–06 挂跑次链接；RSR-03 沿用 20261130 证据 + 新镜像冒烟说明；臂 2 BLOCKED 保持 findings，不假装容器越窗已验。
- [ ] **T141-U8** 若正式 PASS 需挂 P1-78 MIP 交叠，按 suite「MCP 性能勾连」引用既有跑次或记缺口（缺口不阻断功能合同收口时须在收口记录写明）。

---

## 6. Wave 4 — 双线 S5 收口（串行 · Closer）

仅当对应测试台用例达可收口判定后执行。

- [ ] **C-145** 写 `docs/reviews/2026-12-01-req0145-s5-closure-record.md`；Spec／Plan／需求池条目／INDEX／e2e-ledger 同句镜像；阶段 → **S5**。
- [ ] **C-141** 写 `docs/reviews/2026-12-01-req0141-s5-closure-record.md`（日期以实际日为准）；同样回写；阶段 → **S5**。
- [ ] **C-BOTH** `npm run lint:inventory-stage`（及可选 `lint:e2e-ledger`）绿；回复委托人附 WebUI／MCP 地址。
- [ ] **C-NOTE** 明确：**功能合同收口 ≠ UAT 之外的可上线**；0143／0144 仍 S1，不顺带开工。

---

## 7. 并行度与预估墙钟

| 波次 | 并行度 | 预估 |
|---|---|---|
| Wave 0 | 1 | 0.5–1 h |
| Wave 1 | 3 | 3–6 h（0145 API 通常最长） |
| Wave 2 | 2（UI ∥ UAT 矩阵；UAT 内部最多 2 栈） | 4–8 h |
| Wave 3 | 2 | 2–4 h |
| Wave 4 | 1 | 0.5–1 h |

乐观关键路径约 **1–1.5 工作日**；0141 UAT 真故障／事故对照易碰 BLOCKED，按 cases 诚实记账，不阻塞 0145 收口。

---

## 验收

验收＝各泳道 SC 逐条挂证（0145：SC-01–08／ALP-01–08；0141：SC-01–06，含既有 RSR-03 跑次）＋§8 合并门禁 G1–G6 全过＋§10 Spec 覆盖自检。规模档与 target-3m 口径按 Global Constraints。

## 完成定义

完成定义＝元数据「目标出口」：两条均达 **S5｜功能合同收口**（测试台有正式跑次且 SC 全关；写收口记录；回写需求池／INDEX／e2e-ledger）。**≠ 可上线**。

## 8. 合并门禁（编排者检查表）
| 门禁 | 条件 |
|---|---|
| G1 | Wave 0 规模档 + 栈健康 |
| G2 | T145-7 单测绿 → 允许 A-145-UI |
| G3 | T141-4／差集文档就绪 → 允许正式 RSR-02／04 |
| G4 | ALP-01–08 全有证据 → 允许 C-145 |
| G5 | SC-01–06 均有可追溯证据（含既有 RSR-03）→ 允许 C-141 |
| G6 | 两锁表无未合并脏写；inventory-stage 绿 |

---

## 9. 风险与退避

| 风险 | 退避 |
|---|---|
| `roles.ts` 双线打架 | 0145 先合列表分页；0141 保存改动 rebase；禁止互相静默覆盖 |
| Agent 名册编译仍扫全集 | Spec 已允；UAT 只断言返回／绘制 ≤50 与时间同量级，不把「编译随页缩小」写成通过条件 |
| RSR-02 候选过快无法撞处理中窗 | 用 T141-3 有界扣留；禁止放慢生产路径蒙混 |
| RSR-01 自然臂无法复现 | 按 cases 记未复现；确定性反例优先；整链不得假 PASS |
| 规模档 ensure 过久 | Prep 独占；0141 UAT 先用既有 target-3m 卷，不抢 ensure |
| 误开 0143 看门狗方案 | 拒绝；与 0141 合同第 4 条冲突 |

---

## 10. Spec 覆盖自检

| Spec 要求 | 任务 |
|---|---|
| 0145 SC-01–03 | T145-2／3／8／10 + ALP-01–03 |
| 0145 SC-04 | T145-4／12 + ALP-04 |
| 0145 SC-05 | T145-5／6 + ALP-05 |
| 0145 SC-06–07 | T145-11 + ALP-06–07 |
| 0145 SC-08 | ALP-08 |
| 0145 导航不改 | Global + Agent 禁止表 |
| 0141 SC-01–02 | T141-2 + RSR-02 |
| 0141 SC-03 | 既有 RSR-03 + T141-1 |
| 0141 SC-04 | RSR-04 |
| 0141 SC-05 | RSR-05（+ RSR-02 同窗） |
| 0141 SC-06 | T141-1 + RSR-06 |
| 0141 合同第 4 条 | T141-1 回归 + RSR-03／04 分账 |

---

## 11. 执行手顺（委托人一句「开跑」后）

1. 编排者执行 Wave 0。  
2. 同时派发 **A-145-API**、**A-141-FIX**、**A-141-UAT-Prep**。  
3. G2 后派发 **A-145-UI**；G3 后派发 **A-141-UAT** 子矩阵。  
4. UI 合入且规模档镜像就绪后派发 **A-145-UAT**。  
5. G4／G5 后 **Closer** 做 Wave 4。  

**默认执行模式：** Subagent-Driven（每泳道 fresh subagent + 波次间人工／编排复核）。不在本 Plan 内自动 commit。
