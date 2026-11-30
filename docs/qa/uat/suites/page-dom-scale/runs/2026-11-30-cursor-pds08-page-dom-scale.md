# UAT-PDS-08 跑次 — Role 详情页与行权限面板（REQ-0131）

| 元数据 | 内容 |
|---|---|
| Suite | `UAT-SUITE-PAGE-DOM-SCALE`／**UAT-PDS-08** |
| 席位 | P131 wave2-pds08-run（Cursor） |
| 日期 | 2026-11-30（Asia/Shanghai） |
| 合同 | [Spec v1.0 SC-01–SC-06](../../../../specs/lucy-20261130-large-catalog-role-config-ui-perf-spec.md) |
| Prep | [2026-11-30-cursor-pds08-prep-checklist.md](./2026-11-30-cursor-pds08-prep-checklist.md) |
| **判定** | **FAIL**（硬门禁 **SC-03** 越线） |
| 证据目录 | `inbox/uat-pds08-2026-11-30/`（`pds08-browser.json`、`pds08-save-bodies.json`、探针 `scripts/uat/pds08-role-page-browser.mjs`） |

## 环境（R0）

| 项 | 值 |
|---|---|
| 栈 | 本机 `compose` demo，`compose-lucy-1`，**target-3m**＋**2C/2Gi**（`Memory=2147483648`，`NanoCpus=2000000000`；**未**设 `UAT_T3M_RELAX_RESOURCE`） |
| 水位 check | 开跑前 `npm run uat:scale-baseline:check:target-3m` **exit 0**（宽 Role **2800** 表） |
| WebUI | http://127.0.0.1:55176 |
| MCP Proxy | http://127.0.0.1:57881 |
| 浏览器 | 系统 Chrome headed **1920×1080**；`visibilityState=visible` |
| 登录 | 本机 demo（桌面凭据）；已登录 |
| `gitSha` | `2c51b0dd1ca66941f47ebc751bc56efa3e536001`（`gitDirty=true`） |
| 并行窗 | 未与 IRR G2 同栈重跑；跑次后 `/api/admin/roles/uat_role_wide_3k` 冷读 ~146s（写窗 dry-run 余压观测） |

## SC 硬门禁

| SC | 结果 | 实测摘要 |
|---|---|---|
| **SC-01** | **PASS** | 宽 Role 打开＋切行行权限：`/api/admin/row-policy/templates*`（含 batch）**5** 次（硬上限 5） |
| **SC-02** | **PASS** | 主工作区 DOM：tables **589**／rowPolicy **542**／展开已选 **589**（≤1,500）；Long Task Max **0–67 ms**（≤200） |
| **SC-03** | **FAIL** | 搜索 `uat_scale_mysql` 后连续候选表勾选 **10** 次：`max=236.2 ms`（硬上限 **100 ms**）；其余 9 次 **31–66 ms** |
| **SC-04** | **PASS** | `uat_role_catalog_bound`：`templates*` **0**；目录绑定不支持行级策略提示可见 |
| **SC-05** | **PASS** | `uat_role_small` 表权限＋行权限面板冒烟可达 |
| **SC-06** | **PASS** | 宽 Role 草稿（**2791** 表展示计数）点「保存权限配置」：dry-run 体 `tableSelectors` 计数 **2791**，与 UI 草稿一致；入口可达 |

## 观测（不作本条硬失败）

| 项 | 记录 |
|---|---|
| 页面总并发 HTTP | 未单独记账（templates* 与 SC-01 分列） |
| `consoleErrors` | 多次 `400 Bad Request`（同窗 Resource 失败；未阻断主路径） |
| 写窗 503 | 未触发 |
| 导航→可交互 | 宽 Role 表权限 **5.5–16 s**（含 2C/2Gi）；行权限稳定 **~64–70 ms**（在 templates 批完成后） |

## 失败原因

- **SC-03**：10 次勾选计时中 **第 1 次 236.2 ms > 100 ms**（Playwright `performance.now` 差，断言 `checked` 态翻转）。按 cases／prep §7，越线即 **FAIL**，不得 FAIL-OBSERVE。

## 不可主张

- 本条跑次 **≠ REQ-0131 功能合同 S5 收口**；**≠ UAT PASS 全套**；**≠ 可上线**。
- SC-06 dry-run 通过 **≠** REQ-0132／0134 写窗零 503。

## 复跑提示

- SC-06 宽 Role dry-run 后栈只读 API 长尾显著；后续 SC-04／05 须在**空窗**或**第二 compose 工程**（同 target-3m＋2C/2Gi）重跑，避免与 IRR／MIP 混压误判。