# UAT-SUITE-WIKI-SKILL-ENTER-PERF — 2026-12-02 cursor wse-r1

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-WIKI-SKILL-ENTER-PERF 跑次 wse-r1 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Composer |
| Suite | `UAT-SUITE-WIKI-SKILL-ENTER-PERF`（REQ-0160） |
| 跑次 | `2026-12-02-cursor-wse-r1` |
| 环境 | 本机 Docker demo **scale**（Wiki **502**≥300、Skill **127**≥100）。WebUI `http://127.0.0.1:55176`；MCP Proxy `http://127.0.0.1:57881`。真实前台 Chrome 1920×1080（Playwright Chromium，viewport 1920×1080） |
| 指纹 | 容器 `gitSha=367827b86aa8…` `gitDirty=true`；`/api/health` 200（status `degraded`，既有 UAT 策略态，非本条阻塞）；容器 `(healthy)` |
| 强制 miss | Skill：create→DELETE body `expected_version`（写路径末尾 `invalidateSkillsCache`，不经 reload 预热）；Wiki：PUT 同文 `dryRun:false`（触发 `invalidateWikiSummariesCache`） |
| 套件总判 | **PASS**（WSE-01–11 全绿）。≠ 功能合同收口；≠ 可上线 |
| 执行方 | Cursor |
| 证据目录 | [20261202-wse-r1/](./20261202-wse-r1/)（`driver.mjs`／`observations.jsonl`／`report.json`／`wse-02`／`wse-04` Network JSON／截图／`wse-07-wiki-test-full.stdout.log`／`wse-08-code-anchors.txt`／`wse-10-concurrency.json`／`wse-11-mcp.json`） |

## 用例结果

| 用例 | 结果 | 证据／说明 |
|---|---|---|
| WSE-01 | **PASS** | staleTime 内离开 `/wiki` 再进 `/skills`×5；Skill primaryReady wall **p50=27ms**（27–28）。截图 `wse-01-warm-skill-*.png` |
| WSE-02 | **PASS** | 路径 **A**：5／5 次暖进入 **0 条** `GET /api/skills`（`wse-02-network-evidence.json`） |
| WSE-03 | **PASS** | staleTime 内离开 `/skills` 再进 `/wiki`×5；Wiki primaryReady wall **p50=24ms**（21–36）。截图 `wse-03-warm-wiki-*.png` |
| WSE-04 | **PASS** | 路径 **A**：5／5 次暖进入 **0 条** 精确 `GET /api/wiki`（`wse-04-network-evidence.json`） |
| WSE-05 | **PASS** | 强制 miss 后 `GET /api/skills?includeContent=false` **p50=77ms**（56–138）≤2000；浏览器 Skill primaryReady **p50=123ms**（110–247）≤2500。截图 `wse-05-cold-skill-*.png` |
| WSE-06 | **PASS** | 强制 miss 后 `GET /api/wiki` **p50=440ms**（372–1146）≤2000；浏览器 Wiki primaryReady **p50=639ms**（561–1255）≤2500。截图 `wse-06-cold-wiki-*.png` |
| WSE-07 | **PASS** | `webui/server/__tests__/wiki.test.ts` 全量 **48 passed**（含 `wiki summary plane cache (REQ-0160)`／`r2` 单扫＝1 探针）。日志 `wse-07-wiki-test-full.stdout.log` |
| WSE-08 | **PASS** | 代码锚点：Skill／Wiki 服务端 TTL `60_000`；前端两页 `staleTime: 60_000`；无 `Infinity`（`wse-08-code-anchors.txt`） |
| WSE-09 | **PASS** | API 新建 Skill `wse09-*` 后硬进列表可见；随后 DELETE 200 清理。截图 `wse-09-skill-list.png` |
| WSE-10 | **PASS** | 未命中缓存并发 5×`/api/wiki`＋5×`/api/skills?includeContent=false` 皆 200；随后 health×3=200；容器 `Up … (healthy)`（`wse-10-concurrency.json`） |
| WSE-11 | **PASS** | 导航 `/wiki`＋`/skills` 可达（`wse-11-nav.png`）；已授权 MCP（`lucy-demo-agent-token`）`lucy_catalog`／`wiki_search` 成功（`wse-11-mcp.json`，无 Bearer 明文） |

## 计时分列（摘要）

| 面 | 指标 | 值 |
|---|---|---|
| 浏览器暖 Skill（WSE-01） | wall→primaryReady p50 | 27ms |
| 暖网络 Skill（WSE-02 A） | `/api/skills` 请求数／进入 | 0（×5） |
| 浏览器暖 Wiki（WSE-03） | wall→primaryReady p50 | 24ms |
| 暖网络 Wiki（WSE-04 A） | `/api/wiki` 请求数／进入 | 0（×5） |
| 冷 API Skill（WSE-05） | miss 后 list p50 | 77ms |
| 冷浏览器 Skill（WSE-05） | primaryReady p50 | 123ms |
| 冷 API Wiki（WSE-06） | miss 后 list p50 | 440ms |
| 冷浏览器 Wiki（WSE-06） | primaryReady p50 | 639ms |

## 不可主张

- ≠ Spec 功能合同收口（S5）；开发台仍 **S3**
- ≠ 可上线
- 不得把 lean／缩资产冒充规模档通过

## WebUI 计时索引

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 123 ms | 77 ms |

WSE-05 冷 Skill 就绪和列表接口，均取 p50。
