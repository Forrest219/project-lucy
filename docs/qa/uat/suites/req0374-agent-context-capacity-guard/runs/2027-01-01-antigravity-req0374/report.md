# UAT 跑次报告 · REQ-0374 Agent 上下文容量基线与导入门禁（第一期）

- 跑次时间：2027-01-01（Asia/Shanghai）
- 目标版本：`v0.46.0`（第一期）
- 候选提交：`4b583cec1`（`feat/req0374-agent-context-capacity-guard`，worktree 含 REQ-0374 全部改动）
- 容器镜像：`project-lucy:lucy-uat-374`（`sha256:2e978643a34b18b407407bda330a376c0c84949b8d4231ff998219bc093ef199`，`linux/arm64`，`productVersion=0.46.0`，`bundledKtxVersion=0.16.0`）
- 夹具与环境：隔离 Docker `lean`（`deploy/compose/docker-compose.demo.yml`，项目名 `lucy-uat-374`，端口 `55374`/`57874`/`53374`）+ 本机 3 组主流 Agent 隔离栈实测 + 真实前台 Google Chrome（`headless: false`，`1440×900`）
- 判定：**PASS**（UAT-374-01～UAT-374-11 全部 PASS；功能合同已收口；**≠ 可上线**）

## 逐用例结果汇总

| 用例 | 合同 | 证据等级 | 判定 | 核心实测数据 |
|---|---|---|---|---|
| UAT-374-01 | SC-01 | 单测 + 真实 `tiktoken` 双分词器留出集（每组 300 份） | **PASS** | `context-capacity.test.ts` 9/9 PASS；真实 `o200k_base` 下 `divisor=3` 在中文 Wiki（300/300，中位 1.119）、语义 YAML（300/300，中位 1.267）、英文 Skill（300/300，中位 1.502）100% 不低估；实测 `DeepSeek-Flash` 实流增量验证中文约 3.89 B/tok（中位比 1.30）；历史 `cl100k_base` 中文单字拆 2 token 差异已如实记录 |
| UAT-374-02 | SC-02 | 桩 Agent 空跑单测 | **PASS** | `probe-and-derive.test.mjs` 4/4 PASS；验证三层记录、固定种子可复现、仅 `projection_loss` 排除补样（每桶 ≤ 6 次尝试）、`lucy_truncation` 与缺证计失败 |
| UAT-374-03 | SC-03 | 纯函数 10 例精确单测 | **PASS** | `context-capacity.test.ts` SC-03 全部 10 例精确数值断言全绿（含 `5.5k` 二分、非单调、`below_floor` 优先、缺测与删最差组合拒绝） |
| UAT-374-04 | SC-04 | 本机 3 组真实 Agent 1,215 次会话采集 + CI 门禁 | **PASS** | 覆盖 `claude-deepseek`（405 次）、`codex-gpt`（405 次）、`kimi-k32`（405 次），共 81 个单元格（含全局二分 `22.5k`）。推导结果 **`recommendTokens = 4000`**（`binding = budget`，`decidedBy = ["claude-deepseek"]`，纯召回下界 `16000`）。报告落库 [2027-01-01-req0374-capacity-probe.json](../../../../../../reviews/2027-01-01-req0374-capacity-probe.json) / [Markdown 摘要](../../../../../../reviews/2027-01-01-req0374-capacity-probe.md)；`npm run lint:capacity` 零告警重推一致；7 类变异与配置篡改负例 3/3 PASS |
| UAT-374-05 | SC-05 | Docker `lean` 实栈 HTTP + 服务单测 | **PASS** | Skill 四入口实测：`advise`（`estTokens=4700 > 4000`）、frontmatter 跨阈值（`estTokens=4040`）、未超限 `ok`（`71`）、缺版本 `428`、陈旧版本 `409`、预览/保存顶层 `capacity` 逐字段一致（预览 20.6ms / 保存 35.4ms） |
| UAT-374-06 | SC-06 | Docker `lean` 实栈 HTTP + 服务单测 | **PASS** | Wiki 四入口实测：上传预览/提交与 `PUT` `dryRun`/保存 `data.capacity` 逐字段一致（`estTokens=4843/4850`，API 2.4–16.5ms）；> 1 MiB JSON 实返 `413 FST_ERR_CTP_BODY_TOO_LARGE`；服务层单测验 > 1 MiB 返 `400 WIKI_MARKDOWN_TOO_LARGE`；陈旧版本 `409` 不写入 |
| UAT-374-07 | SC-07 | Docker `lean` 实栈 HTTP + 8 覆盖层维护包 | **PASS** | 单表编辑 `noChanges: true` 返 `reason: "no_changes"`；超限编辑/追加预览与保存一致；基于真实导出基线的 `lucy-ops` 8 表维护包：`no_change` 返 `reason: "no_changes"`；8 超限包实测 `totalExceeded: 8`、前 5 降序精确且不含只读 `_schema/` 依赖；`validate` / `plans/:id` / `publish` 全部带 `data.capacity` 并发布成功 |
| UAT-374-08 | SC-08 | Docker `lean` 实栈 + 单测 | **PASS** | 覆盖 Skill、Wiki、单表编辑/追加、维护包全部入口：同 `contentSha256` 与 `configVersion` 时预览与保存 `capacity` 全字段相等；配置版本切换测试通过 |
| UAT-374-09 | SC-09 | 真实前台 Google Chrome（`1440×900`，`consoleErrors = 0`） | **PASS** | 见下方四路由分列计时与截图证据；未超限零提示，超限行内提示可见且主保存按钮正常；`/catalog` 整包 `no_change` 不跳转，8 超限包跳转 `/publish/workbench` 并持续展示前 5 列表 |
| UAT-374-10 | SC-10 | CI 门禁 + 单测 + 隔离 Docker 纯 MCP + Claude Code 实测 | **PASS** | `lint:capacity` 零告警；7 类变异负例全拦截；`ops-probe-usage-and-routing.test.ts` 12/12 PASS；`capacity:check` 校验 `ops-questioning.md`（`2026 <= 4000`，退出码 0）；Claude Code 纯 MCP 拆后 F1–F5 5/5 PASS（1–2 次 `skill_get`，5.7–8.2s）；实栈验证作者角色经 `skill_get` 读 `asset-authoring`（含 `capacity-threshold:4000`），且 `lucy_ops_reader` 被隔离不可读 `asset-authoring` |
| UAT-374-11 | SC-11 | Docker `lean` 实栈纯 MCP（各读 30 次） | **PASS** | 存量超限 wiki（14,518 B，中位 7.6ms，p95 11.7ms）、skill（14,204 B，中位 13.8ms，p95 19.7ms）、semantic_yaml（6,033 B 投影输出，中位 94.4ms，p95 111.3ms）各读 30 次：错误 0、SHA-256 全程恒等、再保存成功带 `advise` |

## UAT-374-09 真实前台 Chrome（1440×900）分列计时与截图证据

- 浏览器：Google Chrome（`channel: "chrome"`, `headless: false`），视口 `1440×900`，登录耗时 `699ms`，控制台报错 `0`。

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 50 ms | 44 ms |

| 路由 | 首屏/进入耗时 | API 耗时（分列） | 浏览器提示可见耗时（分列） | 关键断言与截图 |
|---|---:|---:|---:|---|
| `/skills` | 868 ms | 42 ms（ok）/ 44 ms（advise） | 50 ms | 未超限 0 提示；超限展示 `4783 > 4000` 提示行；[01-skills-advise.png](../../../../../../reviews/req0374-browser-evidence/01-skills-advise.png) |
| `/wiki` | 1,008 ms | 46 ms（PUT dryRun） | 48 ms | 编辑超限文档保存预检展示 `4852 > 4000` 提示行；[02-wiki-advise.png](../../../../../../reviews/req0374-browser-evidence/02-wiki-advise.png) |
| `/catalog/:conn/:schema/:table` | 1,020 ms | 582 ms（PUT dryRun） | 591 ms | 单表编辑展示单行提示（无多文件列表）；[03-table-editor-advise.png](../../../../../../reviews/req0374-browser-evidence/03-table-editor-advise.png) |
| `/catalog` → `/publish/workbench` | 964 ms（`/catalog`） | 100 ms（`no_change`）/ 7,723 ms（8 超限包 `validate`） | 8,031 ms（含跳转与工作台提示渲染） | `no_change` 包停留 `/catalog` 不跳转；8 超限包跳转工作台并持续展示前 5 列表；[04-publish-workbench-advise.png](../../../../../../reviews/req0374-browser-evidence/04-publish-workbench-advise.png) |

## 局部 MCP 计时对照（`mip local`）

| 计时项 | 场景 | 对照耗时 | 候选耗时 |
|---|---|---|---|
| MCP 计时 | 存量超限 wiki 纯 MCP 30 次读取（`wiki_get`） | 4.5–7.6 ms | 7.6 ms |
| MCP 计时 | 存量超限 skill 纯 MCP 30 次读取（`skill_get`） | 4.8–13.8 ms | 13.8 ms |
| MCP 计时 | 存量超限语义 YAML 纯 MCP 30 次读取（`data_schema_get`） | 94.4–112.1 ms | 94.4 ms |

## 清场记录

- 测试结束后已执行 `docker compose -f deploy/compose/docker-compose.demo.yml -p lucy-uat-374 down`（容器 `lucy-uat-374-lucy-1`、`lucy-uat-374-lucy-data-init-1` 及网络 `lucy-uat-374_default` 已移除，具名卷 `lucy-uat-374_lucy-demo-data` 按规范保留）。
