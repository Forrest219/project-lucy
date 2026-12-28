# REQ-0326 v1.2 增量 UAT 报告

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0326 v1.2 增量 UAT 报告 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-28 |
| 撰写人 | KSXC |
| 委托人 | Zhang Xingchen |
| 基于材料 | 候选提交 `7a3691e675f5bee19ce1031d91cc2d3c77f8018a`（PR #284 合并提交）；v1.1 全量跑次 [2026-12-27-7f96155c1](../2026-12-27-7f96155c1/report.md)；本跑次 42 项主检查与 3 项补充断言；[机器结果](evidence.json) |
| 适用范围 | REQ-0326 v1.2 功能合同收口与 S5 推进；不构成上线、发布或客户环境取证 |
| 输出位置 | `docs/qa/uat/suites/req0326-help-center-major-upgrade/runs/2026-12-28-7a3691e67/report.md` |

**PASS（v1.2 增量复跑）**。本跑次在候选 `7a3691e675f5bee19ce1031d91cc2d3c77f8018a` 上复验 2026-12-28 UX-HELP-010..014 增量及关键回归；v1.1 全量跑次 `7f96155c1` 继续作为未变更路径的基线证据保留。本轮不主张上线或正式发布。

## 栈与环境

- 候选：Git `7a3691e675f5bee19ce1031d91cc2d3c77f8018a`（PR #284 合并提交），镜像 `project-lucy:req0326-s5`，镜像 ID `sha256:ab9eb90ea21729dfb74f27850f7256b6da294cc0bce7f11f77ecac6c1794b51e`，`linux/arm64`，构建渠道 `preview`。
- UAT 栈：隔离 Docker Compose `lean` 项目 `lucy-req0326-s5`，新卷 `lucy-req0326-s5_lucy-demo-data`；WebUI `127.0.0.1:55276`，MCP Proxy `127.0.0.1:57981/mcp`，MySQL `127.0.0.1:53406`。所有入口仅回环。
- 浏览器：真实前台 Chrome `159.0.8154.113`；主视口 `1440×900`，补充 `1280×800`，响应式检查 `1024×768` 与 `640×900`。
- 夹具：`lean`，MIP `exempt`（本条只改手册阅读、入口与检索展示，不改问询执行路径；纯 MCP 做成交与拒绝对照）。

## 计时证据

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 108 ms | 14.1 ms |
| 1280 门户 | 前台 | 87 ms | 7.6 ms |
| 主视口深链 | 前台 | 135 ms | 2.7 ms |
| 补充视口深链 | 前台 | 93 ms | 2 ms |

注：`WebUI 证据` 为 1440×900 下 `/help` 从导航至门户可操作；API 列为同窗 `GET /api/help/nav`。深链行 API 列为 `GET /api/help/pages/quick-start`，同窗另有 `nav` 3.8 ms（主视口）与 3.3 ms（1280 视口）。原始结果见 [evidence.json](evidence.json)。

## v1.2 增量与回归结果

- **UX-HELP-010**：`/help/troubleshooting` 与 `/help/tools` 均为 6 个水平分段 Tabs，`ArrowLeft` / `ArrowRight` / `Home` / `End` 键盘切换与 `aria-selected` 通过。
- **UX-HELP-011**：`/help/system-overview` 渲染 `lucy-architecture`、`mcp-query-flow` 两个声明式 SVG；`/help/access-governance` 渲染 `access-setup-order`；原始 `.md` 仍保留 `diagram:*` 围栏。[截图](1440x900-help-diagrams.png)
- **UX-HELP-012**：`/help`、`/help/quick-start`、`/help/troubleshooting` 页头均无「无需登录即可查看」与「更新时间」角标；页面不再出现「系统帮助」。
- **UX-HELP-013**：手册工具面含规范工具名与分类；`handbook-tool-surface` / `handbook-baseline` / `handbook-anchors` 与 UAT 均通过；跳转与 `tools/list` 结果一致。
- **UX-HELP-014 / 015**：1440/1280/1024/640 四档宽度均无文档级横向溢出；文章标题去重、目录缩进、代码块与表格排版正常；设计系统 `21-patterns-docs-site.md` 已作为 `/help` 基线。
- **SSOT 迁移**：旧 `docs/user-guide/*.html` 仅保留 302 兼容；`/api/help/guide/lucy_mcp_client.py` 与 `LucyMcpClient.java` 以源码附件下载；`asking-better`、术语、数据源矩阵、质量评测与 Python/Java 接入内容均可在手册内检索。

## 元素判定（1440×900）

- E1：通过。门户、搜索与三张任务卡可见；首访未请求默认文章。
- E2：通过。延迟 `/api/help/nav` 时显示加载占位，未闪现旧正文。
- E3：通过。导航与整本手册同时失败时显示可恢复错误；恢复后重试回到门户。
- E4：通过。首页零命中提供清除关键词、查看 FAQ、进入快速上手三项动作。
- E5：通过。门户 52 个帮助链接、完整目录 24 个条目及高频/FAQ 入口可达。
- E6：通过。顶栏含 `/start` 与返回概览；`/`、`Ctrl+K` 均聚焦手册搜索。
- E7：通过。页头无遗留登录/更新时间角标；搜索结果展示「本次结果 x/y」。
- E8：通过。`?section=`、旧别名 `/help/agent-token`、哈希别名 `/help/8225783f38` 与 `/help/tools?section=available-tools` 正确落位；`/help/tools` 暴露六个客户端 Tab。
- E9：通过。延迟文章 API 时显示局部占位，无旧页面误显。
- E10：通过。单页失败可独立重试；未知页返回可恢复错误。
- E11：通过。文章内零命中显示三项动作，清除后恢复原文章。
- E12：通过。右目录锚点、ScrollSpy/历史、下一步、上下篇与排障筛选 Tabs 可用。
- E13：通过。复制 Markdown 成功写入剪贴板且失败时不假报成功；复制配置模板、运行自检命令、下载 Python/Java 源码均通过。
- E14：通过。AI Resources 来源信息、分组/客户端/占位符可辨认；三张 SVG 图与工具表内容可读。
- E15：通过。导航失败时展示整本手册降级说明与重试导航。
- E16：通过。整本模式可依据 `admin-break-glass` 旧深链定位；未知目标保留提示。
- E17：通过。品牌与版本请求失败不阻断阅读；无管理侧栏，返回系统概览固定为 `/overview`。
- E18：通过。`/help/quick-start` 直刷与刷新不依赖登录，顶栏与返回入口完整。

## HC 用例覆盖

| 用例 | 结果 | 证据摘要 |
|---|---|---|
| HC-R0 | 通过 | 匿名刷新、登录恢复链接（`target="_blank"`）、FAQ、401 搜索、AI Resources 与 `/overview` 登录拦截均验证；受保护 `/api/project` 返回 401/403。 |
| HC-01 | 通过 | 六条正向路径无管理壳；`/Help`、`/help//` 等 8 条负例不获公开豁免；负例保留登录门。 |
| HC-02 | 通过 | 191 条 `sectionToPage` 映射与 39 条 legacy 别名全部解析到存在的页面与锚点；补充验证未知 section、`constructor` 与跨页 `section=mcp-401`。 |
| HC-03 | 通过 | 三张任务卡同窗跳转、52 个门户链接目标可达、下一步 2 项无自引、目录可折叠；完整目录可展开。 |
| HC-04 | 通过 | 1440/1280/1024/640 无横向溢出；标题不重复；AI Resources 与 `llms.txt` 可达；复制 Markdown 成功与阻塞失败路径均核实。 |
| HC-05 | 通过（v1.2 重点回归） | 六客户端 Tab 与键盘操作、JSON/TOML 模板、占位符防泄漏、独立 Python 自检、Python/Java 源码下载、无自动 MCP 请求与无浏览器存储写入；v1.1 的下载故障注入与四步细节保留。 |
| HC-06 | 通过 | `401` 搜索、分组筛选、本次结果 x/y、六个建议词、键盘选择/Enter/Esc、80/81 字符边界全部通过。 |
| HC-07 | 通过（v1.2 故障注入） | nav 与 handbook 双失败、单页失败、搜索失败、慢响应旧回包与整本降级均验证；v1.1 的缺字段夹具保留。 |
| HC-08 | 通过 | `handbook`、`nav`、页面 JSON、`.md`、`llms.txt`、`llms-full.txt`、`search`、`diagrams` 200；三组 ETag 304；长查询 400；未知路径/图解/指南 404；旧 guide 302 与源码附件 200。v1.1 跨版本证据保留。 |
| HC-09 | 通过 | 纯 MCP `tools/list` 返回 10 个数据侧工具，无帮助工具；合法 `data_query_run` 返回数据（1384 ms），`lucy_ops_reader` 无权请求被拒绝且零行泄漏（17 ms）。 |
| HC-10 | 通过（沿用授权代理首访） | 沿用 2026-12-27 委托人授权的三名 Claude Code 首访结果（导航 IA 未变更）；本轮重新确认三张任务卡与搜索入口在 1440×900 可达。结果仅适用于代理，不外推真人。 |
| HC-11 | 通过 | 已登录账号菜单「系统手册」新标签打开且 `window.opener` 为空；登录恢复与 `/start` 链接存在；开放模式帮助按钮新标签打开 `/help`；管理侧栏无 `/start`；`/help` 顶栏含 `/start`。 |
| HC-12 | 通过 | 匿名 `/help` 在 1500 ms 认证延迟下 93 ms 可读，零受保护请求与零 page-view；required 模式 `/help` 与 `/help/quick-start` 各一次 200 POST，仅变 `q` 不重报；open 模式同样各一次；品牌/版本失败不阻断。 |
| HC-13 | 通过 | 无会话 HTTP 搜索 `MCP 401` -> `troubleshooting.md` 可读；纯 MCP 无手册工具/资源；合法与无权问数对照成立。 |

## 证据边界与清场

- 本轮为 v1.2 增量复跑与关键回归，v1.1 全量跑次已覆盖的未改代码路径、跨版本对照、下载四态故障注入与缺字段夹具继续有效；本报告不把旧证据改写成新跑次结果。
- `HC-10` 沿用 2026-12-27 授权代理首访，不代替真人可用性研究。
- 首轮自动化探针发现 3 处脚本/时序问题（Escape 等待、E9 拦截时序、stale 测试起始页），修正探针后复跑，42/42 通过；未发现产品缺陷，不记产品首败。
- 不含客户环境、外部客户端全版本认证或正式发布结论。测试结束后执行隔离项目的 `docker compose down`，保留命名卷，不向共享 demo 写入。
