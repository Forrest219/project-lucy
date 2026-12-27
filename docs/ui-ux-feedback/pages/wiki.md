# Business Wiki Feedback

本页记录 `/wiki` 业务 Wiki 页面级 UI/UX 反馈。状态按当前代码修复与复核情况更新。

## UX-WIKI-001: Wiki 页面打开后全局主菜单消失

Status: Verified
Route: /wiki
Area: App shell navigation
Severity: P0
Reported: 2026-08-02

### Feedback
打开 `/wiki` 后左侧主菜单消失，无法从业务 Wiki 回到系统概览、语义资产、访问治理等主模块。

### Evidence
- Screenshot: ../assets/wiki/UX-WIKI-001-003.png
- Browser check before fix confirmed `/wiki` lacked `.pl-sidebar`, while `/catalog` rendered the global sidebar.

### Expected
`/wiki` 使用与其它一级路由一致的全局 App shell；主导航可见，`业务 Wiki` 导航项高亮。

### Browser Check
1. Open `/wiki`.
2. Verify the global sidebar is visible.
3. Verify `语义建模 -> 业务 Wiki` has `aria-current="page"`.

### Notes
Fixed in `webui/src/app/App.tsx`, `webui/src/app/app.css`, and `webui/src/__tests__/app-shell.test.tsx`. Browser verification passed on 2026-08-02 at `http://127.0.0.1:55176/wiki`: `.pl-sidebar` visible and active nav is `业务 Wiki`.

## UX-WIKI-002: 多 folder 能力没有产品化入口

Status: Verified
Route: /wiki
Area: New document and upload flows
Severity: P1
Reported: 2026-08-02

### Feedback
页面只显示 `global`，看起来不能新建子 Wiki 项目；需要核实 Lucy 是否支持多 folder，并开放可发现入口。

### Evidence
- Screenshot: ../assets/wiki/UX-WIKI-001-003.png
- Code/API check before fix confirmed `GET /api/wiki` recursively reads `wiki/**/*.md`, and upload preview accepts keys such as `kx/folder-preview.md` and `ops/playbooks/folder-preview.md`.

### Expected
底层继续只写 `wiki/**/*.md`，但 UI 允许在新建文档和上传 Markdown 时选择已有目录或输入新子目录。

### Browser Check
1. Open `/wiki`.
2. Click `新建文档`, enter a new target directory, and verify the draft key uses that directory.
3. Upload a Markdown file, enter a new target directory in preflight, and verify the target path updates before confirmation.

### Notes
Fixed in `webui/src/pages/WikiEditor.tsx`, `webui/src/components/WikiNewDocumentDialog.tsx`, `webui/src/components/WikiUploadPreflight.tsx`, and `webui/src/lib/slRef.ts`. Browser verification passed on 2026-08-02: scoped create can target `ops/playbooks`, and the preview updates to `wiki/ops/playbooks/new-note.md`.

## UX-WIKI-003: 初始文档库首页粗糙且主动作重复

Status: Verified
Route: /wiki
Area: Markdown library home
Severity: P1
Reported: 2026-08-02

### Feedback
初始进入 `/wiki` 后页面层级粗糙，不知道该如何使用；`上传 Markdown` 和 `新建文档` 在 PageHeader 与首页卡片中各出现一次，造成重复。

### Evidence
- Screenshot: ../assets/wiki/UX-WIKI-001-003.png
- Browser check before fix confirmed `上传 Markdown` and `新建文档` each rendered twice in the initial page DOM.

### Expected
根路径首页只保留一处主动作区；文档库正文聚焦目录概览和文档列表，不重复 PageHeader 动作。

### Browser Check
1. Open `/wiki`.
2. Verify `上传 Markdown` appears once.
3. Verify `新建文档` appears once.
4. Verify the document library body shows directory groups and document entries without duplicate action buttons.

### Notes
Fixed in `webui/src/components/WikiLibraryHome.tsx` and `webui/src/pages/WikiEditor.tsx`. Browser verification passed on 2026-08-02: exact visible `上传 Markdown` count is 1 and exact visible `新建文档` count is 1.

## UX-WIKI-004: 目录层级与新建子目录能力不可发现

Status: Verified
Route: /wiki
Area: Wiki directory tree
Severity: P1
Reported: 2026-08-02

### Feedback
`目录` 中如何新建二级目录不清楚；`global` 看起来像唯一父级，不知道是否可以创建平级目录或子目录。

### Evidence
- Screenshot: ../assets/wiki/UX-WIKI-004-006.png
- Browser check confirmed the left directory only shows `global` and one Markdown document. `新建文档` dialog has a `目标目录` input, but the directory tree itself has no visible create affordance.

### Expected
左侧目录区域明确支持多个平级目录和多级子目录；目录 Header 和目录行提供新建入口，输入新目录后通过 Markdown key 自然生成目录。

### Browser Check
1. Open `/wiki`.
2. Verify the left directory Header has a create action.
3. Verify directory rows have scoped create actions.
4. Create a draft with target directory `ops/playbooks` and verify the target preview is `wiki/ops/playbooks/new-note.md`.

### Notes
Fixed in `webui/src/lib/wiki.ts`, `webui/src/components/WikiTree.tsx`, `webui/src/pages/WikiEditor.tsx`, and `webui/src/components/WikiNewDocumentDialog.tsx`. Non-browser verification passed by request: `npm test -- --run src/__tests__/wiki.test.tsx`, `npm run lint:terminology`, `npm run build`, and `git diff --check`. Browser verification passed on 2026-08-02: directory Header create action and `在 global 下新建文档` scoped action are visible.

## UX-WIKI-005: 目录计数没有单位导致含义不清

Status: Verified
Route: /wiki
Area: Wiki directory tree
Severity: P2
Reported: 2026-08-02

### Feedback
`global` 右侧的 `1` 不知道是目录数还是 Markdown 文档数。

### Evidence
- Screenshot: ../assets/wiki/UX-WIKI-004-006.png
- Code check confirmed the value is `group.pages.length`, meaning Markdown document count under that directory.

### Expected
目录计数必须带单位，例如 `1 篇`。如果未来同时展示目录数和文档数，应写成 `2 个子目录 · 3 篇`。

### Browser Check
1. Open `/wiki`.
2. Locate the `global` directory row.
3. Verify the count is displayed as `1 篇`, not a bare `1`.

### Notes
Fixed in `webui/src/lib/wiki.ts`, `webui/src/components/WikiTree.tsx`, `webui/src/components/WikiLibraryHome.tsx`, and `webui/src/__tests__/wiki.test.tsx`. Browser verification passed on 2026-08-02: tree and library count badges both display `1 篇`.

## UX-WIKI-006: 默认首页卡片被拉伸导致大面积留白

Status: Verified
Route: /wiki
Area: Markdown library home layout
Severity: P1
Reported: 2026-08-02

### Feedback
`/wiki` 默认首页右侧区域留白过大，文档库 summary 和目录列表像两个巨大的空卡片。

### Evidence
- Screenshot: ../assets/wiki/UX-WIKI-004-006.png
- Browser check measured `.pl-wiki-library-home` at about `608px` high, with grid rows split to about `302px` and `290px`; content itself only needs a compact height.

### Expected
默认首页按内容高度自然收缩，summary band 与目录列表紧凑排列，1280x720 视口下文档列表出现在首屏上半区。

### Browser Check
1. Open `/wiki` at a normal desktop viewport.
2. Verify the summary band is compact.
3. Verify the directory list is directly below the summary band without large blank card height.

### Notes
Fixed in `webui/src/components/WikiLibraryHome.tsx`, `webui/src/pages/WikiEditor.tsx`, and `webui/src/app/app.css`. Browser verification passed on 2026-08-02 at 1920x1080: `.pl-wiki-library-home` measured about `203px` high, with compact summary and directory list.

## UX-WIKI-007: 新建目录与新建文档未拆分且不支持空目录

Status: Verified
Route: /wiki
Area: Wiki directory actions
Severity: P1
Reported: 2026-08-02

### Feedback
页面上有两个 `+`，点击后弹窗均为 `新建文档`；用户预期 `新建目录` 和 `新建文档` 是两个独立操作，并明确要求支持空目录独立存在。

### Evidence
- Screenshot: ../assets/wiki/UX-WIKI-007-plus-actions.png
- Screenshot: ../assets/wiki/UX-WIKI-007-new-document-dialog.png
- Browser check after M50 confirmed two `+` buttons exist: Header `新建 Wiki 目录或文档` and directory row `在 global 下新建文档`; both open the `新建文档` dialog.

### Expected
`新建目录` 与 `新建文档` 拆成独立操作；空目录可创建、展示为 `0 篇`，刷新后仍存在，并可作为上传 Markdown 或新建文档的目标目录。

### Browser Check
1. Open `/wiki`.
2. Verify the directory Header no longer exposes ambiguous bare `+` actions.
3. Click `新建目录` and create `ops`.
4. Refresh `/wiki`.
5. Verify `ops 0 篇` is still visible.
6. Create `ops/playbooks` as an empty subdirectory.
7. Verify `ops -> playbooks 0 篇` is visible.
8. Click `在此目录新建文档` for `ops/playbooks` and verify the new document dialog defaults to `ops/playbooks`.

### Notes
Fixed in `webui/server/wiki.ts`, `webui/server/index.ts`, `webui/server/fs-safe.ts`, `webui/src/lib/wiki.ts`, `webui/src/components/WikiTree.tsx`, `webui/src/components/WikiLibraryHome.tsx`, `webui/src/components/WikiNewDirectoryDialog.tsx`, `webui/src/pages/WikiEditor.tsx`, and related tests. Non-browser verification passed by request: `npm test -- --run server/__tests__/wiki.test.ts src/__tests__/wiki.test.tsx`.

Browser verification passed on 2026-08-02 after Docker rebuild. Run id `m56-msbye4tr` confirmed split create actions, top-level empty directory `m56-msbye4tr-top`, child empty directory `m56-msbye4tr-top/moved`, scoped document creation/upload targets, and persistence in the directory tree.

## UX-WIKI-008: 顶层空目录创建不可发现且预览路径与实际路径不一致

Status: Verified
Route: /wiki
Area: Wiki new directory dialog
Severity: P1
Reported: 2026-08-02

### Feedback
用户此前追问 `global` 是否唯一父级、是否可以有平级目录或子目录。M51 后端支持多级目录，但浏览器复核发现前端 `新建目录` 对顶层空目录的表达仍不清楚，并出现预览路径与实际创建路径不一致。

### Evidence
- Browser check on 2026-08-02 at `http://127.0.0.1:55176/wiki`.
- In `新建目录`, clearing `父级目录` and entering `top-empty-msbpfakg` showed preview `wiki/top-empty-msbpfakg/`.
- After clicking `创建目录`, the actual directory action menu was `global/top-empty-msbpfakg 目录操作`, meaning the directory was created under `global/` rather than top-level `wiki/top-empty-msbpfakg/`.
- Browser check after Docker rebuild on 2026-08-02 still failed: clearing `父级目录` in `新建目录` reverted to `global`, and the preview became `wiki/global/browser-top-<timestamp>/`, so top-level sibling directory creation remains undiscoverable.

### Expected
`新建目录` must make top-level and child-directory creation unambiguous:

- If `父级目录` is empty, preview and submitted API request should both create top-level `wiki/<目录名>/`.
- If the product wants `global` as the default parent, the input and preview must explicitly show `wiki/global/<目录名>/` and not imply top-level creation.
- Users must have a discoverable way to create top-level sibling directories, so `global` does not appear to be the only parent.

### Browser Check
1. Open `/wiki`.
2. Click `新建目录`.
3. Clear `父级目录`, enter a unique directory name such as `ops-empty`.
4. Verify the preview is `wiki/ops-empty/`.
5. Click `创建目录`.
6. Verify the directory operation menu is `ops-empty 目录操作`, not `global/ops-empty 目录操作`.
7. Refresh `/wiki` and verify `ops-empty 0 篇` still appears as a top-level sibling of `global`.

### Notes
Discovered during post-Docker browser verification for `UX-WIKI-007`. Reopened after Docker-rebuild browser verification because the dedicated browser check still failed.

Fixed by M56 follow-up in `webui/src/pages/WikiEditor.tsx`, `webui/src/components/WikiNewDirectoryDialog.tsx`, and related tests: top-level creation now submits `{ path: name }` instead of silently nesting under `global`. Non-browser verification passed by request: `npx vitest run --maxWorkers=1 --run server/__tests__/wiki.test.ts src/__tests__/wiki.test.tsx`, `npm run build`, `npm run lint:ia-boundary`, and `git diff --check`.

Browser verification passed on 2026-08-02 after Docker rebuild. Run id `m56-msbye4tr` created top-level directory `m56-msbye4tr-top`; the directory appeared as a top-level sibling with action menu `m56-msbye4tr-top 目录操作`, not under `global`.

## UX-WIKI-009: Markdown 覆盖和编辑缺少版本记录与恢复能力

Status: Verified
Route: /wiki
Area: Wiki document governance
Severity: P1
Reported: 2026-08-02

### Feedback
用户上传同一 Markdown 两次后，页面没有位置展示首次创建日期、最新上传日期、上传记录或变更记录；进一步追问是否需要支持版本恢复，例如保留最近 5 版 Markdown、历史预览和恢复到指定版本。

### Evidence
- Browser check on 2026-08-02 confirmed the selected document page only exposes `下载 Markdown`、`上传覆盖`、`编辑` actions.
- Browser check confirmed page text does not contain `上传记录`、`首次创建`、`最新上传`、`创建日期` or `更新日期`.
- Upload overwrite preflight can replace `global/demo-superstore.md` with the local file `指标服务表设计草案.md`, creating a high-risk overwrite path without in-product restore.

### Expected
业务 Wiki 应提供企业级版本治理：

- 每篇 Markdown 默认保留最近 5 版。
- 支持 `版本记录`，展示创建、编辑保存、上传覆盖和恢复记录。
- 支持历史 Markdown 预览和当前版本 Diff。
- 支持 `恢复此版本`，恢复前展示 `恢复预检`。
- 恢复动作本身也生成新版本，保证审计链不断裂。

### Browser Check
1. Open `/wiki?key=global/demo-superstore.md`.
2. Click `版本记录`.
3. Verify recent versions are listed with operation type, timestamp, title and upload source filename when applicable.
4. Click `查看` on a historical version and verify Markdown preview and Diff are visible.
5. Click `恢复此版本` and verify `恢复预检` is shown.
6. Click `确认恢复` and verify the current document content is restored.
7. Open `版本记录` again and verify a new `恢复` record exists.

### Notes
Fixed in `webui/server/wiki.ts`, `webui/server/index.ts`, `webui/server/fs-safe.ts`, `webui/src/pages/WikiEditor.tsx`, `webui/src/components/WikiVersionHistoryDialog.tsx`, `webui/src/components/WikiRestorePreflight.tsx`, and related tests. Non-browser verification passed by request: `npm test -- --run server/__tests__/wiki.test.ts src/__tests__/wiki.test.tsx`.

Browser verification passed on 2026-08-02 after Docker rebuild at `http://127.0.0.1:55176/wiki`: selected document shows `版本记录`; a seeded document with `create` + `upload_replace` versions displayed `保留最近 5 版 Markdown 快照`, `上传覆盖`, source file `指标服务表设计草案.md`; historical `查看` showed Markdown preview and Diff; `恢复此版本` opened `恢复预检`; `确认恢复` restored current content and added a new `恢复` record.

## UX-WIKI-010: 目录操作菜单缺少删除能力

Status: Verified
Route: /wiki
Area: Wiki directory actions
Severity: P1
Reported: 2026-08-02

### Feedback
点击目录行右侧的三个点后，只能看到 `新建子目录` 和 `在此目录新建文档`，没有 `删除` 操作；这不符合企业级资源治理预期。

### Evidence
- User screenshot showed directory row overflow menu with only `新建子目录` and `在此目录新建文档`.
- User feedback explicitly called out missing `删除` button.
- Browser check after Docker rebuild on 2026-08-02 confirmed the `global 目录操作` menu still only contains `新建子目录` and `在此目录新建文档`; no delete action is present.

### Expected
目录操作菜单应提供可发现、受保护的删除能力：

- 空目录可删除。
- 非空目录删除前必须清晰说明影响范围，并要求确认。
- 删除结果应刷新目录树和文档库首页。
- 删除操作应进入审计 / 变更记录，避免误删不可追踪。

### Browser Check
1. Open `/wiki`.
2. Click a directory row `...` menu.
3. Verify menu contains `删除目录`.
4. For an empty directory, click `删除目录` and verify confirmation dialog appears.
5. Confirm deletion and verify the directory disappears after refresh.
6. For a non-empty directory, verify the UI blocks deletion or requires an explicit high-risk confirmation.

### Notes
New ledger item created from 2026-08-02 user feedback. Browser verification after Docker rebuild confirmed the issue remained open.

Fixed by M56 in `webui/server/wiki.ts`, `webui/server/index.ts`, `webui/server/fs-safe.ts`, `webui/src/components/WikiTree.tsx`, `webui/src/components/WikiDeleteDirectoryDialog.tsx`, `webui/src/pages/WikiEditor.tsx`, and related tests. Non-browser verification passed by request: `npx vitest run --maxWorkers=1 --run server/__tests__/wiki.test.ts src/__tests__/wiki.test.tsx`, `npm run build`, `npm run lint:ia-boundary`, and `git diff --check`.

Browser verification passed on 2026-08-02 after Docker rebuild. Empty directory delete was visible and enabled; non-empty directory `m56-msbye4tr-top` showed disabled `删除目录` with title `该目录下仍有 Markdown 文档或子目录，请先移动或删除内容。`.

## UX-WIKI-011: Markdown 文档缺少移动目录能力

Status: Verified
Route: /wiki
Area: Wiki document actions
Severity: P1
Reported: 2026-08-02

### Feedback
`Demo Superstore` 缺少移动 folder 的能力；用户无法把现有 Markdown 文档移动到其它目录。

### Evidence
- User feedback explicitly mentioned `Demo Superstore` lacks move-folder capability.
- Current selected-document actions focus on `下载 Markdown`、`版本记录`、`上传覆盖`、`编辑`，未形成独立 `移动` 流程。
- Browser check after Docker rebuild on 2026-08-02 confirmed selected `global/demo-superstore.md` only shows `下载 Markdown`、`版本记录`、`上传覆盖`、`编辑`; no `移动` / `移动到目录` action is visible.

### Expected
已保存 Markdown 文档应支持移动目录：

- 文档操作区提供 `移动到目录`。
- 可选择已有目录或输入新目录。
- 移动前展示目标路径预检。
- 移动后目录树、URL、当前文档内容和版本记录保持一致。
- 移动操作应保留历史版本链，并生成 `move` 记录。

### Browser Check
1. Open `/wiki?key=global/demo-superstore.md`.
2. Locate document-level actions.
3. Verify there is a `移动到目录` action.
4. Move the document to a test directory.
5. Verify URL,目录树和文档正文仍指向移动后的文档。
6. Open `版本记录` and verify a `移动` record exists.

### Notes
New ledger item created from 2026-08-02 user feedback. Browser verification after Docker rebuild confirmed the issue remained open.

Fixed by M56 in `webui/server/wiki.ts`, `webui/server/index.ts`, `webui/src/components/WikiMoveDocumentDialog.tsx`, `webui/src/pages/WikiEditor.tsx`, and related tests. Follow-up hardening ensures move preview responses cannot overwrite a newer target-directory preview, and the move API now always blocks target-key conflicts instead of accepting hidden overwrite. Non-browser verification passed by request: `npx vitest run --maxWorkers=1 --run server/__tests__/wiki.test.ts src/__tests__/wiki.test.tsx`, `npm run build`, `npm run lint:ia-boundary`, and `git diff --check`.

Browser verification passed on 2026-08-02 after Docker rebuild. Run id `m56-msbye4tr` moved `global/m56-msbye4tr-upload.md` to `m56-msbye4tr-top/moved/m56-msbye4tr-upload.md`; URL, directory tree, document body, and `版本记录` all reflected the moved document, including a `移动` history entry.

## UX-WIKI-012: 下载 Markdown 的作用域不清晰

Status: Verified
Route: /wiki
Area: Wiki document actions
Severity: P2
Reported: 2026-08-02

### Feedback
`下载 Markdown` 的位置虽然好，但用户没有看到明确的“选定 md”能力，不确定按钮默认下载当前文档还是全部下载。

### Evidence
- User feedback asked whether `下载 Markdown` 默认是全部下载。
- 当前按钮文案缺少作用域提示；在选中文档页才出现，但用户仍需要推断。
- Browser check after Docker rebuild on 2026-08-02 confirmed the selected-document action is still labeled `下载 Markdown`, has no tooltip, and does not show `下载当前 Markdown` anywhere on the page.

### Expected
下载命令应明确作用域：

- 单文档页按钮文案或 tooltip 明确为 `下载当前 Markdown`。
- 如未来支持批量下载，应提供独立 `下载全部` / `导出目录` 操作，不能和当前文档下载混用。
- 下载前如存在未保存编辑，应继续提示下载的是已保存版本。

### Browser Check
1. Open `/wiki?key=global/demo-superstore.md`.
2. Locate download action.
3. Verify visible text or tooltip makes scope clear as current selected Markdown.
4. Open `/wiki` library home and verify no ambiguous single-document download action appears.

### Notes
New ledger item created from 2026-08-02 user feedback. Browser verification after Docker rebuild confirmed the issue remained open.

Fixed by M56 in `webui/src/pages/WikiEditor.tsx` and related tests: selected-document download is labeled `下载当前 Markdown` and the library home does not expose a single-document download action. Non-browser verification passed by request: `npx vitest run --maxWorkers=1 --run server/__tests__/wiki.test.ts src/__tests__/wiki.test.tsx`, `npm run build`, `npm run lint:ia-boundary`, and `git diff --check`.

Browser verification passed on 2026-08-02 after Docker rebuild. Selected document pages show `下载当前 Markdown`; the `/wiki` library home does not show an ambiguous single-document download action.

## UX-WIKI-013: 上传后文件不可发现且覆盖预检目标表达不清

Status: Verified
Route: /wiki
Area: Wiki upload flow
Severity: P1
Reported: 2026-08-02

### Feedback
用户上传电脑“下载”目录中的 `指标服务表设计草案.md` 后，在目录中没有看到该 Markdown；二次上传同一位置时出现 `上传覆盖预检`，但目标路径 / 覆盖对象表达让用户觉得怪。

### Evidence
- User feedback stated uploaded `指标服务表设计草案.md` was not visible in the directory.
- User screenshot of `上传覆盖预检` showed目标为 `wiki/global/demo-superstore.md`，解析摘要标题却是 `指标服务表设计草案`，容易让用户误解是文件名覆盖还是当前文档内容覆盖。
- Browser check after Docker rebuild on 2026-08-02 confirmed the selected-document page still exposes `上传覆盖`; automated file chooser control was unavailable in the current browser harness, so the full upload-preflight reproduction remains pending.

### Expected
上传流程必须让“本地文件名、目标 Wiki 路径、覆盖对象”三者清晰一致：

- 上传新文档后，目录树应立即显示新文档，且当前选中该文档。
- 上传覆盖时，预检应清楚展示“本地文件名”和“将覆盖的 Wiki 文档路径 / 标题”。
- 如果本地文件名与目标 Wiki key 不一致，应突出警告并要求确认。
- 二次上传同一文件时，应能解释为什么进入覆盖流程。

### Browser Check
1. Open `/wiki`.
2. Upload a local Markdown file such as `指标服务表设计草案.md` as new document.
3. Verify the directory tree shows `指标服务表设计草案` or对应标题，并且当前选中该文档。
4. Upload the same file again to the same target.
5. Verify `上传覆盖预检` clearly shows local filename, target Wiki path, existing title and proposed title.
6. Confirm or cancel and verify no ambiguous state remains.

### Notes
New ledger item created from 2026-08-02 user feedback. Related but not covered by `UX-WIKI-009`: version history mitigates recovery risk, while this item tracks upload target discoverability and preflight wording. Full browser reproduction still needs a file-upload-capable harness or manual file selection.

Fixed by M56 in `webui/server/wiki.ts`, `webui/server/index.ts`, `webui/src/components/WikiUploadPreflight.tsx`, `webui/src/pages/WikiEditor.tsx`, and related tests. Upload preview and commit now carry the local `sourceFileName`, display the `wiki/<key>` target path, show existing/proposed titles, warn on basename mismatch, and commit from the current preflight result to avoid stale target state. Non-browser verification passed by request: `npx vitest run --maxWorkers=1 --run server/__tests__/wiki.test.ts src/__tests__/wiki.test.tsx`, `npm run build`, `npm run lint:ia-boundary`, and `git diff --check`.

Browser verification passed on 2026-08-02 after Docker rebuild. New upload preflight showed local filename `m56-msbye4tr-upload.md`, target path `wiki/global/m56-msbye4tr-upload.md`, and selected the new document after commit. Overwrite preflight for `m56-msbye4tr-top/moved/m56-msbye4tr-upload.md` showed local filename `m56-msbye4tr-replacement.md`, target Wiki path, current overwritten title, proposed title, basename mismatch warning, and Diff.

## UX-WIKI-014: Wiki 目录小三角与首页目录树视觉噪音

Status: Verified
Route: /wiki
Area: Wiki sidebar directory tree, Markdown library home
Severity: P2
Reported: 2026-08-03

### Feedback
`/wiki` 多处使用 `▼` / `▶` / `▾` / `▸` 等小三角 glyph：左侧目录 row 把它们当作展开 / 收起 affordance，右侧文档库又把它们当作纯装饰。统一问题：
1. 目录 toggle 中的 `▶` / `▼` 视觉语义与光标反馈（cursor / hover underline）不一致，用户分不清"可点 / 不可点"。
2. 右侧 Markdown 文档库里的 `▾` 是不可点装饰却长得像可展开控件，造成误导。
3. 全文多区域叠加 `font-semibold`（左侧 `目录` 标题、目录 row、文档库分组标题、hero title），同屏粗体过多。

### Evidence
- 2026-08-03 browser check at `http://127.0.0.1:55176/wiki`：左侧目录 row 渲染 `▶` / `▼`；右侧 Markdown 文档库的目录 group header 渲染 `▾`。
- `webui/src/components/WikiTree.tsx:135` 与 `webui/src/components/WikiLibraryHome.tsx:73` 命中 `▾` / `▼` / `▶` 字符。
- `webui/src/app/app.css` `.pl-wiki-tree-group-toggle` / `.pl-wiki-tree-group-caret` / `.pl-wiki-library-group-title` / `.pl-wiki-sidebar-title` 均使用 `font-semibold`。

### Expected
- 移除所有 `▼` / `▶` / `▾` / `▸` glyph；目录 row 用 row hover、`aria-expanded` 与可访问名称表达展开 / 收起，不依赖视觉字符。
- 目录名 / 文档库分组名 / 文档库 hero title 等不再大面积 `font-semibold`，统一收敛到 `font-medium`，让"可操作文档"成为视觉焦点。
- thead / 强语义保留 `font-semibold`（例如 `wiki-read-title`、`pl-wiki-preflight-title`）以维持全局 PageHeader 与 dialog 标题的视觉锚点。

### Browser Check
1. Open `/wiki`.
2. Verify 可见 DOM 文本不再出现 `▼` / `▶` / `▾` / `▸`。
3. Verify 左侧目录 row 仍是可点击 button，`aria-expanded` 表达展开状态。
4. Verify 目录名 / 文档库分组名 / sidebar 标题字重明显减弱。

### Notes
Fixed by M64 in `webui/src/components/WikiTree.tsx`（移除 `▶` / `▼` 字符，仅保留 label + count；toggle 暴露 `title` 表达"展开 / 收起"）、`webui/src/components/WikiLibraryHome.tsx`（目录 group 不再渲染，改为 Markdown 文档列表）、`webui/src/app/app.css`（`.pl-wiki-sidebar-title` 改 `font-medium`、`.pl-wiki-tree-group-toggle` 改 `font-medium` 并补 `cursor-pointer`、`.pl-wiki-library-group-title` 隐藏、`pl-wiki-tree-page--active` 改 `font-medium`、`.pl-wiki-tree-group-caret` 隐藏占位）和 `webui/src/__tests__/wiki.test.tsx`（新增 `Wiki home and tree visual clarity (M64)` describe block）。Non-browser 验证通过：`npm test -- src/__tests__/wiki.test.tsx`（59/59）、`npm run lint:terminology`、`npm run build`、`git diff --check`。

Browser verification passed on 2026-08-04 after Docker rebuild at `http://127.0.0.1:55176/wiki`. inspect observed: visible DOM text contained no `▼` / `▶` / `▾` / `▸` glyph at all; directory toggle buttons rendered as real `<button>` with `aria-expanded="true"` / `"false"`, `aria-label` like `global 1 篇，收起目录`, plus `title` 表达 展开/收起 (source `WikiTree.tsx` 改为 `title={isOpen ? "收起 ${display} 目录" : "展开目录"}`); `WikiTree` 与 `app.css` 字符级 grep `▼▶▾▸` 在仓库内不再命中（仅 `TableEditor.tsx` 历史残留，与本工单范围无关）。

## UX-WIKI-015: Wiki 首页从目录树复述改为 Markdown 文档列表

Status: Verified
Route: /wiki
Area: Markdown library home IA
Severity: P1
Reported: 2026-08-03

### Feedback
`/wiki` 首页 hero `Markdown 文档库 / 按目录管理业务口径文档 / 当前收录 N 篇 Markdown 文档，分布在 N 个目录中。` 信息价值低：标题与左侧目录重复，subtitle 是产品话术，统计句是唯一有用信息。右侧再用 `DirectorySection` 递归渲染完整目录 group + 文档列表，又跟左侧 `WikiTree` 重复。两层重复让用户进入首页后不知道该看哪一边。

### Evidence
- 2026-08-03 browser check at `http://127.0.0.1:55176/wiki`：右侧第一屏可见 4 个目录 group（`global` / `kx` / `poc` / 根目录）以及 hero 大字标题；左侧 `pl-wiki-tree` 也展示同一组目录结构。
- `webui/src/components/WikiLibraryHome.tsx` 命中 `Markdown 文档库` kicker、`按目录管理业务口径文档` title、`<DirectorySection>` 递归展开。

### Expected
- hero 退化为紧凑 summary band，仅保留 `当前收录 N 篇 Markdown 文档，分布在 N 个目录中。`；`Markdown 文档库` 仅保留为 `aria-label` / section label，不再与 PageHeader 抢视觉。
- 右侧主体改为 flat Markdown 文档列表：每行展示 `MD` 徽标 + 文档标题 + `wiki/<key>` 路径 metadata。
- 列表为空时显示 `还没有 Wiki 文档。` 与主操作入口。

### Browser Check
1. Open `/wiki`.
2. Verify 不再出现 `按目录管理业务口径文档` 文案。
3. Verify summary 文案 `当前收录 N 篇 Markdown 文档，分布在 N 个目录中。` 仍然存在。
4. Verify 右侧只展示 Markdown 文档列表（含标题 + 路径 metadata），不再渲染目录 group header。
5. Verify 空 fixture 下显示 `还没有 Wiki 文档。` 并不破坏主操作入口。

### Notes
Fixed by M64 in `webui/src/components/WikiLibraryHome.tsx`（移除 hero、移除 `<DirectorySection>`，新增 flat `<ul data-testid="wiki-library-documents">` + `<li data-testid="wiki-library-document">`；保留 `buildWikiDirectoryTree` 仅用于 `directoryCount` 统计）和 `webui/src/app/app.css`（`.pl-wiki-library-summary` / `.pl-wiki-library-documents` / `.pl-wiki-library-document*` 新增，旧的 `.pl-wiki-library-hero` / `.pl-wiki-library-group*` 类收敛为占位以兼容外部选择器）。Non-browser 验证通过：`npm test -- src/__tests__/wiki.test.tsx`（59/59，含 `collapses the /wiki home hero to the statistics summary and renders a Markdown document list (M64)` 与既有的 `renders the neutral Markdown library home when the key is empty` / `renders empty directories from the API as independent resources`）。

Browser verification passed on 2026-08-04 after Docker rebuild at `http://127.0.0.1:55176/wiki`. inspect + text-query observed: visible DOM no longer contained `按目录管理业务口径文案` hero 标题；`data-testid="wiki-library-summary"` rendered text `当前收录 2 篇 Markdown 文档，分布在 11 个目录中。`；`data-testid="wiki-library-documents"` contained two `<li>` rows, each with `MD` 徽标 + 标题 + `wiki/<key>` 路径 metadata (`demo-superstore` / `wiki/global/demo-superstore.md` 和 `m56-msbye4tr upload validation` / `wiki/m56-msbye4tr-top/moved/m56-msbye4tr-upload.md`)；没有 `.pl-wiki-library-group-title` 目录 group header 渲染。

## UX-WIKI-016: 上传 Markdown 预检目标与解析摘要层级不清

Status: Verified
Route: /wiki
Area: Wiki upload preflight IA
Severity: P2
Reported: 2026-08-03

### Feedback
`上传 Markdown 预检` 目标 section 包含 `目标` section title + `目标目录` input + `目标 Wiki 路径` preview + `将新建 Markdown 文档。` 段落；标题与说明混在一起，`.md` 文件路径与目录共用 `<code className="pl-wiki-preflight-target">` 难以一眼分清。解析摘要里 `本地文件名 / 目标 Wiki 路径 / 目标位置 / 上传后标题 / 关联表` 五个字段挤在一段裸 `<dl>`，`<dt>` / `<dd>` 没有视觉层级，`关联表` 段落到 `<dl>` 之外成为游离 `<p>`。

### Evidence
- 2026-08-03 browser check at `http://127.0.0.1:55176/wiki` 的上传预检：目标 section 同时含 `目标` 标题、`目标目录` 输入框、`wiki/...md` 路径 code、`将新建 Markdown 文档。` 段落；解析摘要 `<dt>` 与 `<dd>` 同字号无对比；`关联表` 段落在 `<dl>` 之后。
- `webui/src/components/WikiUploadPreflight.tsx` 命中 `目标` / `目标目录` / `将新建 Markdown 文档。` / 游离的 `关联表` `<p>`。

### Expected
- 目标 section 区分 `目标目录` input（仅 create mode）、`目标 Wiki 路径` 路径预览、新建 / 覆盖 status badge；不再用大段说明文字。
- 解析摘要用两列 description list：`<dt>` 12px muted，`<dd>` 14px 正文或 500（标题值）；`关联表` 进入 `wiki-upload-summary-refs` row。
- 新增 scoped CSS（`.pl-wiki-preflight-summary-list` / `.pl-wiki-preflight-summary-row` / `.pl-wiki-preflight-summary-label` / `.pl-wiki-preflight-summary-value` / `.pl-wiki-preflight-target-status` / `.pl-wiki-upload-target-path`），仅影响 upload preflight；保存 / 恢复 / 移动预检继续使用 `.pl-wiki-preflight-*` 共享样式，不被污染。

### Browser Check
1. Open `/wiki`，点击 `上传 Markdown`，选择测试 `.md` 文件进入预检，不点击最终确认。
2. Verify 目标 section 同时含 `目标目录` 输入框 + `目标 Wiki 路径` 预览 + 新建 / 覆盖 status badge，不再出现 `将新建 Markdown 文档。` 段落。
3. Verify 解析摘要每行是稳定两列 description list（label / value），`关联表` 进入 summary row。

### Notes
Fixed by M64 in `webui/src/components/WikiUploadPreflight.tsx`（目标 section 拆为 `目标目录` input + `目标 Wiki 路径` `<dl>` preview + `wiki-upload-target-status` badge；解析摘要每个 row 加 `pl-wiki-preflight-summary-label` / `pl-wiki-preflight-summary-value` className；新增 `wiki-upload-summary-refs` row 容纳 `关联表`）、`webui/src/app/app.css`（新增 scoped 规则）和 `webui/src/__tests__/wiki.test.tsx`（新增 `separates 目标目录 / 目标 Wiki 路径 / status badge in the upload preflight (M64)`）。Non-browser 验证通过：`npm test -- src/__tests__/wiki.test.tsx`（59/59）。

Browser verification passed on 2026-08-04 after Docker rebuild by `upload_files` 选中 `webui/inbox/m64-upload-test.md` 进入预检 modal 并取消。inspect + text-query on the M64 testids observed: `wiki-upload-target-path` rendered `目标 Wiki 路径\nwiki/global/m64-upload-test.md`; `wiki-upload-target-status` rendered `将新建 Markdown 文档`（`create` 模式 badge）；`wiki-upload-summary-source` = `本地文件名\nm64-upload-test.md`; `wiki-upload-summary-target` = `目标 Wiki 路径\nwiki/global/m64-upload-test.md`; `wiki-upload-summary-existing` = `目标位置\n新建文档`; `wiki-upload-summary-title` = `上传后标题\nM64 上传预检浏览器验证`; `wiki-upload-summary-refs` = `关联表\n未声明关联表`（独立 row，不再游离）；目标区不再有 `将新建 Markdown 文档。` 整段 paragraph。

## UX-WIKI-017: Wiki 目录 row 展开/收起 affordance 偏弱

Status: Open
Route: /wiki
Area: Wiki sidebar directory tree
Severity: P3
Reported: 2026-08-04

### Feedback
M64 移除 `▶` / `▼` glyph 后，目录 toggle button 仅靠 `cursor-pointer` + hover bg + `aria-expanded` 表达可点。鼠标未悬停时行与普通 label 视觉差异极小，屏幕阅读器用户以外难以看出"这里可点"。需补视觉 affordance 但不能再走装饰三角 glyph 老路。

### Evidence
- 2026-08-04 browser check at `http://127.0.0.1:55176/wiki`：mouse-off 状态下 `global 1 篇，收起目录` / `test 0 篇，收起目录` 行与同位置非 toggle 文本在 font / color / background 上几乎无差别。
- `webui/src/components/WikiTree.tsx` 当前 toggle 仅依赖 `cursor-pointer`（className 内联）+ `aria-expanded` + `title`。
- 与 `README` 跨页面主题索引中 `chevron affordance` 主题直接相关。

### Expected
- 目录 row 在未 hover 状态下也保留可识别 affordance：可使用 chevron svg icon（向下 / 向上，箭头不依赖 unicode 字符），或加 4px 宽的 active marker / 持续可见的图标列。
- 保留 `aria-expanded` / `aria-label` / `title` 不变；新增 chevron 用 `aria-hidden="true"` 避免重复 announce。
- 与 README 规则 "展开/收起 affordance 不得使用不可交互或语义不清的装饰三角 glyph" 一致——chevron svg 是 icon 不是 glyph。

### Browser Check
1. Open `/wiki`.
2. Verify 鼠标未悬停时，目录 row 仍有可识别 affordance（chevron icon / active marker / 可见图标列）。
3. Verify 点击行仍能展开 / 收起，`aria-expanded` 与 `aria-label` 同步更新。
4. Verify chevron 方向与展开状态一致（展开时向下 / 收起时向右）。
5. Verify 屏幕阅读器只 announce `aria-label`，不重复 announce chevron。

### Notes
2026-08-04 由 M64 浏览器复核发现并登记，等候选 wave（M65 候选）排期。建议修复文件：`webui/src/components/WikiTree.tsx`（toggle 内部加 chevron svg，`aria-hidden`）+ `webui/src/app/app.css`（chevron 旋转动效）+ `webui/src/__tests__/wiki.test.tsx`（新增 describe 块断言 chevron 存在且与 `aria-expanded` 联动）。

## UX-WIKI-018: Wiki 首页统计 "N 个目录" 与 sidebar 空目录视觉冲突

Status: Fixed
Route: /wiki
Area: Markdown library home IA
Severity: P3
Reported: 2026-08-04

### Feedback
`/wiki` 首页 summary `当前收录 2 篇 Markdown 文档，分布在 11 个目录中。` 的 "11 个目录" 与左侧 sidebar 大量 `0 篇` 空目录（`test` / `top-empty-*` / `xxx` / `xxx22` / `ux-wiki-007-*` / `playbooks` 等）视觉冲突：用户读 "11" 去 sidebar 数到一堆 0 篇会疑惑 "为什么这么多空目录也算目录"。这反映当前 `buildWikiDirectoryTree` 把任意 `directories[]` entry 都计入 `directoryCount`，未区分"实际承载文档的目录"与"仅声明存在的空目录"。

### Evidence
- 2026-08-04 browser check at `http://127.0.0.1:55176/wiki`：summary 数字 "11 个目录"；sidebar `aria-expanded="true"` 顶层目录含 `global` / `m56-msbye4tr-top` 等，但 child 节点里有 9 个 `0 篇` 空目录。
- `webui/src/components/WikiLibraryHome.tsx` 当前 `directoryCount` 来自 `buildWikiDirectoryTree` 对 `directories[]` 的全部 entry count。
- 与 README 跨页面主题索引中 `empty-state clarity` 主题相关，需要产品拍板口径。

### Expected
- 产品口径需要先决定 "summary 数字应该统计什么"：
  - 选项 A：仅统计实际承载文档的目录（`pages > 0`），忽略空目录 → 数字更接近用户直观感受但与 sidebar 总数不一致。
  - 选项 B：保留全部目录计数，但 sidebar 加 "隐藏空目录" 折叠 / 筛选，用户主动选择看哪些。
  - 选项 C：summary 改为 `当前收录 2 篇 Markdown 文档，分布在 2 个有内容的目录 + 9 个待填充空目录中。`（最透明但 sentence 偏长）。
- 在产品口径敲定前，Open 状态保留，不强行修复。

### Browser Check
1. Open `/wiki`.
2. 读取 summary 数字。
3. 数 sidebar 里 0 篇空目录数。
4. 若 product decision 已确定，verify summary 数字与口径一致。
5. 若口径为 A，verify sidebar 仍有完整目录（仅 summary 数字收敛）；若口径为 B，verify 有"隐藏空目录"交互。

### Notes
2026-08-04 由 M64 浏览器复核发现并登记，依赖产品口径决定。等候选 wave（待定）排期，不在 M65 / M66 强修复范围内。Demo fixture 的空目录来自 `webui/server/wiki.ts` 的 fixture 数据，本身不是 bug；bug 在 UI 口径而不是数据。
2026-08-04 M65 修复：用户拍板口径 = "只统计 md 数据和一级目录数量，不用统计有无 md，两者指标都要客观"。`webui/src/components/WikiLibraryHome.tsx` 的 `countDirectories` 改为：仅遍历顶层节点；当 `node.path === ""`（root 合成节点）或 `node.documentCount === 0`（无 md 子树）时不计入。Summary 文案增加 fallback：当 directoryCount === 0 时显示 "当前收录 N 篇 Markdown 文档，全部位于根目录。" 而不是 "分布在 0 个目录中"。
2026-08-04 vitest 覆盖：`src/__tests__/wiki.test.tsx` 新增 M65 describe，断言 NESTED_WIKI_PAGES（顶层 4 目录 5 篇）→ "4 个目录中"；根目录唯一 md → "全部位于根目录"；显式空目录（documentCount=0）不计入。等待 docker 重建后浏览器复核。

## UX-WIKI-019: 目录层级视觉设计缺失

Status: Fixed
Route: /wiki
Area: Wiki sidebar directory tree
Severity: P2
Reported: 2026-08-04

### Feedback

`目录` 区域缺少网格等视觉设计，多级目录只靠 `paddingLeft` 缩进区分层级，看不出 1、2、3 级目录之间的父子关系。

### Evidence

- 用户浏览器截图反馈；`webui/src/components/WikiTree.tsx` 的 `renderDirectory` / `renderPage` 仅用 `style={{ paddingLeft: level * 12 }}` 表达层级，没有连接线或阶梯背景。

### Expected

嵌套目录列表应有可辨识的层级视觉线索（连接线 / 阶梯背景等），不使用三角 / chevron glyph。

### Browser Check

1. Open `/wiki`。
2. 展开一个含子目录的目录节点。
3. Verify 子目录/文档相对父目录有清晰的层级引导线或等价视觉线索。

### Notes

Fixed by `webui/docs/74-wiki-workbench-secondary-feedback-fixes-spec.md` 对应工单，在 `webui/src/app/app.css` 给嵌套 `.pl-wiki-tree-pages` 增加左侧引导线（`border-l` + 缩进），顶层 `.pl-wiki-tree-list` 不受影响。Non-browser 验证通过：`npm test -- src/__tests__/wiki.test.tsx`（新增断言直接读取 `app.css` 源文本确认 `border-l` 规则存在）。本轮按约束不做浏览器验证。

## UX-WIKI-020: 目录树默认与 Markdown 文档混排

Status: Fixed
Route: /wiki
Area: Wiki sidebar directory tree
Severity: P1
Reported: 2026-08-04

### Feedback

用户理解目录区域应该只呈现目录结构和文档数量，但当前目录树把具体 Markdown 文档行和目录节点混排在同一棵树里。

### Evidence

- 用户明确反馈："我理解目录区域只呈现目录，及包含的 md 数量，不体现 md，现在混在了一起"。
- `webui/src/components/WikiTree.tsx` 的 `renderDirectory` 无条件渲染 `node.children`（子目录）和 `node.pages`（文档）到同一个 `<ul>`。

### Expected

目录树默认只展示目录节点（名称 + `N 篇` 计数），不展示具体文档行；用户在搜索框输入内容时，命中的文档行才在其所属目录下临时展示，用于"搜索直达"。当前打开的文档作为例外始终可见（保持"我在哪"的上下文）。

### Browser Check

1. Open `/wiki`（未选中任何文档）。
2. Verify 目录树只显示目录名 + `N 篇`，没有任何具体 Markdown 文档行。
3. 在搜索框输入某文档标题关键字，verify 命中的文档行出现在对应目录下。
4. 清空搜索框，verify 文档行再次消失（除非该文档当前被打开）。
5. 打开某个具体文档，verify 该文档所在的行仍然可见并标记为当前选中。

### Notes

Fixed by `webui/docs/74-wiki-workbench-secondary-feedback-fixes-spec.md` 对应工单，在 `webui/src/components/WikiTree.tsx` 的 `renderDirectory` 里把 `node.pages` 的渲染条件改为 `search.trim() || page.isActive`，即默认隐藏文档行，仅搜索命中或当前打开的文档才渲染。Non-browser 验证通过：`npm test -- src/__tests__/wiki.test.tsx`（更新/新增多个断言覆盖默认隐藏、搜索显示、清空后隐藏、当前文档例外可见）。本轮按约束不做浏览器验证。

## UX-WIKI-021: 新建文档弹窗文案暗示可新建目录

Status: Fixed
Route: /wiki
Area: Wiki new document dialog
Severity: P2
Reported: 2026-08-04

### Feedback

`新建文档` 弹窗文案"选择已有目录，或输入新的子目录路径"暗示该弹窗可以新建空目录，但实际这个弹窗只能新建文档，容易让用户误以为有 bug。

### Evidence

- 用户反馈该文案与实际能力不符。
- `webui/src/components/WikiNewDocumentDialog.tsx` 只有一个"创建草稿"出口，没有独立的"新建空目录"路径。

### Expected

在既有文案旁新增一个跳转入口（"新建目录"），点击后关闭 `新建文档` 弹窗并打开已有的 `新建目录` 弹窗，携带当前输入的目标目录作为默认父级。

### Browser Check

1. Open `/wiki`，点击 `新建文档`。
2. 在目标目录输入某路径，例如 `ops/playbooks`。
3. 点击文案旁的 `新建目录` 跳转入口。
4. Verify `新建文档` 弹窗关闭、`新建目录` 弹窗打开，且父级目录默认值为 `ops/playbooks`。

### Notes

Fixed by `webui/docs/74-wiki-workbench-secondary-feedback-fixes-spec.md` 对应工单（选项 b），在 `webui/src/components/WikiNewDocumentDialog.tsx` 新增 `onOpenNewDirectory` prop 和跳转入口，`webui/src/pages/WikiEditor.tsx` 关闭 `新建文档` 弹窗并调用已有的 `openNewDirectoryDialog`。Non-browser 验证通过：`npm test -- src/__tests__/wiki.test.tsx`（新增测试覆盖跳转与父级目录默认值）。本轮按约束不做浏览器验证。

## UX-WIKI-022: Markdown 正文首个标题与页面标题重复渲染

Status: Fixed
Route: /wiki
Area: Wiki read view / MarkdownPreview
Severity: P1
Reported: 2026-08-04

### Feedback

打开 `Demo Superstore.md` 等文档后，正文渲染出现标题重复和异常留白；用户描述为"正文出现了正中间，没有自上而下渲染"。

### Evidence

- 浏览器核查确认根因是：页面级标题（`wikiTitleFromContent` 计算结果）和 Markdown 正文自身的首个 `# ` 标题内容相同，被渲染了两次，叠加相关 CSS 造成异常留白。
- `webui/src/components/WikiReadView.tsx` 渲染 `<h1 class="pl-wiki-read-title">` 后，紧接着完整渲染 `<MarkdownPreview markdown={content} />`，正文里同样的 `# ...` 标题被 `MarkdownPreview` 再渲染一次。

### Expected

`MarkdownPreview` 渲染正文时，如果第一个 Block 是 H1 且文本与传入的页面标题完全一致，跳过渲染该 H1，避免重复。其它调用方（如版本记录历史预览）不受影响，继续完整渲染。

### Browser Check

1. Open `/wiki?key=global/demo-superstore.md`（或任意首个标题与页面标题相同的文档）。
2. Verify 正文区域不再重复渲染与页面标题相同的 H1，也没有异常大段留白。
3. Open `版本记录` 的历史预览，verify 历史版本 Markdown 仍完整渲染，包括其中的 H1。

### Notes

Fixed by `webui/docs/74-wiki-workbench-secondary-feedback-fixes-spec.md` 对应工单，在 `webui/src/components/MarkdownPreview.tsx` 新增 `hideLeadingHeading` prop（仅剥离第一个完全匹配的 H1 block），`webui/src/components/WikiReadView.tsx` 调用时传入 `hideLeadingHeading={title}`；`WikiVersionHistoryDialog.tsx` 等其它调用点不传该 prop，行为不变。Non-browser 验证通过：`npm test -- src/__tests__/wiki.test.tsx`（新增 `MarkdownPreview` 去重单测的正例/反例，以及 `WikiReadView` 默认 fixture 的集成断言）。本轮按约束不做浏览器验证。

## UX-WIKI-023: 移动到目录弹窗"目标目录"文案重复

Status: Fixed
Route: /wiki
Area: Wiki move document dialog
Severity: P2
Reported: 2026-08-04

### Feedback

点击"移动到目录"后，弹窗内"目标目录"文案出现两次（section 标题 + 输入框 label），显得冗余。

### Evidence

- 用户截图反馈重复文案。
- `webui/src/components/WikiMoveDocumentDialog.tsx` 同时渲染 `<h3>目标目录</h3>` 和 `<label><span>目标目录</span>...</label>`。

### Expected

"目标目录"文案在弹窗中只出现一次；输入框通过 `aria-label` 保留可访问名称。

### Browser Check

1. Open `/wiki?key=global/demo-superstore.md`，点击 `移动到目录`。
2. Verify 弹窗内"目标目录"文案只出现一次。

### Notes

Fixed by `webui/docs/74-wiki-workbench-secondary-feedback-fixes-spec.md` 对应工单，在 `webui/src/components/WikiMoveDocumentDialog.tsx` 移除重复的可见 `<span>目标目录</span>`，给 `<input>` 补 `aria-label="目标目录"`。Non-browser 验证通过：`npm test -- src/__tests__/wiki.test.tsx`（断言 `getAllByText("目标目录")` 长度为 1）。本轮按约束不做浏览器验证。

## UX-WIKI-024: 移动到目录弹窗默认展示不必要的 Diff

Status: Fixed
Route: /wiki
Area: Wiki move document dialog
Severity: P2
Reported: 2026-08-04

### Feedback

"移动到目录"弹窗默认展示"文档内容"区域（完整 Diff），用户认为移动操作不改变内容，不需要看 Diff。

### Evidence

- 用户反馈明确表示"移动不需要看 diff"。
- `webui/src/components/WikiMoveDocumentDialog.tsx` 渲染 `<section data-testid="wiki-move-diff"><h3>文档内容</h3><DiffViewer .../></section>`，默认展开。

### Expected

移动预检不再渲染"文档内容"/ Diff 区域；预检只保留当前路径、目标目录、目标路径预览、冲突提示和确认/取消动作。

### Browser Check

1. Open `/wiki?key=global/demo-superstore.md`，点击 `移动到目录`。
2. Verify 弹窗内不再出现"文档内容"标题或 Diff 内容。

### Notes

Fixed by `webui/docs/74-wiki-workbench-secondary-feedback-fixes-spec.md` 对应工单，在 `webui/src/components/WikiMoveDocumentDialog.tsx` 整段移除 `wiki-move-diff` section 和 `DiffViewer` 引用；后端 `move/preview` 响应仍可以返回 `diff` 字段，不受影响，只是前端不再渲染。Non-browser 验证通过：`npm test -- src/__tests__/wiki.test.tsx`（断言 `wiki-move-diff` 不存在，弹窗不含"文档内容"文本）。本轮按约束不做浏览器验证。

## UX-WIKI-025: 版本记录应表格化，历史预览应懒加载

Status: Fixed
Route: /wiki
Area: Wiki version history dialog
Severity: P1
Reported: 2026-08-04

### Feedback

"版本记录"弹窗左侧应是清晰的表格记录历史版本信息（时间、操作类型、预览链接、Diff、恢复此版本等），当前是卡片列表；右侧"历史预览"默认渲染最新版本内容，属于冗余，应改为点击后才生成。

### Evidence

- 用户反馈明确的表格字段期望。
- `webui/src/components/WikiVersionHistoryDialog.tsx` 原用 `<article class="pl-wiki-version-item">` 卡片列表渲染历史版本，非语义表格。
- `webui/src/pages/WikiEditor.tsx` 有一个 `useEffect`，在 `版本记录` 弹窗打开且版本列表加载完成后自动把 `selectedVersionId` 设为列表第一项，导致弹窗一打开就默认渲染最新版本的 Markdown 预览和 Diff。

### Expected

- 左侧"历史版本"改为语义化 `<table>`，列至少包含：时间、操作类型、版本、操作（查看 / 恢复此版本）。
- 右侧"历史预览"默认不加载任何历史版本内容，只有点击某一行的"查看"后才请求并渲染该版本的 Markdown 预览和 Diff。

### Browser Check

1. Open `/wiki?key=global/demo-superstore.md`，点击 `版本记录`。
2. Verify 左侧"历史版本"是一个 `<table>`，表头包含"时间""操作类型""版本""操作"。
3. Verify 弹窗刚打开时，右侧"历史预览"显示"选择一个历史版本查看 Markdown 预览和 Diff。"占位文案，没有自动加载任何版本内容。
4. 点击某一行的"查看"，verify 该版本的 Markdown 预览和 Diff 正确渲染。
5. 点击"恢复此版本"，verify 既有的恢复预检流程不受影响。

### Notes

Fixed by `webui/docs/74-wiki-workbench-secondary-feedback-fixes-spec.md` 对应工单：`webui/src/components/WikiVersionHistoryDialog.tsx` 把历史版本列表改为 `<table data-testid="wiki-version-table">`（`<tr data-testid="wiki-version-item-*">` 保留原有 `data-testid` 契约）；`webui/src/pages/WikiEditor.tsx` 删除自动选中第一个版本的 `useEffect`（`openVersionHistory` 原本就会把 `selectedVersionId` 重置为 `null`，天然形成懒加载）。Non-browser 验证通过：`npm test -- src/__tests__/wiki.test.tsx`（新增断言覆盖表格结构和默认懒加载，保留既有的点击查看 / 恢复流程断言）。本轮按约束不做浏览器验证。

## UX-WIKI-026: 编辑态「已保存」状态与设计风格脱节且不反映 dirty

Status: Fixed
Route: /wiki
Area: Wiki edit header status
Severity: P2
Reported: 2026-08-05

### Feedback

编辑态右上角「已保存」圆角胶囊信息有用，但与整体设计风格不统一；且修改正文后仍显示「已保存」（状态只跟 `mode`，不跟 dirty）。

### Evidence

- 2026-08-05 浏览器核查 `http://127.0.0.1:55176/wiki?key=global/test/demo-superstore.md` 编辑态：PageHeader badges 槽渲染 `.pl-wiki-header-status` pill（`border-radius: 9999px`），与下方「取消 / 保存并发布」脱节。
- 修改 textarea 后 CDP 仍读到 `data-status="loaded"` / 文案「已保存」。
- `WikiEditor.tsx` 原逻辑：`mode === "draft" ? "未保存草稿" : "已保存"`，`dirtyRef` 不驱动 UI。

### Expected

- 移除孤立右上胶囊。
- 状态并入主操作行：dirty 显示「有未保存修改」；干净的已加载文档不显示状态；草稿显示「未保存草稿」。

### Browser Check

1. Open 文档，点击 `编辑`，未改内容时不应出现「已保存」。
2. 修改正文后应出现「有未保存修改」，位于「取消」旁。
3. 确认保存或取消后状态消失或回到阅读态。

### Notes

Fixed by Spec 79 / `wo-202608-11`：`isDirty` state + `markDirty`/`markClean`；状态移入 `wiki-header-actions`。Non-browser 验证见工单。本轮不做浏览器验证。

## UX-WIKI-027: 渲染预览 grid 拉伸导致大面积留白

Status: Fixed
Route: /wiki
Area: Wiki edit render preview
Severity: P1
Reported: 2026-08-05

### Feedback

「渲染预览」区域布局混乱，内容不是自上而下排布；标题与正文之间有大块空白。

### Evidence

- 2026-08-05 CDP：`.pl-wiki-edit-preview` 的 `gridTemplateRows ≈ 394px / 506px`，header 高度约 400px；标题因 `items-center` 垂直居中。
- 同类根因见已修的 `UX-WIKI-006`（文档库卡片被 grid 拉高）。

### Expected

预览标题置顶，正文紧随其后；禁止 auto 行被均分拉伸。

### Browser Check

1. Open 编辑态，verify「渲染预览」标题紧贴面板顶部，正文标题紧随其后，无大块空白。

### Notes

Fixed by Spec 79：编辑 grid 标题行外提 + `.pl-wiki-edit-preview { content-start }`。本轮不做浏览器验证。

## UX-WIKI-028: 目录 / 正文 Markdown / 渲染预览 三标题水平错位

Status: Fixed
Route: /wiki
Area: Wiki edit column headers
Severity: P2
Reported: 2026-08-05

### Feedback

三个标题视觉上像平级，应在同一水平线，但竖直错位严重。

### Evidence

- 测量：`目录` top≈143、`正文 Markdown`≈195（Δ52）、`渲染预览`≈365（再 Δ170，含预览拉伸）。

### Expected

编辑态三标题 `getBoundingClientRect().top` 差值 ≤ 4px；预览长 hint 缩短以免折行破坏基线。

### Browser Check

1. Open 编辑态，verify 三标题视觉同基线。

### Notes

Fixed by Spec 79：共享标题 grid 行 + 编辑态侧栏标题字号/行高对齐。本轮不做浏览器验证。

## UX-WIKI-029: Markdown 插入工具栏与粘贴优先心智冲突

Status: Fixed
Route: /wiki
Area: Wiki edit Markdown source
Severity: P2
Reported: 2026-08-05

### Feedback

「正文 Markdown」上方的 `B I </> { } H ▦ 🔗` 工具栏不需要；应鼓励本地 MD 工具编写后粘贴。

### Evidence

- 编辑态可见 `wiki-markdown-toolbar`；`WikiEditView` 渲染 `MarkdownToolbar`。

### Expected

移除工具栏；保留粘贴导向与 `⌘/Ctrl+S` 保存预检提示。

### Browser Check

1. Open 编辑态，verify 无插入工具栏；可见粘贴导向文案。

### Notes

Fixed by Spec 79：删除 `MarkdownToolbar.tsx` 与相关 CSS；hint 改为「粘贴本地 Markdown；⌘/Ctrl+S 打开保存预检」。本轮不做浏览器验证。

## UX-WIKI-030: 「保存并发布」文案暗示不存在的发布阶段

Status: Fixed
Route: /wiki
Area: Wiki edit save entry
Severity: P2
Reported: 2026-08-05

### Feedback

用户询问保存与发布是否应分开以便先看 Diff 再发布。现状只有「保存并发布」→「保存预检」→「保存」；无服务端草稿 / 发布闸门，写入即生效。硬拆两阶段会引入假草稿。

### Evidence

- Header 主按钮「保存并发布」；预检确认按钮为「保存」；Diff 已在保存预检中。

### Expected

- 不拆分保存/发布产品动作。
- 主按钮改为「保存预检」；description 去掉「保存并发布」措辞。

### Browser Check

1. Open 编辑态，verify 主按钮为「保存预检」，无「保存并发布」。
2. 点击后仍打开保存预检（Diff / 校验 / 确认保存）。

### Notes

Fixed by Spec 79：文案收敛为「保存预检」，不引入 draft/publish。本轮不做浏览器验证。

## UX-WIKI-031: 版本记录弹窗列表被侧栏预览挤窄、列名偏技术

Status: Fixed
Route: /wiki
Area: Wiki version history dialog
Severity: P1
Reported: 2026-08-05

### Feedback

「历史版本」才是核心，但时间 / 操作类型 / 版本 / 操作排列拥挤；字段名缺少业务含义，版本列暴露长 `versionId`。

### Evidence

- Screenshot: ../assets/wiki/UX-WIKI-031-035-before.png
- Reference: ../assets/wiki/UX-WIKI-031-035-reference-tableau.png
- Browser measure (2026-08-05): dialog 1180px；list ~437px；detail ~681px；操作列 ~142px。

### Expected

弹窗默认全宽历史版本表；列：`版本`（修订 N）、`变更说明`、`时间`、`操作`；主列不暴露原始 `versionId`。

### Browser Check

1. Open `/wiki?key=...` → `版本记录`。
2. Verify 无常驻右侧「历史预览」空栏；表全宽。
3. Verify 表头为版本 / 变更说明 / 时间 / 操作；版本列为「修订 N」。

### Notes

Fixed by Spec 80 / `wo-202608-12`。本轮不做浏览器验证；状态止于 `Fixed`。

## UX-WIKI-032: 操作类型文案过于技术

Status: Fixed
Route: /wiki
Area: Wiki version history dialog
Severity: P2
Reported: 2026-08-05

### Feedback

「操作类型」值如「编辑保存」偏技术，缺少业务含义。

### Evidence

- Screenshot: ../assets/wiki/UX-WIKI-031-035-before.png
- Code: `OPERATION_LABELS.edit_save = "编辑保存"`（修复前）。

### Expected

列名改为「变更说明」；`edit_save` →「在线编辑」，`move` →「移动到目录」，`create` →「新建文档」等（见 Spec 80 §5）。

### Browser Check

1. Open 版本记录，verify 变更说明为业务文案，无「编辑保存」主标签。

### Notes

Fixed by Spec 80。本轮不做浏览器验证。

## UX-WIKI-033: 查看与恢复此版本被挤成上下布局

Status: Fixed
Route: /wiki
Area: Wiki version history dialog actions
Severity: P2
Reported: 2026-08-05

### Feedback

「操作」列「查看」「恢复此版本」因列宽不足纵向堆叠，应左右平级。

### Evidence

- Screenshot: ../assets/wiki/UX-WIKI-031-035-before.png
- DOM：两按钮同 `left`、不同 `top`；`.pl-wiki-version-row-actions` 原为 `flex-wrap`。

### Expected

非当前行操作按钮 `flex-nowrap` 左右排列；列表全宽后操作列足够容纳。

### Browser Check

1. Open 版本记录（≥2 个历史版本）。
2. Verify 非当前行「查看」「恢复此版本」左右平级。

### Notes

Fixed by Spec 80 CSS `flex-nowrap` + 去掉侧栏。本轮不做浏览器验证。

## UX-WIKI-034: 当前版本仍提供查看与恢复

Status: Fixed
Route: /wiki
Area: Wiki version history dialog current row
Severity: P2
Reported: 2026-08-05

### Feedback

最新快照（如 `20260805T…`）即当前正文对应版本，仍出现在列表且带「查看」「恢复此版本」；查看后 Diff 为「暂无可预览的变更」。

### Evidence

- Browser check 2026-08-05：最新行可查看；Diff 空。

### Expected

最新行标记「修订 N（当前）」；操作列不提供查看 / 恢复（可显示静态「当前」）。

### Browser Check

1. Open 版本记录。
2. Verify 第一行含「当前」且无查看 / 恢复按钮。
3. Verify 更早行仍可查看 / 恢复。

### Notes

Fixed by Spec 80（`index === 0` 为当前）。本轮不做浏览器验证。

## UX-WIKI-035: 历史预览侧栏默认占位且过小

Status: Fixed
Route: /wiki
Area: Wiki version history dialog detail
Severity: P1
Reported: 2026-08-05

### Feedback

「历史预览」建议默认取消；点「查看」后再看全文与 Diff。侧栏区域过小不利于阅读。

### Evidence

- Screenshot: ../assets/wiki/UX-WIKI-031-035-before.png
- 未选中时右侧大块占位；选中后预览高度约 158px。

### Expected

默认无侧栏；点「查看」进入同弹窗全宽「版本详情」（Markdown + Diff），可「返回版本列表」。本轮不要求独立 URL。

### Browser Check

1. Open 版本记录 → 无侧栏占位。
2. Click 非当前行「查看」→ 全宽详情含预览与 Diff。
3. Click「返回版本列表」→ 回到表。

### Notes

Fixed by Spec 80。本轮不做浏览器验证。URL deep-link 为后续候选项。

## UX-WIKI-038: 版本记录表未使用 pl-data-grid 基线

Status: Fixed
Route: /wiki
Area: Wiki version history table
Severity: P2
Reported: 2026-08-05

### Feedback

「历史版本」作为表格，应遵从本项目表格规范（`pl-data-grid`），除非有特殊场景可申诉。

### Evidence

- Screenshot: ../assets/wiki/UX-WIKI-038-040-before.png
- Spec 80 落地后表仅 `pl-wiki-version-table`，另起 typography/padding 基线。
- 规范：`webui/docs/design-system/11-components-data-grid.md` §3。

### Expected

`<table class="pl-data-grid pl-wiki-version-table">`；业务类不得重写全套网格基线。

### Browser Check

1. Open 版本记录。
2. Verify 表具备 `pl-data-grid` 视觉（表头 bg/字重/密度与其它数据表一致）。

### Notes

Fixed by Spec 83 / `wo-202608-15`。本轮不做浏览器验证。

## UX-WIKI-039: 当前行操作列「当前」与时间列不连贯

Status: Fixed
Route: /wiki
Area: Wiki version history current row
Severity: P3
Reported: 2026-08-05

### Feedback

「修订 2（当前）」行的操作列「当前」与时间列横向视觉不连贯（字号更小、冗余）。

### Evidence

- Screenshot: ../assets/wiki/UX-WIKI-038-040-before.png

### Expected

当前行操作列留空；身份仅由版本列「修订 N（当前）」表达。

### Browser Check

1. Open 版本记录。
2. Verify 第一行操作列为空，无「当前」hint。

### Notes

Fixed by Spec 83。本轮不做浏览器验证。修订 Spec 80 §6.3。

## UX-WIKI-040: 查看/恢复按钮未与列、行对齐

Status: Fixed
Route: /wiki
Area: Wiki version history action column
Severity: P2
Reported: 2026-08-05

### Feedback

「查看」「恢复此版本」既未与「操作」列表头左缘对齐，也未与同行文字垂直对齐；行底边出现错阶。

### Evidence

- Screenshot: ../assets/wiki/UX-WIKI-038-040-before.png
- 根因：`display:flex` 直接作用在 `<td>` 上。

### Expected

操作按钮在 `td` 内层 `inline-flex` 容器；`td` 保持 table-cell + middle；与表头左缘及同行文本对齐；同行底边共线。

### Browser Check

1. Open 版本记录（≥2 版）。
2. Verify 非当前行两按钮左右平齐、与文字垂直居中、操作列左缘对齐；行分隔线无错阶。

### Notes

Fixed by Spec 83。本轮不做浏览器验证。

## UX-WIKI-036: 阅读态标题与正文被 grid 拉伸到面板中部

Status: Fixed
Route: /wiki
Area: Wiki read view layout
Severity: P1
Reported: 2026-08-05

### Feedback

打开已加载文档（如 `global/demo-superstore.md`）后，标题与正文没有从卡片左上角起排；正文出现在面板正中间，中间有大块空白。

### Evidence

- 2026-08-05 浏览器核查：`.pl-wiki-read-view` 的 `gridTemplateRows ≈ 438px / 484px`；标题区高度约 438px，正文 top≈594。
- 同类根因：`UX-WIKI-006`（文档库）、`UX-WIKI-027`（编辑预览）。主题：`css grid track stretch`。

### Expected

阅读卡片使用 `content-start`，标题紧贴左上，正文紧随标题，无大块垂直留白。

### Browser Check

1. Open `/wiki?key=global/demo-superstore.md`（或任意短正文文档）。
2. Verify 标题与正文自卡片顶部起排，中间无大块空白。

### Notes

Fixed by Spec 81 / `wo-202608-13`：`.pl-wiki-read-view` / `.pl-wiki-read-layout` 增加 `content-start`。Non-browser 验证见工单。本轮不做浏览器验证。

## UX-WIKI-037: 阅读态 Header primary 错位（上传覆盖高亮在倒数第 2）

Status: Fixed
Route: /wiki
Area: Wiki read header actions
Severity: P2
Reported: 2026-08-05

### Feedback

五个按钮顺序为：下载 → 移动 → 版本 → **上传覆盖（黑底 primary）** → 编辑。主高亮落在倒数第 2，不符合「主操作在首或末」惯例；亦违反 Spec 36「阅读态 primary = 编辑」。

### Evidence

- 2026-08-05 CDP：`wiki-upload-replace-button` 带 `pl-btn--primary`，`wiki-edit-button` 为 ghost。
- 主题：`button hierarchy consistency`。

### Expected

顺序保持：下载 / 移动 / 版本 / 上传覆盖 / **编辑**；唯一 primary 为末位「编辑」；「上传覆盖」为 ghost。

### Browser Check

1. Open 已加载文档阅读态。
2. Verify 仅「编辑」为 primary 且位于最右；「上传覆盖」为 ghost。

### Notes

Fixed by Spec 81 / `wo-202608-13`：对调 primary/ghost。本轮不做浏览器验证。

## UX-WIKI-041: 点击目录不能驱动右栏文档列表

Status: Fixed
Route: /wiki
Area: Wiki explorer directory selection
Severity: P1
Reported: 2026-08-05

### Feedback

目录树只能展开/收起，右栏始终是全库扁平列表（或空库提示），无法像 Attu Explorer 那样「选中目录 → 右栏只看该目录文档」。

### Evidence

- 2026-08-05 浏览器核查：`WikiTree` 目录行无 selection；`WikiLibraryHome` 渲染全部 `pages`。
- 主题：`explorer panel selection ia`。

### Expected

点击目录写入 `?dir=`；右栏仅列出该前缀下 Markdown；打开文档用 `?key=`。

### Browser Check

1. Open `/wiki` → 见选择提示。
2. Click `global` → URL 含 `dir=global`，右栏仅 global 下文档。
3. Click 文档 → URL 含 `key=`，进入阅读态。
4. 本轮不做浏览器验证；待复核。

### Notes

Fixed by Spec 105 / `wo-202608-38`。Non-browser：`wiki.test.tsx`、`lint:terminology`、`build`。

## UX-WIKI-042: 目录区与 MD 区缺少面板分割

Status: Fixed
Route: /wiki
Area: Wiki workbench layout zoning
Severity: P2
Reported: 2026-08-05

### Feedback

中栏目录与右栏 MD 同白底，仅靠空白间距，没有 Attu 式竖分割 / 浅底面板。

### Evidence

- 2026-08-05 CDP：sidebar/main `backgroundColor` 透明、`border` 0、`boxShadow` none。

### Expected

中栏实体化（浅底 + border）；主区与中栏有清晰竖分割。

### Browser Check

1. Open `/wiki`，确认中栏有浅底边框、主区左边框分割。
2. 本轮不做浏览器验证；待复核。

### Notes

Fixed by Spec 105：`.pl-wiki-sidebar` / `.pl-wiki-main` CSS。主题：`explorer panel selection ia`。

## UX-WIKI-043: 目录树层级字号过弱

Status: Fixed
Route: /wiki
Area: WikiTree typography
Severity: P2
Reported: 2026-08-05

### Feedback

`global` 及子目录统一 `12px` muted，不像主导航目录。

### Evidence

- 2026-08-05 CDP：`.pl-wiki-tree-group-toggle` `fontSize: 12px`、`color: rgb(107,114,128)`。

### Expected

目录标签至少 `text-sm` + 默认前景色；选中行高亮。

### Browser Check

1. Open `/wiki`，确认目录行字号/字重明显高于旧 muted xs。
2. 选中目录有 active 背景。
3. 本轮不做浏览器验证；待复核。

### Notes

Fixed by Spec 105：toggle `text-sm` + `--active`。主题：`explorer panel selection ia`。

## UX-WIKI-044: 缺少编辑/重命名目录名称入口

Status: Fixed
Route: /wiki
Area: Wiki directory rename
Severity: P2
Reported: 2026-08-05

### Feedback

目录 `...` 菜单只有新建子目录 / 新建文档 / 删除目录，没有重命名目录。

### Evidence

- 2026-08-05 菜单三项确认；Spec 58 / M51 / M56 将目录重命名列为非目标；无 rename API。
- 2026-08-06 再次核实：`global` / `m56-msbye4tr-top` 等目录 `...` 仍无「重命名目录」；现场残留 `ux-wiki-007-msbpd1qu`、`m56-msbye4tr-top` 等测试目录名无法在 UI 内清理。

### Expected

独立 Spec 提供重命名目录（含路径下文档/空目录资源迁移与冲突预检）；菜单入口放在目录 `...`（Attu 资源旁操作模式）。

### Browser Check

1. Open 目录操作菜单 → 可见「重命名目录」。
2. 同父级改名成功；`?dir=` / 文档 key 前缀跟随；冲突预检阻断。
3. 本轮按约束不做浏览器验证；Vitest / lint / build 通过后升 Fixed，浏览器复核另议。

### Notes

Fixed by Spec 109 / `wo-202608-42`：`POST /api/wiki/directories/rename(/preview)`、`WikiRenameDirectoryDialog`、树菜单「重命名目录」。Non-browser 验证：`wiki.test.ts` / `wiki.test.tsx`、`lint:terminology`、`build`。

## UX-WIKI-045: 缺少删除 Markdown 文档入口

Status: Fixed
Route: /wiki
Area: Wiki document delete
Severity: P2
Reported: 2026-08-06

### Feedback

已打开的 Markdown 文档操作区没有删除入口；只能删空目录或移动/覆盖，无法清理误传或测试残留文档。

### Evidence

- 2026-08-06 代码核实：阅读态 Header 为下载 / 移动 / 版本记录 / 上传覆盖 / 编辑；无「删除文档」。
- 无 `DELETE /api/wiki/:key`；Spec 58 将批量/递归删除列为非目标，单文档删除此前未产品化。

### Expected

阅读态文档操作区提供「删除文档」；确认对话框展示 `wiki/<key>`；确认后硬删除文件并清理该 key 版本历史；成功后离开文档页。

### Browser Check

1. Open 已保存文档 → Header 可见「删除文档」（ghost），「编辑」仍为唯一 primary。
2. 确认对话框展示目标路径；取消不删；确认后文档消失且 URL 离开该 key。
3. 本轮按约束不做浏览器验证；Vitest / lint / build 通过后升 Fixed，浏览器复核另议。

### Notes

Fixed by Spec 118 / `wo-202608-51`：`DELETE /api/wiki/:key`、`WikiDeleteDocumentDialog`、Header「删除文档」。Non-browser 验证：`wiki.test.ts` / `wiki.test.tsx`、`lint:terminology`、`build`。

## UX-WIKI-046: 目录不能列出同级文档，空阅读区过大

Status: Open
Route: /wiki
Feedback: 2026-10-30 走查。目录树不列出同级文档，右侧空阅读区过高，路径重复目录名。全部文档显示无人可见，但没有说明影响。
Expected: 目录能看到同级文档。空阅读区留在面板内，并写出下一步。可见性状态能解释影响。
Browser Check: 发版走查打开 `/wiki` 目录，不创建文档。对照 UX-R05、UX-R06、UX-R08。

## UX-WIKI-047: 打开文档时先闪回目录并弹出无关提示

Status: Verified
Route: /wiki
Feedback: 2026-10-30 走查。打开一篇文档时先看到目录，并提示「切换目录已清空批量选择」。
Expected: 打开文档直接进入阅读区。没有批量选择时不出现这条提示。
Browser Check: 发版走查打开已有文档。不新建、不删除。

**2026-12-27 定点复核**　本轮从首页直接选择目录，没有勾选或启动批量操作，也出现了[已清空批量选择](../assets/wiki/UX-WIKI-047-directory.png)的提示。未测旧记录中的闪回。仍为 Open，详见[排查记录](../../reviews/2026-12-27-v045-ui-interaction-audit.md)。

**2026-12-27 复测**　已修复并通过[前台浏览器复核](../../qa/uat/suites/req0214-ui-interactions/runs/2026-12-27-nine-pages/report.md)。

## UX-WIKI-048 · 切换文档读取失败后，乙的编辑器仍显示甲的内容

Status: Verified
Route: `/wiki`
Reported: 2026-12-27 · REQ-0214 交互排查 · `282c0aefb`

Feedback: 浏览器使用两篇合成文档。先读甲，经目录打开乙，仅让乙正文连续四次返回 500。左侧与地址已选乙，阅读区和编辑器仍是甲。浏览器捕获指向乙的自动预检，正文标识来自甲。预检在浏览器内拦截，未提交实际保存。单独直达既有文档读取失败时还会出现空草稿引导。

Expected: 文档键、已加载版本和正文一致后才提供依赖正文的动作。切换时隔离上篇缓冲区和迟到响应，失败时可重试或返回，不能误当新草稿。保留离开未保存文档时的确认。

Browser Check: 甲 → 目录 → 乙，分别测正常、延迟、失败、重试和快速切换。核对阅读、编辑、预检请求目标与正文。另测首次直达、真正新建及未保存草稿的取消返回。

Evidence: [正常乙](../assets/wiki/UX-WIKI-048-control.png) · [乙失败后仍显示甲](../assets/wiki/UX-WIKI-048-read.png) · [编辑框](../assets/wiki/UX-WIKI-048-edit.png) · [直达失败](../assets/wiki/UX-WIKI-048-direct.png) · [复现条件及计时](../../reviews/2026-12-27-v045-ui-interaction-audit.md)

**2026-12-27 复测**　已修复并通过[前台浏览器复核](../../qa/uat/suites/req0214-ui-interactions/runs/2026-12-27-nine-pages/report.md)。

## UX-WIKI-049 · 目录读取失败或筛选无匹配时断言目录为空

Status: Verified
Route: `/wiki`
Reported: 2026-12-27 · REQ-0214 交互排查 · `282c0aefb`

Feedback: 目录清单读取失败时显示 0 篇。另一未替换响应的对照中，目录有 1 篇，选择「无人可见」后仍显示「此目录还没有 Markdown 文档」。

Expected: 获取失败时说明未知并可重试。筛选无匹配时保留目录总数并可清除筛选。仅在成功读取空目录时提示尚无文档。

Browser Check: 对照读取失败、真实空目录、筛选零匹配和清除筛选恢复。确认筛选不改变目录或权限。

Evidence: [读取失败](../assets/wiki/UX-WIKI-049-list.png) · [筛选无匹配](../assets/wiki/UX-WIKI-049-filter.png) · [复现条件及计时](../../reviews/2026-12-27-v045-ui-interaction-audit.md)

**2026-12-27 复测**　已修复并通过[前台浏览器复核](../../qa/uat/suites/req0214-ui-interactions/runs/2026-12-27-nine-pages/report.md)。

## UX-WIKI-050 · 新建文档和目录浮层被遮罩挡住

Status: Verified
Route: `/wiki`
Reported: 2026-12-27 · REQ-0214 · 新建草稿复测

Feedback: 输入文件名后，正常点击「创建草稿」被遮罩截获。新建文档和新建目录共用的内容层为 50，遮罩已使用值为 60 的弹窗层级。

Expected: 两个浮层的正文和按钮均可正常点击，底层页面仍由遮罩隔离。

Browser Check: 鼠标点击新建文档、转到新建目录并取消，重新打开文档窗口，创建本地草稿，编辑后取消离开。核对确认框仍可操作。

Evidence: [首次阻断](../assets/wiki/UX-WIKI-050.png)

**2026-12-27 复测**　已修复并通过[前台浏览器复核](../../qa/uat/suites/req0214-ui-interactions/runs/2026-12-27-nine-pages/report.md)。
