# Lucy WebUI Metric Card 组件规范

| 元数据 | 内容 |
|---|---|
| 文档名称 | Lucy WebUI Metric Card 组件规范 |
| 文档类型 | Spec |
| 版本 | v1.1 |
| 撰写日期 | 2026-08-05（v1.1：2026-12-28） |
| 撰写人 | Composer |
| 委托人 | zhangxingchen |
| 基于材料 | Spec 103；`/connections` MetricCard；`webui/src/styles/primitives.css` `.pl-metric-card*` |
| 适用范围 | 列表/概览页顶部 KPI 指标卡；不含 `/overview` Ops Metric Row |
| 输出位置 | `webui/docs/design-system/12-components-metric-card.md` |

## 1. 目的

统一 List Page 顶部 KPI 卡的结构、字号、help 与 tone，避免页面各自实现导致标题层级与高度漂移。

## 2. 基准

**`/connections` 连接概览 KPI** 为视觉与交互基准线（Spec 103）。列表页按需展示指标卡，默认只读。保留口径说明入口，不把主值做成筛选按钮。筛选放在筛选栏，钻取入口放在相关列表项。指标已说明的统计不再复制到[页头](20-patterns-page-layout.md#page-header)。

## 3. 结构

```text
.pl-metric-card.pl-metric-card--with-help
  .pl-metric-card-title
    span（标题）
    button.pl-icon-help（ⓘ）
  strong（主值）
  small?（副文）
```

实现组件：`webui/src/components/MetricCard.tsx`。

## 4. Token

| 角色 | 要求 |
|---|---|
| 壳 | `rounded-lg`、`border-border-default`、`bg-bg-subtle`、`p-3`、`shadow-card` |
| 卡内 gap | `--with-help` → 8px（与 Connections 一致） |
| 标题 | 12px / medium / `fg-muted`（经 `.pl-metric-card-title`） |
| 主值 | 20px / semibold / `fg-default`（tone 可覆盖） |
| 副文 | 12px / regular / `fg-muted` |
| Help | 24×24 `.pl-icon-help`；Radix tooltip |

## 5. Help 契约

- **每张 List KPI 卡必须有 ⓘ**，禁止无 help 的 KPI。
- Tooltip = 指标口径；副文 = 当前上下文。禁止空 tooltip、禁止与副文逐字重复。
- `aria-label`：`{标题} 说明`。

## 6. Tone

| Class | 壳 | 主值 |
|---|---|---|
| （无） | 中性 | default |
| `--warning` | 保持中性壳 | `text-warning-strong` |
| `--danger` | 危险色边框与浅底 | `text-danger-strong` |
| `--success` | 成功色边框与浅底，仅用于确需强调的成功结果，不作默认健康态 | `text-success-strong` |

禁止未定义修饰符（如 `--default`）。

## 7. 网格

容器：`.pl-metric-grid`（默认 4 列，`gap-3`）。

允许差异：

- `.pl-metric-grid--three`：恰好 3 卡
- 同一网格 8 卡 → 自动 2×4（Usage）

卡高由模板统一（约 110px）；同行 stretch；副文尽量单行。

## 8. 与 Ops Metric Row 的边界

| | List KPI（本章） | Ops Metric Row（Spec 102） |
|---|---|---|
| 页面 | connections / eval / admin 列表概览 | 历史 `/overview` 快照（Spec 102；Spec 142 已从首页删除） |
| Icon | 无（仅 ⓘ） | 左侧 outline icon |
| CTA | 无 | 右侧居中深链 |
| Help | 必有 ⓘ | 可选 |

不得把 overview 快照卡改成 List KPI，也不得把 List KPI 加上 CTA 冒充 overview。

## 9. 四状态规则（Spec 128 Gate A）

从 Spec 128 起，`MetricCard` 增加 `state?: MetricState` prop。

| state | 主值渲染 | subValue 渲染 |
|---|---|---|
| `ok`（默认） | `value` prop 原样渲染 | 正常口径说明 |
| `no_data` | `—` | "所选范围内无数据" |
| `unavailable` | `—` | `unavailableReason` 或 "数据源不可用" |
| `partial` | `—` | ⚠ + `unavailableReason`（D3：永远不渲染数值估算） |

**硬规则**：

- 动态审计 KPI（windowed=true）当 `state=unavailable` 时，`value` 必须为 `null`，UI 不得用 `?? 0` 强制归零（HR-1）。
- `state=partial` 时主值只能是 `—`，永远不展示数字作为主值（HR-2）。
- Config 类 KPI（windowed=false）不受上述约束，可保持默认 `state="ok"`。
- `help` 现在接受 `ReactNode`（保持 string 向后兼容）。

## 10. 验收

- [ ] 新 KPI 使用共享组件，不复制本地三层结构
- [ ] 每卡有 help 触发器与非空说明
- [ ] tone 符合 §6
- [ ] 网格数量符合 Spec 103 §5.3
- [ ] 动态审计 KPI 不使用 `?? 0` 掩盖 unavailable（Spec 128 HR-1）

## 11. 窗内折线（Spec 165 / Spec 166）

只允许两类卡片传入序列：调用监控的六张 KPI，以及使用概况界面使用里的「近 N 页面访问」。访问账户、活跃菜单、数据访问的三张资产卡和其他页面不传序列。

```text
.pl-metric-card
  .pl-metric-card-title
  .pl-metric-card-value-row
    strong（主值）
    svg.pl-metric-sparkline?（约 80×28）
  small?（副文）
```

- 折线在主值右侧，与主值同一行。没有标题、坐标轴、图例和自己的 ⓘ。
- 描边用当前文字色，线宽约 1.5。不填色，不因为卡片 warning 单独改色。
- 数值含 0 时连成一条线。`null` 断开，不把两侧连起来。只有一个点时画一个小点。全部为 `null` 时不画路径，位置仍留着。
- `state` 不是 `ok` 时不渲染 `svg`。
- `svg` 的 `role` 为 `img`。`aria-label` 由调用方传入，包含指标、窗口和刻度。可见文案不得叫「趋势图」。
- 纵轴按该卡非空点的最小到最大缩放，不与其他卡共用。全部相等时画一条水平线。
