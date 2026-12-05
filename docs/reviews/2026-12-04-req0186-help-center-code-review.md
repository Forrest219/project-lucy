# REQ-0186 Help Center 三栏按页阅读与 AI-Native 文档端点 — 评审报告

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0186 Help Center 三栏按页阅读与 AI-Native 文档端点评审 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-04 |
| 撰写人 | KSXC Reviewer (KSXC CLI) |
| 委托人 | zhangxingchen |
| 基于材料 | 提交 `059bee54`（26 文件，+2,903/−334）；REQ-0186 需求正文、Spec、Plan、UAT 套件与验证记录；评审者独立复跑的门禁与测试输出 |
| 适用范围 | REQ-0186 功能合同 S4→S5 推进决策（浏览器验收前置评审） |
| 输出位置 | project-lucy/docs/reviews/2026-12-04-req0186-help-center-code-review.md |

## 评审结论

**通过（Approved with Comments）**——实现、Spec 套件与台账登记质量良好，状态登记诚实（S4 / NOT RUN），可按计划推进独立 Docker 前台浏览器验收（S5 前置）。共 5 项观察项，均不阻塞推进；其中 1 项建议在后续小改动中修正台账基线哈希。

## 评审范围与方式

- 评审对象：`lucy-v0.40` 本地提交 `059bee54`（未推送），含服务端 `help-pages.ts`、路由挂载、前端 `HelpCenter.tsx` / `MarkdownPreview.tsx` / `App.tsx` / types / queryKeys / base.css、复制与下载 manifest、全套 Spec 文档与 7 处共享台账登记。
- 方式：全量阅读服务端与前端核心改动 diff，审阅全部 Spec 套件文档，并独立复跑关键验证门禁（见下表），不依赖交付方自述。

## 验证复核（评审者独立复跑）

| 检查 | 命令 | 结果 |
|---|---|---|
| Spec/Plan 文档门禁 | `npm run lint:spec-docs` | REQ-0186 相关**零告警**；失败项全部为既有无关文档（customer-authoring-skills 索引缺失、s2-s3-s4-dependency-progress/taskboard 命名与小节缺失），与提交说明 `--no-verify` 留痕完全一致，放行正当 |
| API 契约对齐 | `npm run lint:spec` | PASS（221 条路由全对齐；仅既有非阻塞 WARN `access-role-policy demo_readonly`） |
| WebUI 静态门禁 | `npm --prefix webui run pretest` | PASS（6 项全绿：copy-surfaces 15 文件 17 调用点、button-feedback、design-system DS-R1–R5=0 等） |
| /help 测试 | `npx vitest run`（help-pages + help-center-v2 + help-center） | **41/41 PASS**，独立复现 |
| TypeScript | `npx tsc --noEmit` | /help 相关文件 0 报错；仅剩既有无关报错 `control-tool-channel.test.ts(88)` |
| 前端构建 | `npx vite build` | PASS（✓ built in 494ms） |
| 端到端台账 | `npm run lint:e2e-ledger` | REQ-0186 零违规；5 条违规全部为 REQ-0175–0179 既有缺失（基线 `379be24d` 时即不存在对应勾连行，非本提交引入） |

## Code Review 发现

### 服务端（help-pages.ts + index.ts 路由）

- 架构合规：`help-pages.ts` 为纯数据整形模块（handbook → 分节 → 分组页面 → nav / llms.txt / llms-full.txt / 搜索切片），无 HTTP 框架依赖入核心；缓存以 `(mtimeMs, size)` 失效，键为解析后的绝对路径。
- ETag/304 实现正确：`applyHelpEtag` 同时兼容带引号、`W/` 前缀与裸值三种 `If-None-Match` 形态；`Cache-Control: public, max-age=0, must-revalidate` 与客户端协商缓存策略匹配；`.md` 直出与 JSON 分支均走同一 ETag 逻辑。
- 安全面干净：`pageId` 仅用于内存 `Map` 查找，不存在路径遍历面；搜索 `limit` 截断 1–50、query 上限 80 字符；未知页返回语义明确的 404 `ERR_HELP_PAGE_NOT_FOUND`；`lint:server-sync-io` 确认无新增同步 I/O；`GET /api/help/*` 免登录为 `auth/guard.ts:53` 既有公开豁免，非本提交新增放宽。
- 测试工程：`help-pages.test.ts` 采用 `app.inject` 规避沙箱端口绑定 EPERM，Plan 风险节已如实留痕。

### 前端（HelpCenter.tsx + MarkdownPreview.tsx + App.tsx）

- 交付声明中的全部修复项确认落地：`AsyncRegion` 状态改用 `"pending"`；页面复制与代码块复制统一走 `copyTextWithToast` 且仅在返回 `ok === true` 后切换「已复制」；`llms.txt` 改用 `ApiDownloadLink`（含 `fallbackFilename` 与失败前缀）；`.md` 链接与标签补齐 `translate="no"` / `notranslate`。
- 三栏体验实现完整：分组折叠目录、`/` 快捷键聚焦、IME 组合输入保护、180ms 防抖搜索、hover/focus 预取、右栏 IntersectionObserver ScrollSpy、上下篇 pager；`rAF` / observer / timer 均正确清理，无泄漏。
- 主路径可用性（第一性原理）达标：`/api/help/nav` 失败时自动回退整本手册渲染，旧后端兼容路径保留逃生出口；路由 `/help/:pageId` 新增不影响既有 `/help` 主路径。
- 细节质量良好：正文首节 id 与页标题 h2 去重（避免重复 DOM id）；搜索结果链接按 `sectionId` 与目标页关系正确构造 `?section=` 深链。

### Spec 套件与台账

- 状态登记诚实且口径一致：Spec / Plan / 验证记录 / backlog / INDEX / suite-faces.json / e2e-ledger 七处均登记 S4 与 NOT RUN，并逐处标注「≠ 功能合同收口；≠ 可上线」。
- UAT 套件（HN-01–HN-05）可执行性强：含浏览器／API 分列计时、手册 SHA-256 与候选 `gitSha` 记录、免登录前置说明。
- 元素清单 E1–E14 与验证记录逐项标注「未执行（待浏览器实测）+ 已覆盖的自动化证据」，符合「登记≠执行」规范。

## 观察项与建议（均不阻塞）

1. **台账基线哈希不一致（建议修正）**：Spec「事实基线」、Plan 与验证记录写基线 `379be24d`，而提交实际父提交为 `12afa6a8`（WAL cutover 提交）。Spec 已声明「不纳入工作区其他在途 cutover 改动」，功能 diff 不受影响，但台账可追溯性应以实际父提交为准；建议后续小改动将三处基线更新为 `12afa6a8`，或注明「基线指功能评估起点、不含同窗 WAL 提交」。
2. **Copy as Markdown 与 `.md` 直出的头部结构略有差异（一致性提示）**：UI 复制 payload 为 `# 标题 + > 描述 + Source: markdownUrl + 正文`；服务端 `formatHelpPageMarkdown` 额外含 `Canonical URL / Markdown URL / Group / Updated At` 行。两者均为干净 Markdown，不构成缺陷；建议在 UAT HN-04 实测时顺带确认两种入口在工具侧均可读，如需「复制=下载逐字节一致」再统一。
3. **help-pages.ts 894 行（信息）**：职责为单一 docs 模型整形，函数短小、以纯函数为主，认知复杂度可控；仓库行数软门禁针对 `.py`，本文件不强制拆分。若后续分节/分组规则进入高频变更期，可再评估按「模型构建 / 搜索 / llms 生成」拆分。
4. **分节按标题文本定位（信息）**：重复标题仅取首个出现位置、TOC 标题在正文缺失时该节被静默跳过；当前内容为随包静态手册且受 `lint:handbook-anchors`（160 anchor / 168 TOC）门禁保护，风险受控，无需行动。
5. **前端降级路径复制了服务端 preface/分节逻辑（信息）**：为兼容旧后端刻意独立实现，本次可接受；未来若基线统一，可考虑抽共享模块，不在本条范围。

## 遗留与后续（S5 前置条件）

- 在独立 Docker lean 环境执行 `UAT-SUITE-HELP-AI-NATIVE-DOCS`（HN-01–HN-05）：真实前台 Chrome 1440×900，浏览器与 API 分列计时，记录手册 SHA-256 与候选 `gitSha`。
- 全部通过后：将 `copy-surfaces.manifest.json` / `download-surfaces.manifest.json` 中 `helper-only` / `not-run` 项升级为实测点击覆盖，INDEX 判定转 PASS，再评估 S5 与功能合同收口。

## 评审者独立执行命令清单

```bash
npm run lint:spec-docs
npm run lint:spec
npm run lint:e2e-ledger
npm --prefix webui run pretest
cd webui && npx vitest run server/__tests__/help-pages.test.ts src/__tests__/help-center-v2.test.tsx src/__tests__/help-center.test.tsx
cd webui && npx tsc --noEmit
cd webui && npx vite build
```
