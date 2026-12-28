# 新建／改版页面蓝图（New Page Blueprint）

| 元数据 | 内容 |
|---|---|
| 文档名称 | 新建／改版页面蓝图 |
| 文档类型 | Spec（脚手架约束） |
| 版本 | v1.1 |
| 撰写日期 | 2026-11-28（v1.1：2026-12-28） |
| 适用范围 | 所有新建或大幅改版的 WebUI 页面 |
| 关联 | `REQ-0123`／[设计系统强制落地 Spec](../../../docs/specs/lucy-20261128-design-system-enforcement-and-primitives-spec.md) |
| 输出位置 | `webui/docs/design-system/25-new-page-blueprint.md` |

`/help` 文档站不套用本蓝图的管理台三类骨架，按 `21-patterns-docs-site.md` 执行；本蓝图继续适用于管理台新建或大幅改版页面。

## 1. 强制组合

新页默认从 `webui/src/components/ui` 取原语，不得手写原生 `window.confirm`、非 Token 调色板、裸业务 `<table>` 或整区「加载中」占位。

固定组合（按需裁剪，不得用等价手写替换）：

- `PageHeader`（动作 ≤ 3，至多 1 个 primary）
- `AsyncRegion`（数据区加载／错误／成功）
- `Button`／`ConfirmDialog`（破坏性操作）
- 列表页：业务表用 `.pl-data-grid`（Batch C 起优先 `<DataGrid>`）
- 行内次要／危险动作：`RowMoreMenu`（≥ 2 个次动作时）

## 2. 三类页面骨架

### 2.1 列表管理页

```tsx
import { AsyncRegion, Button, ConfirmDialog, PageHeader } from "../components/ui";

export function ExampleListPage() {
  return (
    <section className="pl-page">
      <PageHeader
        title="对象列表"
        description="一句话说明本页职责。"
        actions={<Button variant="primary">新建</Button>}
      />
      <AsyncRegion status={status} label="对象列表" onRetry={reload} minHeight={240}>
        {/* .pl-data-grid-frame > .pl-data-grid-scroll > table.pl-data-grid */}
      </AsyncRegion>
      <ConfirmDialog
        open={confirmOpen}
        tone="danger"
        title="确认删除"
        description="删除后不可从此页恢复。"
        impactItems={["将删除 1 个对象"]}
        confirmLabel="确认删除"
        onConfirm={doDelete}
        onOpenChange={setConfirmOpen}
      />
    </section>
  );
}
```

### 2.2 双栏浏览器／工作台

- 左栏：可滚动对象树／筛选；右栏：详情或编辑。
- 两侧各自包 `AsyncRegion`，避免一侧失败拖垮整页。
- 保存／发布预检用 Drawer／`ConfirmDialog`，不用 `window.confirm`。

### 2.3 对象详情页

- `PageHeader` + `backAction` 返回列表。
- 主表单与危险区分离；删除／撤销走 `ConfirmDialog`（`tone="danger"`，带 `impactItems`）。

## 3. 新页路由同步清单

新增侧栏可见页时，**须先获 IA 独立确认**，再同步：

1. `webui/src/app/navigation.ts`
2. `webui/src/app/navIcons.ts`（若有图标）
3. `webui/src/app/App.tsx`（`Routes` + 分组图标）
4. `webui/server/admin/ui-usage.ts`（`UI_USAGE_MENUS` + `EXACT_PAGES`；由 `admin-ui-usage.test.ts` 兜底）
5. `docs/SYSTEM_HANDBOOK.md` §1.5（若用户可见）

未改导航的隐藏路由可跳过 1–2，但仍须挂 `App.tsx` 路由与（如适用）`ui-usage` 映射。

## 4. 表单与搜索提示词规范

| 场景 | 统一写法 |
|---|---|
| 搜索框 | `搜索<字段1>、<字段2>…`（中文省略号） |
| 格式示例 | `例如：<具体样本>` |
| 禁止 | 暴露 URL Query 语法（如 `写入 agent=`）；与 `<label>` 重复的裸名词占位；英文 `...` 省略号 |

涉及 Protected term（如 Skill 域 `domain`）的文案，先更新 `webui/docs/00-product-terminology-standard.md` 或在功能 Spec Terminology Compliance 登记。

## 5. 提交前检查

```bash
cd webui && npm run lint:design-system && npm run lint:terminology && npm run lint:ia-boundary
```

故意引入 `text-red-500`、`border-border`、`window.confirm`、业务裸 `<table>`、`z-[70]` 或页面裸 `加载中` 时，`lint:design-system` 必须失败。
