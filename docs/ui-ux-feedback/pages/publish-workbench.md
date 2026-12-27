# Publish Workbench Feedback

本页记录 `/publish/workbench`（发布工作台）相关 UI/UX 反馈。后续浏览器核查应按条目 ID 定向执行 `Browser Check`。

## UX-PUBLISH-WORKBENCH-001: 发布流程不可发现

Status: Fixed
Route: `/publish/workbench`
Area: Page-level publish flow / wayfinding
Severity: P1
Reported: 2026-08-06

### Feedback
用户反馈「没搞清楚发布流程是啥」：进入工作台后看不到「先做什么 → 再做什么 → 最后发布」的清晰路径；Header 动作、左栏文件、中栏 Diff、右栏影响/校验块之间没有流程叙事。

### Evidence
- Screenshot: [`../assets/publish-workbench/UX-PUBLISH-WORKBENCH-001-003.png`](../assets/publish-workbench/UX-PUBLISH-WORKBENCH-001-003.png)
- 浏览器：页头 description 仅一句「查看并发布…自动重建 KTX 索引」，无步骤指示。
- Header 并排 6 个动作（校验 / 强制重建 / 上传 / 发布 / 表目录 / 导出），无「当前步骤」或 gate 说明。
- 右栏另有「校验变更」「KTX 索引」「建议命令」静态说明块，与 Header 动作重复且不构成可执行流程。
- 「发布并重建索引」在未校验时为 disabled secondary，但旁侧无「为何不可点 / 下一步点哪里」。

### Expected
首屏能回答：主路径是什么、当前卡在哪一步、下一步该点哪个按钮。建议形态之一：
- 轻量步骤条 / 状态行（如：审阅变更 → 校验 → 发布并重建索引），或
- 右栏收敛为「发布门禁」单一审阅区（待发布数 / 校验结果 / 阻断原因 / 主 CTA），
禁止再靠并列 6 按钮 + 三块说明靠用户自己拼流程。

### Browser Check
1. Open `/publish/workbench` with ≥1 pending file and without having validated.
2. Confirm a new user can identify the recommended sequence without reading Spec 35.
3. Confirm disabled「发布并重建索引」旁有可读的 gate 原因（例如「先校验变更」）。
4. Confirm 右栏不再出现与 Header 重复且不可执行的「校验变更 / 建议命令」噪声块（或已降级到帮助入口）。

### Notes
Spec 112 / `wo-202608-45` 已落地（本轮不做浏览器验证，待复核后升 Verified）。右栏改为「发布门禁」+ 步骤指示 + 下一步文案；进页自动校验；删「建议命令」。主题：`publish flow discoverability`。

## UX-PUBLISH-WORKBENCH-002: 三栏分区角色不清

Status: Fixed
Route: `/publish/workbench`
Area: Three-panel review layout (`pl-review-layout`)
Severity: P1
Reported: 2026-08-06

### Feedback
用户反馈「待发布变更、`semantic-layer/demo-mysql/_schema/dataforai.yaml`、变更影响范围」三个分区让人摸不着头脑：不清楚左选文件、中看什么、右栏影响与发布的关系。

### Evidence
- Screenshot: 同上 `UX-PUBLISH-WORKBENCH-001-003.png`
- CDP / DOM：`[data-testid=publish-workbench-layout]` 三子节点分别为：
  1. `pl-review-sidebar` → 标题「待发布变更」
  2. `pl-review-main` → 标题直接是文件路径 `semantic-layer/demo-mysql/_schema/dataforai.yaml`（无「变更详情 / Diff」角色标题）
  3. `pl-review-sidebar` → 标题「变更影响范围」
- 中栏副文「状态：W」为内部 git/status 码，用户不可读。
- 右栏把 `_schema/dataforai.yaml` 解析成表名 `dataforai` 并标「未在 Catalog 中」，与真实 Schema Manifest 角色不符，加重三栏困惑。
- Spec 35 §6.3 ASCII 主布局是「文件列表 | Diff」两栏；影响范围是后续叠加，未与左/中形成统一任务叙事。

### Expected
三栏各自有稳定角色标题与一句职责：
| 栏 | 角色标题（示例） | 职责 |
|---|---|---|
| 左 | 待发布变更 | 选文件 |
| 中 | 变更详情 | 看 Diff / 补丁；路径作副标题，不作唯一标题 |
| 右 | 发布门禁 / 影响与校验 | 影响对象 + 校验结果 + 为何能/不能发布 |

额外：
- 「状态：W」改为业务可读（如「已修改」），或隐藏内部码。
- Schema Manifest（`_schema/*.yaml`）不得当成普通表名进「影响 N 张表」。

### Browser Check
1. Open `/publish/workbench` with a pending `_schema/*.yaml` and a table overlay.
2. Verify center panel has a role title（变更详情）且路径为副信息。
3. Verify left/center/right titles read as a coherent review → detail → gate story.
4. Verify Schema Manifest 不出现在「影响表」列表里，或单独标为 Schema 级变更。

### Notes
Spec 112 / `wo-202608-45` 已落地（本轮不做浏览器验证，待复核后升 Verified）。三栏标题改为待发布变更 / 变更详情 / 发布门禁；`fileChangeStatusLabel`；`classifyChangedSemanticFile` 分流 Manifest vs overlay。主题：`publish workbench three-panel ia`。

## UX-PUBLISH-WORKBENCH-003: 顶部动作条过密

Status: Fixed
Route: `/publish/workbench`
Area: PageHeader actions
Severity: P2
Reported: 2026-08-06

### Feedback
顶部一排按钮过于密集，难以分辨主路径与辅助动作。

### Evidence
- Screenshot: 同上
- CDP：Header 同排 6 个控件，y≈62 同行：
  1. `校验变更`（secondary）
  2. `强制重建索引`（secondary）
  3. `上传语义资产`（secondary）
  4. `发布并重建索引`（disabled secondary）
  5. `表目录`（ghost link → `/`）
  6. `导出当前快照 (.zip)`（ghost）
- Spec 35 §6.2 主动作序为「校验 / 强制重建 / 上传 / 发布」；§6.1 仅把导出列为 Header 辅助。**未**要求「表目录」进 Header（违反跨页主题 `header sibling nav redundancy`：语义资产/表目录已有侧栏入口）。
- 4 个 secondary 并列 + 2 ghost，视觉权重几乎平铺；主 CTA 在 gate 未过时也看不出「唯一主路径」。

### Expected
- Header 主组 ≤3～4 个：主路径相关（校验、发布）+ 必要兜底（强制重建或上传二选一常驻，另一个下沉）。
- 「表目录」移出 Header（侧栏「语义资产」已覆盖）。
- 「导出当前快照」保留为最右辅助，或并入 overflow / 更多菜单。
- 同组遵守 `button hierarchy consistency`：未就绪时发布按钮可 disabled，但须有单一推荐下一步（校验）在视觉上更醒目，避免六钮平权。

### Browser Check
1. Open `/publish/workbench` at ≥1280px width.
2. Count PageHeader action controls；期望明显少于 6，且无「表目录」。
3. Identify one recommended next action without reading every label.
4. Confirm export still reachable as auxiliary.

### Notes
Spec 112 / `wo-202608-45` 已落地（本轮不做浏览器验证，待复核后升 Verified）。有待发布：校验 + 发布 + 导出；空态：上传 + 强制重建 + 导出；删「表目录」；上传/强制重建在有变更时下沉「高级」。主题：`header action density`。

## UX-PUBLISH-WORKBENCH-004: 校验失败只显示 OK/FAIL，不展示 issues；junk 阻断门禁

Status: Fixed
Route: `/publish/workbench`
Severity: P1
Reported: 2026-08-06

### Feedback
发布门禁「校验摘要」仅显示表身份 + `OK`/`FAIL` + 退出码；Toast 只报「N 张表未通过」。与表编辑器 Spec 110 已解决的「原因不可见」同类。现场常见失败原因为 AppleDouble `semantic-layer/.../._*.yaml`，与待发布 overlay 内容无关，但用户无法从工作台得知。

### Expected
1. 失败行展示「校验问题」列表（过滤 `Project:` 噪声）；退出码入「技术详情」。
2. Toast 含首条实质问题。
3. 调用 `ktx sl validate` 前 scrub `._*` / `.DS_Store`；上传拒收 junk 文件名。

### Browser Check
1. Open `/publish/workbench` with pending table overlay；mock/实机校验失败含 issues。
2. Verify 校验摘要可见问题路径/文案；主状态为「未通过」而非裸 FAIL。
3. Expand 技术详情；verify 退出码可见。
4. （可选）PVC 存在 `._*.yaml` 时，scrub 后真实校验不再因 junk 失败。

### Notes
Spec 115 / `wo-202608-48` 已落地（本轮不做浏览器验证，结束后只做 code review，待复核后升 Verified）。延伸跨页面主题 `validation failure disclosure`；新增 `semantic-layer junk scrub`。

## UX-PUBLISH-WORKBENCH-005: 三栏顺序与工作台心智矛盾

Status: Fixed
Route: `/publish/workbench`
Area: Queue–gate dual-panel IA（修订 Spec 112 三栏）
Severity: P1
Reported: 2026-08-07

### Feedback
用户反馈「待发布变更、变更详情、发布门禁」顺序与常识矛盾：对「发布工作台」的第一视角是待办 → 选择 → 批准；当前把最大栏留给 Diff（代码审阅范式），批准面挤在最右。

### Evidence
- Playwright DOM（1440×900，`:55176`）：三子节点 LTR 为待发布变更 (~26%) | 变更详情 (~43%) | 发布门禁 (~31%)。
- 选中 Schema Manifest 时中栏空 Diff「该文件暂无可展示的补丁内容。」仍占主舞台。
- 门禁步骤「审阅 → 校验 → 发布」与栏叙事「列表 → Diff → 门禁」不一致。
- 过程截图：`inbox/publish-workbench-ia-check/workbench-viewport.png`（tmp；非台账资产强制路径）。

### Expected
首屏双栏：**待发布变更 | 发布门禁**（门禁为主工作面）；**变更详情**按需 Drawer；进页不自动打开 Diff；空 Diff 不得占默认主舞台。不做批量分文件发布。

### Browser Check
1. Open `/publish/workbench` with ≥1 pending file at ≥1280px。
2. Confirm layout children are pending panel + gate panel only；no resident center Diff column。
3. Confirm Diff /「变更详情」仅在点击文件后出现于 Drawer；进页默认无 Drawer。
4. Confirm gate steps + validate summary + Header CTA 仍可用。

### Notes
Spec 119 / `wo-202608-52` 已落地（本轮不做浏览器验证，结束后只做 code review，待复核后升 Verified）。主题：`publish workbench queue-gate ia`（取代 Spec 112 的 `publish workbench three-panel ia` 布局契约）。

## UX-PUBLISH-WORKBENCH-006: Header「发布并重建索引」误开上传侧栏

Status: Fixed
Route: `/publish/workbench`
Area: Header CTA vs upload Drawer path separation
Severity: P1
Reported: 2026-08-07

### Feedback
门禁 ready 时点击「发布并重建索引」，出现「发布语义资产」上传侧栏（选文件 / 拖入 YAML），与用户预期「确认发布当前待发布变更并重建索引」不一致。

### Evidence
- Playwright：`workbench-publish-and-reindex` gate=ready → `semantic-asset-publish-drawer`，标题含「发布语义资产」，文案含「选择文件 / 拖入」。
- 代码：`PublishWorkbench` 中上传与发布 CTA 均 `setPublishOpen(true)`。

### Expected
- 「发布并重建索引」→ 确认侧栏（待发布摘要）→ reindex；不得打开上传 Drawer。
- 「上传语义资产」→ 仍打开「发布语义资产」上传侧栏。

### Browser Check
1. Open `/publish/workbench` with pending files；wait gate ready.
2. Click Header「发布并重建索引」→ confirm drawer titled「确认发布并重建索引」；no file picker；no `semantic-asset-publish-drawer`.
3. Confirm → reindex Toast；drawer closes.
4. Click「上传语义资产」→ upload drawer「发布语义资产」仍可用。

### Notes
Spec 121 / `wo-202608-54` 已落地（本轮不做浏览器验证，结束后只做 code review，待复核后升 Verified）。主题：`publish cta vs upload path separation`。

## UX-PUBLISH-WORKBENCH-007: 工作台定位为语义生效台（去上传/导出）

Status: Fixed
Route: `/publish/workbench`
Area: Activation IA — sync index, not upload/export
Severity: P1
Reported: 2026-08-07

### Feedback
页面混入「上传语义资产」「导出当前快照」与「发布门禁 / 发布并重建索引」叙事，掩盖真实主路径：磁盘语义已更新后校验并同步 KTX 索引使 Agent 检索生效。用户否定 Spec 35 本页一站式上传。

### Expected
- 左栏「本次将同步的变更」+ 整批同步说明；右栏「生效准备」。
- Header：「校验变更」+「同步索引并生效」（空态「同步索引」）；「更多」仅「全量重建索引」且 `force:true`。
- 本页无上传、无导出 UI；确认侧栏「确认同步索引并生效」。

### Browser Check
（本轮按用户约束不做浏览器验证；升 Verified 时再跑。）

### Notes
Spec 123 / `wo-202608-57` 已落地（本轮不做浏览器验证，结束后只做 code review，待复核后升 Verified）。主题：`publish workbench activation ia`。

## UX-PUBLISH-WORKBENCH-008: 无变更文案与路径列表互相否定

Status: Open
Route: /publish/workbench
Feedback: 2026-10-30 走查。页面同时出现原始 yaml 路径和「当前无变更」。说明里还有 CLI / Git 用语。
Expected: 没有变更时不列出待发布路径。有路径时不写「当前无变更」。主文案使用产品术语。
Browser Check: 发版走查打开 `/publish/workbench`，不发布。对照 UX-R08、UX-R09。

## UX-PUBLISH-WORKBENCH-009: 三栏工作台与完整确认范围

Status: Fixed
Route: `/publish/workbench`
Area: 发布工作台三栏（待发布变更 / 生效准备 / 最近发布）+ 宽确认侧栏
Severity: P1
Reported: 2026-10-30

### Feedback
2026-10-30 走查与设计评审：工作台缺「最近发布」摘要；左栏标题与术语标准冲突；确认侧栏只给计数与裸表名、超过 8 项被静默截断，看不出某张表为什么在本批。

### Expected
- 首屏三栏固定为「待发布变更 / 生效准备 / 最近发布」；只有中栏有发布主动作，页头不重复放校验与发布按钮。
- 左栏按语义资产 / Schema Manifest / 业务 Wiki 分组，标题旁显示待同步文件数。
- 右栏展示最近 5 个业务批次，含进行中与失败；「已生效」不得混入未确认的记录。
- 确认侧栏按连接 / Schema 分组，逐表给出完整标识与纳入原因；**不得静默截断前 8 项**；搜索与折叠只影响展示，仍同步全批。
- 逐表影响解析不完整时禁用提交并显示「影响范围待核对」。

### Browser Check
1. Open `/publish/workbench` with ≥1 pending file at ≥1280px。
2. Confirm the three columns read 待发布变更 → 生效准备 → 最近发布；the only publish action is in 生效准备。
3. Open 确认同步索引并生效；confirm the panel lists every affected table with its reason, and that >8 tables are all present。
4. Type in the search box；confirm the visible count changes while 「仍会同步全部范围」 stays visible。
5. Confirm 最近发布 shows the newest 5 business batches, and that a failed or unconfirmed attempt is not labelled 已生效。

### Notes
Spec [`lucy-20261030-publish-workbench-three-column-spec.md`](../../specs/lucy-20261030-publish-workbench-three-column-spec.md) v0.2 与其 Plan 已落地（本轮不做浏览器验证；结束后只做 code review，待复核后升 Verified）。主题：`publish workbench three-column ia`。三栏与宽确认侧栏的页面级模式登记在 `webui/docs/design-system/99-governance.md` 的 TD-20261030-01。

## UX-PUBLISH-WORKBENCH-010: 期望分文件勾选发布（本版不做）

Status: Deferred
Route: `/publish/workbench`
Area: Pending Changes selection / selective publish
Severity: P2
Reported: 2026-11-02
Target pool: `0.30.0`（[`docs/plans/lucy-20261102-lucy-0-30-0-requirement-pool-plan.md`](../../plans/lucy-20261102-lucy-0-30-0-requirement-pool-plan.md) REQ-030-001）

### Feedback
UAT：左栏「待发布变更」无勾选，不知道如何发布；希望先勾选再发布。同页条目卡片阴影深浅不一致（视觉 polish，本版一并不做）。

### Expected（已开 Spec，待评审、未授权实现）
真·分文件勾选发布：仅勾选文件生效，未勾选仍留待发布；确认面与索引实际影响一致。详见需求池 REQ-030-001，以及 Spec [`lucy-20261107-publish-workbench-per-file-selection-spec.md`](../../specs/lucy-20261107-publish-workbench-per-file-selection-spec.md)／[Plan](../../plans/lucy-20261107-publish-workbench-per-file-selection-plan.md)（v0.1-draft，待评审；未授权实现）。

### Browser Check
（Deferred；`0.30.0` 已开 Spec，待评审、未授权实现。）当前本版验收仍按整批同步：中栏「校验变更」→「同步索引并生效」。

### Notes
2026-11-02 产品决定：不进 `0.25.0`；纳入 `0.30.0` 需求池。2026-11-07：**已开独立 Spec 与 Plan**（v0.1-draft，待评审；**未授权实现**，本版不改代码）。现行仍整批同步（Spec 123 / 20261030）。

## UX-PUBLISH-WORKBENCH-011 · 读取失败时仍提示无待同步文件并建议直接同步

Status: Verified
Route: `/publish/workbench`
Reported: 2026-12-27 · REQ-0322 阶段 0 · `282c0aefb`

### Feedback

浏览器端让 GET /api/diff 返回合成 500。左栏同时显示“无待同步文件”和“变更加载失败”，中栏提示可直接同步。这里没有可信的空清单，与 UX-PUBLISH-WORKBENCH-008 中已返回文件路径的场景不同。未点击同步，不能据此断言后端放行。

### Expected

读取中、读取失败、已确认无变更和有变更分别表述。未知时给出重新核对的路径，不根据空数组引导直接同步。

### Browser Check

对照首次读取失败、重试成功且零变更、存在文件及基线不完整。核对三栏一致、错误出口、动作依据和可恢复性。只读复核不提交发布。

### Evidence

[失败与空结论同屏](../assets/publish-workbench/UX-PUBLISH-WORKBENCH-011.png) · [复现范围及计时](../../reviews/evidence/2026-12-27-v045-ui-interaction-audit/phase0-readouts.json)

**2026-12-27 定点复核**　[四次读取失败后](../assets/publish-workbench/UX-PUBLISH-WORKBENCH-011-cta.png)仍有可用的「同步索引」按钮。未点击，未验证服务端执行结果。复测须覆盖同步入口、详情及无变更时的合法操作。仍为 Open，详见[排查记录](../../reviews/2026-12-27-v045-ui-interaction-audit.md)。

**2026-12-27 复测**　已修复并通过[前台浏览器复核](../../qa/uat/suites/req0214-ui-interactions/runs/2026-12-27-nine-pages/report.md)。
