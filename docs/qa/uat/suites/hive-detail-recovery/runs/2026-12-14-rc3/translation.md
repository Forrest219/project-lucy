# RC3 · 发布抽屉翻译防御（Schema／连接选项）

| 元数据 | 内容 |
|---|---|
| 跑次 | `2026-12-14-rc3` · CR3 翻译防御臂 |
| 范围 | **仅** `SemanticAssetPublishDrawer` 目标连接／Schema 区域 |
| Git HEAD（开工） | `7a0a223f` |
| 产品改动文件 | `webui/src/components/semantic-assets/SemanticAssetPublishDrawer.tsx`（仅目标连接／Schema 标签与动态 `option`） |
| Docker／正式 UAT | **未使用／未跑** |
| 运行中 Lucy 栈 | **未访问**（临时页 mock `/api/connections`） |
| API | **模拟**（页面内 `fetch` stub；Vite 无 `/api` proxy） |
| 临时 harness | `inbox/mj270/translation-rc3/`（`node_modules` → `webui/node_modules`） |
| 视口 | 1920×1080 · headed Chromium · `visibilityState` 由真实窗口提供 |
| 临时服务 | `http://127.0.0.1:51973`（跑完已 SIGTERM；端口已释放） |

## 改动摘要

对目标连接／Schema 区域：

- 术语节点 `Schema`：`translate="no"` + `className="notranslate"`
- 动态连接 ID `option`、动态 schema 值 `option`：同上
- 中文「可选」「请选择连接」「未指定」：**不加**翻译禁令

行为、接口、其他产品文件未改。

## 机器门禁与单测

| 命令 | 退出码 |
|---|---:|
| 仓库根 `npm run lint:terminology` | **0**（1437 files scanned） |
| `cd webui && npx vitest run --maxWorkers=1 src/__tests__/semantic-asset-publish.test.tsx` | **0**（18 passed） |

## 真实前台 headed 校验

| 项 | 结果 |
|---|---|
| 入口 | `bash inbox/mj270/translation-rc3/scripts/run.sh` → `node scripts/playwright-check.mjs` |
| Playwright 退出码 | **0**（`pass: true`） |
| primaryReadyMs | **197**（导航→抽屉可见且连接 option `hive-jd` 已出现） |
| interactionMs | **41**（Schema 术语／option 属性断言＋选中 `hive-jd`／`app`） |
| API | mock only；摘要字段 `apiMode: "mock"` |

### DOM 判据（实测）

| id | 结果 | 实际 |
|---|---|---|
| schema-term | PASS | `translate=no`，`className=notranslate`，文本 `Schema` |
| optional-zh-not-blocked | PASS | 「可选」`translate=null`，无 `notranslate` |
| connection-option-hive-jd | PASS | option `translate=no` + `notranslate`，value=`hive-jd` |
| schema-option-app | PASS | option `translate=no` + `notranslate`，value=`app` |
| schema-selected-value | PASS | 选中后 `inputValue=app` |

### 证据落点

| 路径 | 说明 |
|---|---|
| `inbox/mj270/translation-rc3/` | 临时 Vite 页 + Playwright 脚本（真实 import 改后组件） |
| `inbox/mj270/translation-rc3/results/playwright-summary.json` | 本臂原始摘要 |
| `evidence/translation-playwright-summary.json` | 同上副本（本臂 51973） |
| `evidence/translation-screenshots/01-primaryReady.png` | 抽屉 primaryReady |
| `evidence/translation-screenshots/02-after-select.png` | 选中连接／Schema 后 |
| `evidence/translation-review.json` | 工作区已有并行 mock 摘要（51974）；**未覆盖** |

## 清理

- 自起 Chromium 已 `browser.close()`
- Vite `:51973` 已结束；复查 `lsof` 无监听
- **未**改 `webui/dist`、未 Docker、未碰运行栈／凭据／外发

## 独立判定（本臂）

**PASS（翻译防御臂）**。不等于整套 `hive-detail-recovery` PASS；不等于功能合同收口；不等于可上线。

## 失败／阻塞

无。首次尝试因 sandbox Playwright Chromium 缺失失败；已在本机 `npx playwright install chromium` 后重跑通过（安装属本机工具，非产品改动）。

## 风险

- headed 校验走临时 Vite＋mock 连接列表，**不能**代替 Docker lean／正式 UAT 前台合同。
- 工作区 `SemanticAssetPublishDrawer.tsx` 相对 HEAD 尚有其他未提交 WIP；本臂只主张目标连接／Schema 翻译防御节点。

## 建议提交边界

仅：

1. `webui/src/components/semantic-assets/SemanticAssetPublishDrawer.tsx` 中目标连接／Schema 的 `translate`／`notranslate` 补丁
2. 本文件 `translation.md` 与 `evidence/translation-playwright-summary.json`／`evidence/translation-screenshots/*`
3. 可选：`inbox/mj270/translation-rc3/**`（临时 harness，可随 inbox 清理）

**不要**据此改 INDEX／套件阶段、导航、KTX、全局配置，或宣称 RC3 全套／正式 UAT PASS。其他 WIP 未碰、未重置。
