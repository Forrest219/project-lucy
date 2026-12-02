# UAT-SUITE-ROLE-ROW-POLICY-WEBUI-SAVE — Role 行权限 WebUI 保存 round-trip

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-ROLE-ROW-POLICY-WEBUI-SAVE |
| 文档类型 | Test Report |
| 版本 | v0.1 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Auto |
| Suite ID | `UAT-SUITE-ROLE-ROW-POLICY-WEBUI-SAVE` |
| 总账 | **REQ-0157** |
| 关联 | [Spec](../../../../specs/lucy-20261202-role-row-policy-webui-save-roundtrip-spec.md) · [错题本](../../../../lessons/2026-12-02-role-row-policy-webui-save-predicate-multiply.md) · [正文](../../../../backlog/entries/REQ-0157-role-row-policy-webui-save-roundtrip.md) |
| 环境 | 本机 Docker demo **规模档**（须有 `uat_role_wide_3k`：≥33 张表共用一条 scoped 行策略）。真实前台 Chrome **1920×1080**。浏览器耗时与接口耗时**分列** |
| cases | [cases.md](cases.md) |
| fixtures | [fixtures.md](fixtures.md) |
| runs | [runs/](runs/) |
| 测试台 | [INDEX](../../INDEX.md)。跑次 [2026-12-02-cursor-rpws-r1](runs/2026-12-02-cursor-rpws-r1.md) |
| mip | **exempt**（治理配置写回正确性；问询热路径时延归 `UAT-MIP-*`） |

## 最近跑次

| 跑次 | 结果 | 摘要 |
|---|---|---|
| [2026-12-02-cursor-rpws-r1](runs/2026-12-02-cursor-rpws-r1.md) | **FAIL** | scale＋真实前台 Chrome。R0 PASS；RPWS-01 FAIL（`final_rows_limit_exceeded`）；RPWS-02 失败归因 PASS；RPWS-03 SKIPPED。修前基线 |

## 判定

- SC-01／RPWS-01：宽 scoped Role 经 WebUI 保存不得返回 `final_rows_limit_exceeded`（其它独立校验失败除外）。
- 仅 API、无前台浏览器保存 → 不得主张 WebUI PASS；记 `BLOCKED`。
- 缺 `uat_role_wide_3k` 或 scoped 同组表数 ＜33 → `BLOCKED`（环境），不得缩夹具冒充 PASS。
- 开发台未修写回前，跑次如实记 **FAIL**（回归取证），不得把 FAIL 写成 PASS WITH GAP。

## 必做用例

| 用例 | 合同 | 所需证据 |
|---|---|---|
| RPWS-R0 | 环境 | scale／夹具／登录／gitSha |
| RPWS-01 | SC-01／SC-06 | 前台浏览器：宽 Role 勾选 lucy-ops（或等价脏草稿）→ 保存；记录错误码或成功；浏览器与 PATCH 计时分列 |
| RPWS-02 | SC-02／SC-03 | 若保存成功：读回 predicates 去重长度＝业务谓词数；若失败：捕获 `final_rows_limit_exceeded` 并对照错题本 |
| RPWS-03 | SC-04 | 对照：无 scoped 的小 Role／仅全部行改表保存不因本 bug 失败（或 SKIPPED 若无可写对照 Role） |

## 边界

- 不放宽 Spec 100 真超限；不验连接混用（REQ-0152）；不验大目录 DOM（REQ-0131）。
- ≠ 功能合同收口；≠ 可上线。
