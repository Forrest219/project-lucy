# Lucy WebUI 按钮规范（Components）

| 元数据 | 内容 |
|---|---|
| 文档名称 | Lucy WebUI 按钮规范（Components） |
| 文档类型 | Spec |
| 版本 | v1.5 |
| 撰写日期 | 2026-08-05（v1.5：2026-12-25） |
| 撰写人 | Composer |
| 委托人 | zhangxingchen |
| 基于材料 | v1.0（Codex，2026-08-04）；Attu vs Lucy 按钮对比；`webui/docs/101-button-hierarchy-selection-and-icon-affordance-spec.md`；`UX-CONNECTIONS-023`、`UX-OVERVIEW-008`、`UX-WIKI-037`、`UX-CATALOG-021`；`REQ-0214`（OQ-01/OQ-03 已闭合：WCAG 2.2 AA 与 24×24 点击区） |
| 适用范围 | Lucy WebUI 所有按钮、图标按钮、按钮组、选中控件与按钮状态设计与实现 |
| 输出位置 | `webui/docs/design-system/10-components-button.md` |

### Changelog

| 版本 | 变更 |
|---|---|
| v1.0 | 初稿：primary/secondary/ghost/danger 与同组层级 |
| v1.1 | Spec 101：选中态分离、Header 动作预算、`pl-icon-btn`、loading/disabled 可解释性 |
| v1.2 | 登记 `pl-segmented-control--auto`（动态选项数量）；明确并列导出/维护操作统一 secondary |
| v1.3 | 时间窗仍用 segmented。换整页内容的视图用已有 `pl-admin-tabbar`（Spec 169） |
| v1.4 | 补 `aria-disabled="true"`：因前置条件不可执行、又必须能悬浮和聚焦的按钮，用它代替原生 `disabled`，外观与 `:disabled` 相同 |
| v1.5 | 2026-12-25（`REQ-0214`）：落地 24×24 最小点击区（`.pl-icon-btn`、行内链接/文本动作/复选框包装/伪元素扩区）；明确 `:focus-visible` 2px primary 焦点环；定义浮层焦点进入 / `Esc` 关闭（提交中除外）/ 关闭后焦点归还；状态文字要求 strong token（WCAG 2.2 AA） |

## 1. 设计目标

- 保证按钮语义与视觉层级一一对应。
- 避免同组操作出现误导性显著性。
- 区分「主路径动作」与「当前选中状态」。
- 工具型动作优先图标化，控制 PageHeader 密度。
- 提升跨页面一致性和可预测性。

## 2. 按钮语义与类型

| Variant | Class | 用途 |
|---|---|---|
| `primary` | `pl-btn pl-btn--primary` | 唯一主路径动作（提交确认、发布、完成关键步骤、页面声明的下一步） |
| `secondary` | `pl-btn pl-btn--secondary` | 并列维护动作（查看、复制、新增、打开详情、导出等） |
| `ghost` / link | `pl-btn pl-btn--ghost` / `pl-row-action-link` | 低干扰辅助动作、行内动作 |
| `danger` | `pl-btn pl-btn--danger` | 删除、禁用、清空、不可逆风险动作 |
| `icon` | `pl-icon-btn`（可叠加 `pl-btn pl-btn--ghost`） | 工具型无可见文案动作（刷新、复制、更多、关闭）；必须 `aria-label` + tooltip；最小点击区 24×24px |

尺寸修饰：`pl-btn--sm`、`pl-btn--xs`（既有约定保留）。

## 3. 层级规则（强约束）

1. 同一 `action group` 内最多一个 `primary`。
2. 并列维护动作默认全部 `secondary`，不得混入 `primary`。
3. 只有存在「唯一推荐下一步」时才允许 `primary`。
4. `danger` 不与普通主操作并排混淆；必要时二次确认。
5. 同组按钮尺寸（高度、圆角、内边距）必须一致；**文案 secondary 与 icon-btn 并存时**，高度对齐到 32px 节奏即可，不要求同宽。
6. 文案使用动词开头，避免模糊词（例如「刷新」应明确对象范围；icon-btn 的范围写在 `aria-label` / tooltip）。
7. **选中态分离**：禁止用 `primary` / `danger` 表达筛选、Tab、域名、时间窗、视图的「当前选中」。必须使用 `pl-segmented-control`（或已登记等价 recessed pill）。
8. **PageHeader 动作预算**：可见动作控件 ≤ 3（不含状态徽标）；至多 1 primary + ≤ 2 secondary/ghost/icon；超出进「更多」（溢出菜单实现见 Spec 101 Wave C）。
9. 工具刷新 / 复制 / 更多优先 `pl-icon-btn`，避免挤占 Header 文案宽度。

## 4. 交互状态

每个按钮类型都必须定义并验证：

- `default`
- `hover`
- `active`
- `focus-visible`
- `disabled`
- `loading`

实现要求：

- `loading` 时设置 `data-loading="true"` 与 `aria-busy="true"`；宽度应尽量稳定（锁 `min-width` 或固定预设），防止布局抖动。
- `disabled` 需视觉可识别，且屏蔽触发行为。
- 若存在可解释前置条件，disabled 必须提供 tooltip 或 `aria-describedby`（例如「请先选择至少一个对象」）。
- **因前置条件不可执行、又必须能悬浮和聚焦的按钮**，使用 `aria-disabled="true"`，不用原生 `disabled`：外观与 `.pl-btn:disabled` 相同（半透明、不可用光标），按钮仍可聚焦。原因用 `aria-describedby` 指向常驻在 DOM 里的说明节点（气泡关闭时也必须在），并在悬浮与聚焦时用 tooltip 显示同一句。点击、Enter、Space 不得触发动作。首个用例是登录账户页的四条保护（`docs/specs/lucy-20261030-login-accounts-spec.md`）。
- `focus-visible` 必须清晰可见，不得被容器裁切：统一 2px `primary` 焦点环（`ring-2 ring-primary` + `ring-offset-2` 或 `outline`），不得只保留 `outline: none` 而无替代环；焦点环对相邻背景需 ≥ 3:1。
- `pl-icon-btn` 无可见文案时，`aria-label` 为强制项；tooltip 在 hover/focus 可见。
- 文本对比度：所有按钮文字（含 hover / active）须满足 WCAG 2.2 AA ≥ 4.5:1；危险按钮 hover 填充用 `danger-strong` + 反色文字，不得用浅红底配白字。

### 4.1 最小点击区（OQ-03，强制）

- **独立操作点击区 ≥ 24×24px**：按钮（含 `pl-btn--sm`/ghost 紧凑按钮）、`.pl-icon-btn`、关闭按钮（`.pl-drawer-close` / `.pl-dialog-close`）、行内动作（`.pl-row-action-link` / `.pl-inline-link` / `.pl-text-action` / `.pl-card-cta`）、表格排序按钮、复选框与芯片移除按钮。
- **视觉尺寸不变时以 padding 或伪元素扩大**：例如芯片移除按钮保持 16×16 视觉 glyph，用 `::after { inset: -4px }` 扩到 24×24；原生 16px 复选框外包 `.pl-checkbox-hit`（`min-h-6 min-w-6`）承担点击区；标签本身可点击时（如角色选项）标签行高最小 24px。
- 禁止用“隐藏核心操作”或 `overflow: hidden` 裁掉点击区/焦点环来规避。
- 浏览器审计（`UAT-SUITE-UX-FOUNDATION`）按实际可点击盒或伪元素扩区后尺寸验证 ≥ 24×24px；`pl-btn` 类默认已加 `min-h-6 min-w-6`。

### 4.2 浮层操作与焦点合同（SC-05，强制）

适用于共享浮层原语 `ConfirmDialog`、`ModalDialog`、`SideDrawer`（统一 Radix Dialog 基座，见 `15-components-overlay.md`）：

1. **打开后焦点进入浮层**：由 Radix Dialog 将焦点移入首个可聚焦元素（或浮层内容），焦点不得停留在背景页面。
2. **`Esc` 可关闭，提交中除外**：`ConfirmDialog` 的 `pending`、`ModalDialog` / `SideDrawer` 的 `closeDisabled` 为真时，`Esc`、遮罩点击、关闭按钮与取消按钮都必须被拦截，防止重复提交或丢失进行中的结果。
3. **关闭后焦点归还**：浮层关闭/卸载后焦点回到触发入口（Radix FocusScope 负责；手动聚焦入口时不得覆盖为其他控件）。
4. **关闭入口**：浮层必须提供可键盘操作的关闭方式（标题关闭按钮、取消/返回按钮或 `Esc`），关闭按钮最小 24×24px。
5. **失败可恢复**：提交失败后浮层保持可操作，错误在浮层内可见，不只靠 Toast。

## 5. 按钮组与选中控件布局

- 按钮组默认横向排列，间距统一（建议固定 gap）。
- 主按钮位置在同一产品区域内保持一致（推荐右侧 / 组末，除非页面 Spec 另有声明）。
- 当断点导致换行时，保持视觉顺序和语义顺序一致。
- Segmented control：浅底轨道 + 选中项白底浮起；**不得**用主色实心填充冒充 primary。
- Segmented control 修饰：固定列数用 `pl-segmented-control--cols-2`；**动态选项数量**用 `pl-segmented-control--auto`（`flex` + 内容自适应宽度 + 空间不足时换行），典型场景为访问日志「时间范围」（`aria-label="时间范围"`）与评测用例「评测域」（`aria-label="评测域"`）。`--auto` 容器必须带 `role="group"` 与中文 `aria-label`；选项用 `pl-segmented-control-item`，选中项追加 `pl-segmented-control-item--active` 并设 `aria-pressed="true"`，其余选项 `aria-pressed="false"`。
- ToolBar 节奏（参考 Attu）：主创建类动作偏左或 Header 右区主位；搜索/筛选偏右；刷新为 icon。

## 6. 适配 Lucy 当前页面的落地约定

- `/connections`：`+ 添加 Schema` 为 `secondary` 文案按钮；`刷新本地目录` 为 `pl-icon-btn`（Spec 101）。
- `/overview`：`复制 MCP 配置` 与 `查看配置` 为并列 `secondary`；`刷新首页数据` 为 `pl-icon-btn`，与「上次更新」徽标同组邻接。
- `/wiki` 阅读态：唯一 `primary` = `编辑`（Spec 81）。
- `/eval/cases`：评测域切换用 `pl-segmented-control pl-segmented-control--auto`（`role="group"`、`aria-label="评测域"`），禁止 primary 表示选中（Spec 101）。
- `/admin/audit`：Header 三个导出入口（当前视图 CSV、关联视图 CSV、审计证据包 Manifest）为同组平行维护操作，统一 `secondary`，不得出现 `primary`；时间范围用 `pl-segmented-control--auto` 表达选中状态，Header 可见动作保持 ≤ 3。
- 后续新增「复制/刷新/查看/新增」类组合：并列维护用 `secondary`；纯工具刷新/复制优先 icon-btn。
- `/admin/usage`：时间窗仍用 `pl-segmented-control--cols-2`。数据访问 / 界面使用用已有 `pl-admin-tabbar`（与 Agent、Role 的内容页签相同）。选中态是下划线 `border-accent`，不得用 `primary` 或 `danger`。不要套 `pl-admin-tab-panel`。

## 7. Do / Don’t

- Do：同组并列维护动作统一 `secondary`。
- Do：把真正关键、唯一的下一步放为 `primary`。
- Do：筛选和时间窗用 segmented。换整页内容的视图用 `pl-admin-tabbar`。选中态与主按钮分离。
- Do：Header 工具动作用 `pl-icon-btn` + 中文 `aria-label`。
- Don’t：仅因「看起来更显眼」就把并列动作升成 `primary`。
- Don’t：在同组放两个及以上 `primary`。
- Don’t：用 `primary` 表示「当前选中」。
- Don’t：用颜色替代语义（例如普通操作误用 `danger` 色）。
- Don’t：无障碍名称缺失的纯图标按钮。

## 8. 验收清单（PR 必填）

- 是否存在同组多个 `primary`？
- 是否把并列维护动作错误地设置为主按钮？
- 是否用 `primary` 表达了选中态？
- PageHeader 可见动作是否 ≤ 3？工具动作是否优先 icon-btn？
- disabled 是否解释原因（若有前置条件）？
- 是否覆盖了 hover/focus/disabled/loading 状态？
- 独立操作点击区是否 ≥ 24×24px（视觉尺寸不变时用 padding / 伪元素扩区）？
- `:focus-visible` 是否使用清晰可见的焦点环且未被裁切？
- 浮层是否验证了焦点进入、`Esc` 关闭（提交中除外）与关闭后焦点归还？
- 状态文字是否使用 `*-strong` token 并达到 4.5:1？
- 是否保证断点下按钮组顺序和可达性？
- 是否新增或变更了用户可见文案，并通过术语 lint？

## 9. 回归与治理

- 本规范为按钮组件事实源；若实现与规范冲突，先修实现。
- 功能 Spec（如 Spec 101）可约束首批落地页；长期规则以本章为准。
- 若出现新交互模式未覆盖，先在 `99-governance.md` 记录临时决策，再升级本规范。
- 相关跨页面主题：`button hierarchy consistency`、`button semantic consistency`、`selection-control not primary`、`header action budget`、`icon-button affordance`、`disabled action explainability`。

## 状态与动作反馈（v2.0 评审稿）

仅用于 REQ-0214 设计评审，实施前沿用现行规则。

| 状态 | 视觉与行为 | 验收动作 |
|---|---|---|
| 默认、悬停、按下 | 主按钮深色底，次按钮描边，行操作用文字。悬停增强底色，按下进一步加深且尺寸不跳 | 指针离开恢复，按下取消无提交 |
| 键盘焦点 | 2px 高对比外环与 2px 间隔，裁切容器内完整可见 | Tab 顺序随阅读方向，Enter 或空格按原生语义触发，Esc 返回 |
| 选中 | 分段控件、Tab 和选中行各有持久标记。与瞬时按下、悬停、焦点分开 | 当前状态可由辅助技术读取，焦点移走仍能辨认 |
| 禁用 | 前提缺失时就近显示可执行原因，需解释时可聚焦但阻断触发 | 鼠标和键盘均不可误提交，满足条件后可用 |
| 处理中 | 文案变为动作进行时，保留宽度和反馈，阻止重复提交 | 慢响应不清除已有内容。刷新旧值注明时间与状态 |
| 成功、失败、未知 | 成功就近反馈或轻提示。失败保留输入并提供恢复。结果未知沿用现有核查流程 | 错误不只依赖 Toast。危险写入未确认前不诱导重试，失败不伪装成空表单 |


图标建议 16px，常用图标按钮建议 32×32，点击区下限仍为 24×24。主操作、危险操作与选中态分别表达。
