# REQ-0260 S5 功能合同收口记录

| 字段 | 内容 |
|---|---|
| 稳定 ID | `REQ-0260` |
| 标题 | 代号泄漏快速止血与未公开接口抢救 |
| 目标版本 | `v0.43.0` |
| 日期 | 2026-12-16 |
| 闭口层级 | 功能合同（S5；≠ 可上线；≠ 发布取证） |
| 最终判定 | **PASS**（`mip exempt`） |
| 候选提交 | 首轮 `d509b3d1` → OBS-01 修复 `135ce323`（`gitDirty=false`） |
| 候选镜像 | `project-lucy:req0260-uat-135ce323`（`sha256:0435c72c0e750e11f25e2e704d21f574182a4c9d89390ff64ad4560d7e02510c`） |
| Spec / Plan | [Spec](../specs/lucy-20261212-codename-stop-bleeding-spec.md) · [Plan](../plans/lucy-20261212-codename-stop-bleeding-plan.md) |
| UAT 证据 | [Build 2 复验报告](../qa/uat/suites/codename-stop-bleeding/runs/2026-12-16-req0260-docker-uat-build2/report.md) · [首轮底账](../qa/uat/suites/codename-stop-bleeding/runs/2026-12-16-req0260-docker-uat/report.md) |

## 1. 验收逐项核对（SC-01–SC-08）

| SC | 覆盖范围 | 证据来源 | 结果 |
|---|---|---|---|
| SC-01 | 冻名静态门禁（`lint:codename-freeze`）、6/6 单测、14/14 临时副本负控、能力矩阵单测、门禁登记 | 首轮 `d509b3d1` + Build 2 复跑门禁 | PASS |
| SC-02 | `/help` 匿名/登录 1920×1080 真实前台 Chrome + 全部 `/api/help/*` 端点零 `"Project Lucy"`、6 态 200 可达、浏览器与 API 分列计时 | Build 2 `135ce323`（307/307 PASS，18 张截图） | PASS |
| SC-03 | MCP `initialize` 四条路径指令与可见工具 `description` 去自称，保留冻结协议标识 | 首轮 `d509b3d1`（9 文件 193 tests + 真实 `/mcp`） | PASS |
| SC-04 | 真实 `/mcp` 全权限 / 受限只读 × 开关 1/0 查数成交，与独立 SQL 真值 `1459476.0953 / 1000` 一致，禁表拒绝无数据 | 首轮（22/22 × 2）+ Build 2 快速回归（22/22） | PASS |
| SC-05 | 6 态受控品牌读取三分支，页头/索引导语按态展示，正文 H1 恒为中性，`corrupted`/`unreadable` 零旧缓存残留 | Build 2 `135ce323`（OBS-01 修复后 307/307 PASS） | PASS |
| SC-06 | 指标规范名 `metric_search`/`metric_get` 与旧别名同源 ACL、轻元数据与关开关/零指标拒绝 | 首轮 `d509b3d1`（33/33 + 15/15 + 15/15 + 31 单测） | PASS |
| SC-07 | 隔离 `HOME`/`CODEX_HOME` 下中性目录安装、外部摘要 + `packageKind`、`--server-name` 与非所属目录拒绝 | 首轮 `d509b3d1`（51/51 + 30/30 Node 单测） | PASS |
| SC-08 | `lint:spec-docs`、`lint:terminology`、`lint:ia-boundary` 全绿 | 首轮 + S5 收口全量复跑 | PASS |

## 2. 首轮问题闭环与保留观察项

- **已闭环（OBS-01）**：首轮 `d509b3d1` 在 `branding.yaml` `chmod 000` 后暴露公开 `GET /api/branding` 仅校验 `mtimeMs`/`size` 导致侧栏沿用旧自定义品牌缓存；提交 `135ce323` 在 `webui/server/branding.ts` 补齐 `ctimeMs`/`mode`/`access(R_OK)` 校验并统一经 `readBrandingState` 驱动公开读缓存，Build 2 复验确认 `unreadable` 态立即回退 200 默认占位（`unreadableStale=false`），307/307 断言全绿。
- **保留非阻塞观察项**：OBS-02（匿名 `/help` 点侧栏跳 `/login`）、OBS-03（未知章节面板仅重试按钮，侧栏可返回）、OBS-04（全权限禁表通用拒绝文案，安全无数据）、OBS-05（demo lean 栈 `/api/readyz` `ktxRuntime.status=missing`），均为既有或环境观察，不阻塞 REQ-0260 收口。

## 3. 浏览器验证汇总（/help · 1920×1080）

- 路由：`/help`；视口：`1920×1080`；状态：E1、E2、E3、E4、E5、E6、E7 全覆盖；匿名与管理员登录态独立上下文，共 18 次页面加载（9 状态节点 × 2 身份），导航耗时 103–510 ms，同窗 `/api/help/*` API 耗时 0.8–24.9 ms（详见 Build 2 报告 §3.2）。

- E1：通过 — 首访页头标题与导语区按生效品牌或中性标题展示，无 `Project Lucy` 立项前缀。
- E2：通过 — 章节异步加载过渡平稳，DOM 扫描 `plHits=[]`，无代号占位闪烁。
- E3：通过 — 未知章节明确提示原因并可经持久侧栏返回手册，品牌不可读时回退中性标题仍可阅读。
- E4：通过 — 零结果面板文案与「清除搜索」操作有效，清除后恢复文章可见。
- E5：通过 — 搜索结果跳转与章节切换成功，正文代码块翻译防御 0 未防御，无代号残留。
- E6：通过 — 匿名 `/help` 可达且标题正确，页头无 primary 主按钮，保持既有阅读与搜索交互。
- E7：通过 — 页头 h1 与 `/api/help/llms.txt` 首行一致，决定信息无内部立项代号泄露。

## 4. 收口门禁复核（2026-12-16）

| 门禁 | 结果 |
|---|---|
| `npm run lint:spec-docs` | exit 0（仅既有 `arch-align` 提示，无新增形态违规） |
| `npm run lint:terminology` | exit 0（1426 files passed） |
| `npm run lint:ia-boundary` | exit 0（passed） |
| `npm run lint:e2e-ledger` | exit 0（勾连行 170；违规 0） |
| `npm run lint:uat-verdict` | exit 0（strict 违规 0；legacy 告警 37） |
| `npm run lint:codename-freeze` | exit 0（`codename-freeze: pass`） |
| `npm run lint:evidence-redaction` | exit 0 |
