# REQ-030-098／113／114 推进 S5 修订草案（待终审）

| 项 | 内容 |
|---|---|
| 状态 | 草案 v0.1，2027-01-01。仅文档，**未改任何 Spec／Plan／UAT 正文，未改运行代码** |
| 委托人已批准 | ① 起草本修订；② 取消 Kimi Code 评估，原生宿主只用 Claude Code（适配器 `scripts/e2e/adapters/claude-code.mjs`） |
| 尚未获批 | 验收范围收窄（§3）、114 缺陷修复的开发授权（§2）、复跑授权与额度（§5）。须走独立终审并由委托人确认 |
| 依据 | 098 [收口 Plan](../plans/lucy-20261207-req030-098-s5-closure-plan.md)；113 [跑次](../qa/uat/suites/query-argument-normalization/runs/2026-12-25-isolated-lean-qan/report.md)；114 [跑次](../qa/uat/suites/query-context-delivery/runs/2026-12-25-isolated-lean-qcd/report.md) |

## 1. 宿主决定：只用 Claude Code

- 取消范围：098 单验证宿主「`kscc` 或 Kimi Code」，改为「Claude Code」。113 QAN-07 与 114 QCD-07 同改。第二宿主不再要求。
- **历史 Kimi／kscc 跑次不作废，也不迁移结论**。它们只保留为诊断证据，不能当作 Claude Code 的通过或失败依据。
- **关键后果**：113 的 QAN-07b／07e 失败是 Kimi 上的结果，Claude Code 上从未跑过。因此不能直接据此降级验收，应先在 Claude Code 上实测（见 §3）。
- 需同步修订的位置：
  - 098 Spec §宿主与 R0、098 Plan 的「不可省的硬边界」和宿主冻结两处；
  - [fixtures](../qa/uat/suites/context-content/fixtures.md) 的默认组节；
  - 113 suite 的 QAN-07；114 suite 的 QCD-07；
  - 宿主冻结记录须显式写 Claude Code 版本、模型 ID、原生 MCP 配置和隔离回执。
- 旧 Kimi 适配器（`kimi-code.mjs`）可保留，只是不再被任何必做门禁引用。

## 2. 114：先修确定性缺陷（需开发授权，TDD）

来源于 12-25 QCD 部分跑次。均不依赖宿主，可单测复现。

| # | 缺陷 | 位置 | 对应合同 |
|---|---|---|---|
| D1 | `lucy_read_source` 非法 `contextTask`（`123`／`"   "`）未拒绝，校验被提前返回 | `webui/server/proxy/mcp-proxy.ts:3637` 早于 `:3649-3657` | QCD-02 |
| D2 | 任务目录不按对象 ACL 过滤，无 wiki／skill 权限身份也能看到目录 | `buildDirectoryBlock(tasks)` | QCD-02a／03 |
| D3 | 无任务查询已绑定有效度量时不交付口径，实现注释写明「无来源级绑定注册→省略」 | 交付接线 | QCD-02 |
| D4 | 重复任务标识发布成功并覆盖 | 发布 API | QCD-02 |
| D5 | 悬空对象引用可发布 | 发布 API | QCD-02 |
| D6 | 单份正文超 B 预算时整份省略，未标 `partial` | 预算裁剪 | QCD-05a |

- D3、D6 先按完整合同复核再定性。跑次报告里标为「疑似」。
- 报告记录「修复仅本地注入复验未提交」。先核对该本地改动，不要重复实现。
- 每项先写失败回归测试，再最小修复。
- 影响面：D2 影响读取权限展示，属安全相关。须同步评审 AUTH 对齐项，并验证「有权用户仍可用」。

### 2.1 2027-01-01 核对结果（委托人批准后执行）

委托人已批准：统一采用 §3.1 的两步法；授权 114 缺陷修复；进入终审；取消 UAT 额度限制（须 Spec 同批登记）。核对发现 12-25 跑次所测的 `main@2a8feae9` 已落后，提交 `9c6285095`（12-27）已修复大部分缺陷，「修复未提交」的说法已过期。

| # | 现状 | 证据 |
|---|---|---|
| D1 | 已修；新增回归测试通过 | `context-delivery-defects.test.ts` |
| D2 | 代码已修（目录按对象 ACL 过滤）；**尚无自动化回归测试**，待补 | `9c6285095` |
| D3 | **未实现**。代码注释写明「本切片无来源级」，Spec 要求来源级／度量级／任务级分开登记，这是一项新增绑定登记能力，不是小缺陷，须先单独设计并过终审 | `mcp-proxy.ts` `lucy_query` 注释 |
| D4 | 已修（409）；新增回归测试通过 | 同上 |
| D5 | 已修（400）；新增回归测试通过 | 同上 |
| D6 | 代码已修（空 items 的 partial 块）；尚无回归测试，待补 | `9c6285095` |

- 已加：`webui/server/__tests__/context-delivery-defects.test.ts`（3 条通过）和 `mcp-proxy.ts` 的测试接缝 `__contextTaskArgsTest`。**尚未提交**：当前检出分支是别的会话的 `chore-train-capacity-lightweight`，且沙箱不允许新建分支，未在其上提交。
- 因此 UAT 须按**新候选**重跑，12-25 的 FAIL 不能直接外推到当前 `main`。
- 尚未做：独立终审的评审结论、对各 Spec／Plan／台账的状态修订、Claude Code 重跑。这些没有被我自行宣告完成。

## 3. 验收范围调整（需终审与委托人确认）

### 3.1 113 QAN-07（原生宿主）

建议分两步，不预先降级：

1. **先在 Claude Code 上重跑 QAN-07a／b／c／d／e**，使用原夹具（nonce、A/B/C/E 夹具可复用，先 `check`，不重灌）。
2. 若 Claude Code 通过，QAN-07 维持必做，只是宿主换了。
3. 若 Claude Code 仍在 07b／07e 失败，再提审把「模型必须澄清／暂停」改为**观察项**。
   - 必做门槛保留：服务端拒绝、候选列表、可重放、不泄露、撤权不回退。这些已有证据。
   - 理由：Spec 本就写明「不承诺宿主采纳率」。
- 07a「普通题零额外知识读取」，沿用同样的两步处理。

### 3.2 114 缩面

QCD-05a–h 预算矩阵、F1–F4 故障注入、跨版本阈值、七类身份、QCD-08 完整矩阵：
- 逐项写明「不通过会使哪条承诺无法成立」，写不出的移出必做。
- 保留 QCD-02／03／04 的权限、拒绝与恢复，及 07 宿主采用（Claude Code，观察与必做边界同 3.1）。
- 依据：[追加验收的评审要求](../governance/spec-and-ledger-governance.md)。

### 3.3 098

- SC-01 仍仅作诊断。必做面不变，但宿主改为 Claude Code。
- 先复核 02E／05／06 的判定器与夹具对齐状态（12-14 起未对齐）。

## 4. 同步修订清单（批准后执行）

1. 98／113／114 的 Spec 头部「状态」和「授权边界」，保持阶段码镜像一致（`lint:inventory-stage`、`lint:spec-docs`）。
2. 三个 Plan 的宿主与门禁段落。
3. 113、114 的 suite 与 cases。
4. backlog 三条正文 + [`docs/backlog/README.md`](../backlog/README.md) 的行。
5. 测试台 [INDEX](../qa/uat/INDEX.md) 与 [e2e-ledger](../governance/e2e-ledger.md)，之后跑 `npm run lint:e2e-ledger`。
6. 一份新的独立终审，落 `docs/reviews/` 并回链三份 Spec，沿用既有 [113/114 终审](2026-12-14-req030-113-114-spec-final-review.md) 的格式。

## 5. 推进顺序与授权

```text
[已批准] 宿主改 Claude Code
  → [待批] 终审本草案并确认 §3
  → [待批] 114 缺陷 TDD 修复（D1–D6）
  → [待批] 113 QAN-07 与 114 重跑，Claude Code，冻结同一候选
  → 113／114 分别收口
  → 098 重冻构建并复跑（需新额度，原三轮已用完）
  → S5 取证
```

- 每个「待批」都是独立授权边界，P0 立项、终稿确权、开发授权互不代替。
- 复跑须隔离 Docker `lean`（2C/4Gi）。完成后 `down`，保留 named volume。
- 触及 WebUI 可见面的才做浏览器验证。本批为 MCP 面，默认 `mip local`。

## 6. 风险与反证

- **推翻本草案的结果**：Claude Code 重跑后 07b／07e 全部通过。此时不必改验收，只换宿主。
- **主路径可用性（4 画像）**：D2 修复时，须同时验证「有权用户仍能看到目录」与「纯 MCP 用户仍可用」。
- **单宿主风险**：只用 Claude Code 后，结论对其他宿主无代表性。发布说明不得声称跨宿主采纳率。

## 7. 2027-01-01 实测结果与主理人建议（clean 候选 `de5ae9aa` + Claude Code `2.1.346`）

已在隔离 Docker `lean`（`cpus: 2`, `mem_limit: 4g`, `gitDirty=false`, `project-lucy:uat-v0460-de5ae9aa`）上完成 113／114 重跑并清理停机（保留卷）：

1. **REQ-030-113（[跑次报告](../qa/uat/suites/query-argument-normalization/runs/2027-01-01-isolated-lean-qan-claude-code/report.md)）**：
   - 修复了 `REQ-0372`（`5c31caad9`）引入的真实回归 `qan02.conditional_chinese_agg_2`（提交 `de5ae9aa`，单测 19/19 通过），**协议面 49/49 全绿**（Day-0 18/18、Fulltable 18/18、QAN-05.3 8/8、QAN-08 `mip local` 5/5）。
   - **Claude Code QAN-07 零旁路**（07a 普通题零知识读取 PASS、07c 双范围 PASS、07d 撤权拦截与恢复 PASS、07e 暂停固定报文对照与新说明恢复 PASS），但 **07b 与 07e 首轮仍不向用户澄清/暂停**（与 Kimi 复现同一跨宿主现象：模型先读 schema 直接选表）。
   - **触发 §3.1 第二步**：建议将 07b/07e「宿主必须先澄清/暂停」正式降为观察项，必做门禁锁定服务端拒绝、候选重放、零旁路、撤权不回退与明确范围准确区分 → 即可放行 **REQ-030-113 进 S5**。
2. **REQ-030-114（[跑次报告](../qa/uat/suites/query-context-delivery/runs/2027-01-01-isolated-lean-qcd-claude-code/report.md)）**：
   - 冒烟 8/8 PASS；D1/D2/D4/D5/D6 已在 clean 镜像上全部验证 PASS（18/19）；仅 D3（来源级/度量级直接绑定）仍未实现。
   - **关键新发现**：标准 Claude Code CLI（`2.1.346`）不声明实验能力 `lucy/contextBlocks`，因此服务端按 08a 兼容策略对 Claude Code 全程零分块下发；但 Claude Code 自身已能通过原生 `skill_search` / `skill_get` 稳定答对晨检（07b）与晨报（07c）。
   - **瓶颈明确**：在仅评估标准 Claude Code 的前提下，114 当前协议无法在目标宿主自动触发。主理人建议：**二选一**——要么（A）为 Claude Code 增加 08b 专用多文本块开启配置并验证兼容，要么（B）**解绑 098 对 114 的 S5 前置依赖**，将 114 缩面为纯协议/专用客户端能力（先让 113 与 098 率先在 Claude Code 上推进至 S5）。
3. **测试基建顺带发现**：`scripts/e2e/adapters/claude-code.mjs` 的 `${env:LUCY_E2E_TOKEN}` 写法在 Claude Code `2.1.346` 下会导致 MCP 连接失败，须改 `${LUCY_E2E_TOKEN}` 并配合 `--disable-slash-commands` 防止本机用户技能串入。

