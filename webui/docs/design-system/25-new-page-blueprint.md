# 新建／改版页面蓝图（New Page Blueprint）

| 元数据 | 内容 |
|---|---|
| 文档名称 | 新建／改版页面蓝图 |
| 文档类型 | Spec（脚手架约束） |
| 版本 | v1.3 |
| 撰写日期 | 2026-11-28（v1.3：2026-12-28） |
| 适用范围 | 管理台新建或大幅改版页面 |
| 关联 | `REQ-0123`／[设计系统强制落地 Spec](../../../docs/specs/lucy-20261128-design-system-enforcement-and-primitives-spec.md) |
| 输出位置 | `webui/docs/design-system/25-new-page-blueprint.md` |

公开文档站 `/help` 使用[文档站模式](21-patterns-docs-site.md)，公开接入首页 `/start` 适用[落地页例外](99-governance.md)。两者均遵守全局术语和可访问性要求。

## 1. 强制组合

新页从 [UI 原语库](../../src/components/ui/index.ts) 选取组件。按任务裁剪，禁止手写等价替代、非 Token 调色板、裸业务表格或整区「加载中」占位。

### 1.1 页头先写标题

- `PageHeader` 默认只传 `title`，不传 `badges`。右上角不常驻时区（如 `Asia/Shanghai`）、纯计数或重复的筛选条件。仅在有实际时间且确需标明时区时，随时间就近标注。取舍和示例见[页面布局 §2.1](20-patterns-page-layout.md#page-header)。
- `description` 只在能补充用户下一步时填写。`actions` 只放页级动作，不重复侧栏入口。可见动作 ≤ 3，至多 1 个 `primary`，并列维护动作保持同级。工具按钮、溢出与焦点遵循[按钮规范 §3–4](10-components-button.md)。
- 有关键状态时，在调用处判断是否传入 `badges`。写法见 §2.3。勿传入可能渲染为空的组件让页头预留一行。

### 1.2 主任务区

- 按[页面布局 §8](20-patterns-page-layout.md) 在 Spec 登记独立数据区。用 `AsyncRegion` 承载加载、失败和成功，成功后用 `EmptyState` 区分没有记录与筛选无匹配。权限受限单独处理，见[状态规范](16-patterns-states.md)。
- 列表优先用 [`DataGrid`](11-components-data-grid.md)。有统计需求时才添加 [`MetricCard`](12-components-metric-card.md)。行内有两个及以上次动作时用 [`RowMoreMenu`](../../src/components/RowMoreMenu.tsx) 收纳。
- 操作用 `Button`。不可逆操作用 `ConfirmDialog`，说明目标和影响，提供取消并在提交中防重复操作。浮层选型见[浮层规范](15-components-overlay.md)。

## 2. 三类页面骨架

### 2.1 列表管理页

以下示例的导入路径以 `webui/src/pages/` 为起点。调用方已确认查看权限，提供当前筛选结果、可直接展示的错误原因和回调。这里没有独立的页级状态或主动作。

```tsx
import { AsyncRegion, Button, DataGrid, EmptyState, PageHeader } from "../components/ui";

type ListProps = {
  rows: readonly { id: string; name: string }[];
  filtered: boolean;
  clearFilters: () => void;
  reload: () => void;
} & ({ status: "pending" | "success" } | { status: "error"; error: Error });

export function ExampleListPage(props: ListProps) {
  return (
    <div className="pl-page-stack">
      <PageHeader title="对象列表" />
      <AsyncRegion status={props.status} label="对象列表" minHeight={240}
        error={props.status === "error" ? props.error : undefined} onRetry={props.reload}>
        <DataGrid aria-label="对象列表" rows={props.rows} getRowKey={row => row.id}
          columns={[{ id: "name", header: "对象名称", render: row => (
            <span translate="no" className="notranslate">{row.name}</span>
          ) }]}
          emptyState={props.filtered
            ? <EmptyState kind="no-match" title="没有符合当前筛选条件的对象"
                action={<Button onClick={props.clearFilters}>清除筛选</Button>} />
            : <EmptyState kind="no-data" title="尚未创建对象" />}
        />
      </AsyncRegion>
    </div>
  );
}
```

### 2.2 双栏浏览器／工作台

- 左栏用于选择或筛选当前任务的对象，右栏展示详情或编辑器。不得复制全局侧栏或已有目录树。
- 两侧独立加载和重试。仅当右侧内容仍有效且有权查看时保留它。
- 长表单和保存、发布预检用 `SideDrawer` 展示变更和影响，短确认用 `ConfirmDialog`，不用 `window.confirm`。

以下示例的两个区域各自提供内容、状态、重试回调和面向用户的错误信息。未选中对象时，右侧内容应提示先选择对象。

```tsx
import type { ComponentProps } from "react";
import { AsyncRegion, PageHeader } from "../components/ui";

type Region = Omit<ComponentProps<typeof AsyncRegion>, "label">;

export function ExampleWorkspace({ tree, editor }: { tree: Region; editor: Region }) {
  return (
    <div className="pl-page-stack">
      <PageHeader title="对象维护" />
      <div className="grid grid-cols-12 gap-4">
        <div className="col-span-4 min-w-0"><AsyncRegion {...tree} label="对象目录" /></div>
        <div className="col-span-8 min-w-0"><AsyncRegion {...editor} label="编辑区" /></div>
      </div>
    </div>
  );
}
```

### 2.3 对象详情页

- `PageHeader` + `backAction` 返回列表，保留可恢复的筛选与分页。标题标明对象身份，不再重复同名面包屑。
- 主表单与危险区分离。删除等破坏性确认使用 `tone="danger"` 和 `impactItems`，关闭后焦点归还触发控件。

示例由父级提供返回链接、已获授权的详情内容和必要的只读状态。若正文已经表达只读状态，省略该徽章。

```tsx
import type { ReactElement, ReactNode } from "react";
import { PageHeader } from "../components/ui";

type DetailProps = {
  name: string;
  back: ReactElement;
  readOnly: boolean;
  children: ReactNode;
};

export function ExampleDetail({ name, back, readOnly, children }: DetailProps) {
  return (
    <div className="pl-page-stack">
      <PageHeader
        title={<span translate="no" className="notranslate">{name}</span>}
        backAction={back}
        badges={readOnly ? <span>只读</span> : undefined}
      />
      {children}
    </div>
  );
}
```

## 3. 新页路由同步清单

一级分组、二级菜单项或页内分页 Tab 的增删改，须先按[导航 IA §0](../06-navigation-ia.md)取得当次清单的独立确认。按实际影响同步：

1. `webui/docs/06-navigation-ia.md` 事实表、Spec 中的批准范围与日期。
2. `webui/src/app/navigation.ts` 和 `webui/src/app/navIcons.ts`（若有图标）。
3. `webui/src/app/App.tsx`（路由与分组图标）。
4. `webui/server/admin/ui-usage.ts`（菜单和页面映射，动态详情路由核对路径匹配）。
5. `docs/SYSTEM_HANDBOOK.md` 对应章节（侧栏入口见 §1.5）。

隐藏路由若未改导航，可跳过 1–2，仍须核对路由和适用的访问统计映射。

## 4. 表单与搜索提示词规范

| 场景 | 统一写法 |
|---|---|
| 搜索框 | `搜索<字段1>、<字段2>…`（中文省略号），另提供可访问名称 |
| 格式示例 | `例如：<具体样本>` |
| 禁止 | 暴露 URL Query 语法（如 `写入 agent=`）；与 `<label>` 重复的裸名词占位；英文 `...` 省略号 |

受控筛选文本框遵循[输入框规范](14-components-filter-input.md)，用本地草稿驱动输入，清除时逐字段调用 `reset(nextValue)` 并同步 URL。列表历史页的时间筛选须有可见的「时间」标签。

专业术语、对象名和标识符保留原始大小写，按[术语标准 §2.6](../00-product-terminology-standard.md)同时加 `translate="no"` 与 `notranslate`。涉及保护词时先更新术语标准或在功能 Spec 的 Terminology Compliance 登记。

## 5. 提交前检查

在仓库根目录运行：

```bash
npm --prefix webui run lint:design-system
npm run lint:terminology
npm run lint:ia-boundary
npm run lint:url-driven-input
```

静态检查覆盖颜色、浮层层级、原生确认、业务表格和加载占位等规则，不能判断页头信息是否重复。按[评审模板](30-pr-compliance-template.md)核对以下场景：

- 首次加载、请求失败、无记录、筛选无匹配时，检查页头没有孤立时区、分隔符或空徽章行。错误与恢复操作留在对应区域。
- 成功后检查必要的业务状态、时间含义及约定时区仍可辨认。切换筛选、重试或后台刷新后，不得把旧时间当成本次成功时间。
- 实际改动可见面时，按[开发治理](../../../docs/governance/DEVELOPMENT.md)在前台浏览器验证，分列记录导航至关键内容可见耗时和对应 API 耗时。
