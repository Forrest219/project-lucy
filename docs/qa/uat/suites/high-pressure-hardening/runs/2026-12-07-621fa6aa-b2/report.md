# 2026-12-07 — 高压稳定性加固验收（B2 候选 `621fa6aa`）

| 元数据 | 内容 |
|---|---|
| 文档名称 | 高压稳定性加固 UAT 跑次报告（B2 候选 `621fa6aa`） |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-07 |
| 撰写人 | Cursor Agent |
| 委托人 | xingchen |
| 基于材料 | [`lucy-20261207-high-pressure-hardening-spec.md`](../../../../../specs/lucy-20261207-high-pressure-hardening-spec.md) v0.2；[`suite.md`](../../suite.md)；[`cases.md`](../../cases.md)；本目录 `evidence/` |
| 适用范围 | `REQ-0213` 批次 B2（`HPH-07`、`HPH-08`，以及写路径／冷启动对照 `HWS-01`、`HWS-02`、`HWS-06`）的隔离 Docker 取证；供委托人确权 B3 |
| 输出位置 | `docs/qa/uat/suites/high-pressure-hardening/runs/2026-12-07-621fa6aa-b2/report.md` |
| Suite / REQ | `UAT-SUITE-HIGH-PRESSURE-HARDENING` / **REQ-0213** |
| 候选构建 | `gitSha=621fa6aa474cc9e2ce384e466e4c7985e6177fbd`（`gitDirty=false`，分支 `feat/hph-b2-int`）｜`imageId=sha256:fb3e65f6642c33d27f3b15d9ddfcc4162ae9b4c9732a6ad381e79ec9ddc4314b`（`project-lucy:hph-b2-621fa6aa`，`linux/arm64`） |
| 隔离栈与端点 | t3m：Compose `lucy-hph-b1`，WebUI `http://127.0.0.1:55195`，MCP `http://127.0.0.1:57895/mcp`。10k：Compose `lucy-hph-b2-10k`，WebUI `http://127.0.0.1:55495`，MCP `http://127.0.0.1:57995/mcp`。两套都是 `split + WAL`、`2C/4Gi`。本机 demo `http://127.0.0.1:55176` 与 `project-lucy:debug-main` 未改 |
| 审阅 | ksxc 只读审阅 `ee8db80c..621fa6aa`：**APPROVED，0 P0 / 0 P1**（[`ksxc-review-verdict.md`](evidence/ksxc-review-verdict.md)） |
| 总判定 | **NOT PASS**。B2 分项：`HWS-01`、`HWS-02`、`HPH-07` 在本 SHA 上 PASS；`HPH-08` 与 `HWS-06` 的脚本总判定是 FAIL，运行时主路径指标另行记在下文。B3–B4 未开工。≠ 功能合同收口；≠ UAT PASS；≠ 可上线 |

---

## 1. 夹具

原 `lucy-hph-b1-data` / `lucy-hph-b1-mysql` 已不在。本轮用新卷从 legacy 灌 `target-3m`，再由入口一次性 `stage-access-wal` 导入：roles 223、agents 560、tokens 1680、`policyRev=1`。水位检查退出码 0（Hive 两项 SKIPPED），见 [`scale-baseline-t3m.log`](evidence/scale-baseline-t3m.log)。

补了两处旧卷上才有的夹具：`uat_role_hws03_wide220`（220 表、`row_access=all`），以及 `uat_role_wrc_200`（200 表、`row_access=all`；带行约束的创建要预览确认，本轮没有复原 scoped 谓词）。`uat_scale_mysql.t_00001.c1` 写入一行 `10000`，供纯 MCP 事实核对。10k 用的是既有克隆卷 `lucy-hph-b2-10k-data`。

## 2. t3m：`HWS-01`、`HWS-02`、`HPH-07`

| 用例 | 判定 | 证据 |
|---|---|---|
| `HWS-01` | **PASS** | 树 RSS 峰值 404.75 MiB，控制面 pid 不变，无准入暂停，列表轮询 全 200，并发 `lucy_query` 含事实 `10000`，哨兵退出码 0。前台打开可编辑 2,950 ms，点保存到复核 1,834 ms，确认到完成 6,952 ms。截图 [`hws01-review-drawer.png`](evidence/hws01-review-drawer.png)、[`hws01-saved.png`](evidence/hws01-saved.png) |
| `HWS-02` | **PASS** | 两笔重叠写 200 且读回一致，`runtimeAck=true`；第三笔 409 `ACCESS_WRITE_BUSY`、`Retry-After: 5`，重试 200；同操作号重放 200；过期版本 409。控制面与 ktx pid 不变，`OOMKilled=false` |
| `HPH-07` | **PASS** | Arm 1：10/10 宽角色绑定与收窄均为 200，`runtimeAck=true`，并发 MCP 成功，树峰值 436.84 MiB。Arm 2：预览突发后的严格保存通过，树峰值 542.58 MiB。预览突发的事件循环 p99 不作为本用例门禁 |

同 SHA 上更早两轮 `HWS-01` 不记通过：第一轮并发查询被 `demo_agent` 拒绝（只有 `demo-mysql`）；第二轮哨兵因事件循环单次 1,201.668 ms 超过 1,000 ms 退出码 1，当时主机负载 10.24。通过的一轮负载 1 分钟均值降到 5.88。

## 3. 10k：`HPH-08`、`HWS-06`

镜像 `621fa6aa`。`readyz` 17.5 秒到 200，之后 275 次 `readyz` / `livez` 全是 200，MCP 从 10.9 秒起持续应答 401（代理在听），控制面只有 pid 392，树 RSS 峰值 490.06 MiB，没有替换、启动超时、OOM、激活失败或熔断。哨兵 150 个样本 PASS，HTTP 错误和登录失败为 0，事件循环 p99 最高 135.922 ms。

脚本把 `HPH-08` 判为 **FAIL**，只因为 `RestartCount` 从 10 变成 0。这 10 次是更早崩溃循环留下的，`docker restart` 会把计数清掉；窗口内哨兵 `restartSignals=0`。

`HWS-06` 页面通过：宽表角色概览 2,846 ms，表分页 2,831 ms，两个 API 都是 200，控制面 pid 仍是 392。截图 [`hws06-wide5k-overview.png`](evidence/hws06-wide5k-overview.png)、[`hws06-wide5k-tables.png`](evidence/hws06-wide5k-tables.png)。脚本把整例判为 **FAIL**，因为并发 `lucy_catalog` 在 `initialize` 返回 401：宿主机 `uat_perf_*` 令牌不在这个卷的 `access.yaml` 里。随后用卷内 `demo_agent` 签发一张令牌，`initialize` 与 `lucy_catalog` 都是 200，随即吊销，见 [`hws06-catalog-supplement.json`](evidence/hws06-catalog-supplement.json)。这次补测不在原来的浏览器同窗里。

开跑时主机负载 15.01。`ee8db80c` 上那次脚本通过的 `HPH-08` 不作为证据：当时 MCP 代理在崩溃循环。

## 4. 未覆盖

`HPH-05`、`HPH-06`、`HPH-09`、`HPH-10` 未开工。B3 要等委托人确权。
