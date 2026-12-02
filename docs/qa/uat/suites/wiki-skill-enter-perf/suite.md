# UAT-SUITE-WIKI-SKILL-ENTER-PERF 业务 Wiki／业务 Skill 进入性能

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-WIKI-SKILL-ENTER-PERF |
| 文档类型 | Test Report |
| 版本 | v1.0（定稿） |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Composer |
| Suite ID | `UAT-SUITE-WIKI-SKILL-ENTER-PERF` |
| 总账 | REQ-0160 |
| 关联 | [Spec](../../../../specs/lucy-20261202-wiki-skill-enter-perf-spec.md) v1.0 · [Plan](../../../../plans/lucy-20261202-wiki-skill-enter-perf-plan.md) v1.0 |
| 环境 | 本机 Docker **规模档**（`uat:scale-baseline` 退出 0），且 **Wiki≥300、Skill≥100**。真实前台 Chrome 1920×1080。浏览器耗时与接口耗时分列。**两页联合取证**（`/wiki`＋`/skills`）。WSE-11 含已授权 MCP 问数＋可见 Wiki／Skill 读。WSE-02／04 若走「未发请求」须 Network 导出／录屏。lean／删资产冒充变快不得 PASS |
| 测试台 | [INDEX](../../INDEX.md) |
| 结果 | **PASS**（[2026-12-02-cursor-wse-r1](runs/2026-12-02-cursor-wse-r1.md)：规模档 Wiki 502／Skill 127；真实前台 Playwright 1920×1080；WSE-01–11 全绿；`gitSha=367827b8`／dirty。开发台仍 **S3**。≠ 功能合同收口；≠ 可上线） |

## 判定

- 任一页暖进入 wall p50＞800ms，或暖路径仍每次全量打满数百分至数千毫秒 → 失败。
- 只验 API、不在前台确认两页 primaryReady → 不得通过。
- 规模档未达标或 Wiki＜300／Skill＜100 却主张 PASS → BLOCKED／作废。
- 只测 Wiki 或只测 Skill → 不得主张本套件通过。
- WSE-02／WSE-04 走「未发请求」却无 Network 导出／录屏 → 失败。
- WSE-07 无单扫机证（调用次数＝1）→ 失败。
- 并发压测后 health 掉线 → 失败（WSE-10）。
- 登记不等于执行。

## primaryReady

**Skill：**

- 页头含「业务 Skill」；且
- `[data-testid=skills-page]` 可见；且
- `[data-testid=skills-workbench]` 可见，或合法空／错已展示；且
- 主区不是 loading-only。

**Wiki：**

- 页头／导航体现「业务 Wiki」；且
- `[data-testid=wiki-layout]`、`[data-testid=wiki-sidebar]` 与 `[data-testid=wiki-body]` 可见，目录树或文档列表主区可读（含合法空态）；且
- 主区不是 loading-only。

## 必做用例

| 用例 | 对应 | 所需证据 |
|---|---|---|
| WSE-01 | SC-01 | 规模档：staleTime 内离开再进 `/skills` ≥5 次；至 Skill primaryReady wall p50≤800ms |
| WSE-02 | SC-02 | **二选一且须留证**：(A) 测量窗口 Network **0 条** URL 含 `/api/skills`；或 (B) 上述每条 ≤300ms。口头／CR 不算 |
| WSE-03 | SC-03 | staleTime 内离开再进 `/wiki` ≥5 次；至 Wiki primaryReady wall p50≤800ms |
| WSE-04 | SC-04 | **二选一且须留证**：(A) 精确 `/api/wiki`（无子路径）**0 条**；或 (B) 每条 ≤300ms |
| WSE-05 | SC-05 | 强制 miss：`/api/skills?includeContent=false` p50≤2000ms（≥5）；浏览器 Skill primaryReady p50≤2500ms |
| WSE-06 | SC-06 | 强制 miss：`/api/wiki` p50≤2000ms（≥5）；浏览器 Wiki primaryReady p50≤2500ms |
| WSE-07 | SC-07 | 单次 `GET /api/wiki`：`readWikiSummaries`（或等价全量扫）调用次数＝1 的机证（单测／探针日志） |
| WSE-08 | SC-08 | 配置或代码可复查：服务端列表缓存 TTL≤60s（Skill 默认 60s）；前端两页 `staleTime≥60s` 且为有限值、非 `Infinity` |
| WSE-09 | SC-09 | Wiki 正文／上传／单条或批量 ACL 变更，或 Skill 保存／新建成功后再进列表可见新内容／新条目（或超窗自动刷新） |
| WSE-10 | SC-10 | 未命中缓存时同进程并发 5×`/api/wiki`＋5×`/api/skills?includeContent=false`；随后 health×3＝200 且容器 healthy |
| WSE-11 | SC-11 | 一次已授权问数成功；一次可见 Wiki 或 Skill MCP 读成功；导航两入口仍可达 |

## 跑次

| 跑次 | 判定 | 说明 |
|---|---|---|
| [2026-12-02-cursor-wse-r1](runs/2026-12-02-cursor-wse-r1.md) | **PASS** | 规模档；浏览器＋API 分列；WSE-01–11 全绿；证据目录 `runs/20261202-wse-r1/` |
