# REQ-0188 Help Center AI-Native 文档端点 — 功能合同收口记录

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0188 Help Center 三栏按页阅读与 AI-Native 文档端点 — 功能合同收口记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-05 |
| 撰写人 | Cursor Auto |
| 委托人 | xingchen |
| 基于材料 | Spec／Plan；[UAT HN](../qa/uat/suites/help-center-ai-native-docs/runs/2026-12-05-cursor-hn.md)；[并行 S5 收口 Plan](../plans/lucy-20261205-req0188-0189-0170-parallel-s5-closure-plan.md) §1；委托人 2026-12-05 批准推进该 Plan（F1 默认接受） |
| 适用范围 | 功能合同收口（S5）取证；不表示可上线 |
| 输出位置 | docs/reviews/2026-12-05-req0188-s5-closure-record.md |
| 稳定 ID | REQ-0188 |

## 收口判定

独立 Docker lean（`lucy-help-req0188`；WebUI `55180`；镜像 `project-lucy:req0188-help`＝`f307caf9…`；真实前台 Chrome 1440×900）跑次 `2026-12-05-cursor-hn`：

| SC | 用例／证据 | 判定 | 证据摘要 |
|---|---|---|---|
| SC-01 | HN-01／02＋API | **PASS** | `/api/help/nav` 分组树＋默认页；`If-None-Match` → 304 |
| SC-02 | HN-05＋API | **PASS**（F1 已知差异见遗留） | JSON 未知页 404＋`ERR_HELP_PAGE_NOT_FOUND`；`.md` 已知页 `text/markdown`；合法页／ETag 正常 |
| SC-03 | HN-03／05 | **PASS** | `llms.txt`／`llms-full.txt`；搜索多词＋`groupTitle`；无命中空态 |
| SC-04 | HN-01／04 | **PASS** | 三栏布局；Copy as Markdown／代码块复制；`ApiDownloadLink` 可见 |
| SC-05 | HN-04 | **PASS** | `?section=mcp-technical-faq` 深链可用 |
| SC-06 | 实现门禁（开发台） | **PASS** | 端点已登记；copy／download manifest 已同步（本收口不重跑 lint，以 S4 落地证据为准） |
| SC-07 | 实现门禁（开发台） | **PASS** | 术语／IA／设计系统／单测／构建在落地窗已过；无新增主导航项（HN-05 复核） |
| SC-08 | HN-01–05 浏览器＋分列计时 | **PASS WITH FINDINGS** | 见跑次计时表；整套 INDEX＝PASS WITH FINDINGS |

→ **功能合同收口（S5）**。收口 ≠ 可上线；发布取证另走 X_REL。

## 遗留（外挂，不阻塞本条）

- **F1**：`GET /api/help/pages/nonexistent-page.md` 返回 **404 text/plain**，未返回 JSON `ERR_HELP_PAGE_NOT_FOUND`。JSON 未知页路径已满足 SC-02 错误码合同；`.md` 未知页形态为已知差异。若要求字面同构，另开修复／REQ。
- `copy-surfaces.manifest.json`／`download-surfaces.manifest.json` 中 `helper-only`／`not-run` 项**不**在本轮强制升实测点击；保持 helper 覆盖，不阻塞本条。

## 浏览器交互证据记号

- 路由：`/help`、`/help/:pageId`
- 视口：1440×900
- 依据：UAT `2026-12-05-cursor-hn` 真实前台 Chrome；本收口记录引用该跑次。
