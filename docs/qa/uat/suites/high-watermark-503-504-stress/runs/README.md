# 跑次归档 — UAT-SUITE-HIGH-WATERMARK-503-504-STRESS

每次代码更新／镜像重建后执行本套件，在此目录新建独立跑次文件 `YYYY-MM-DD-<executor>-<tag>.md`（禁止覆盖历史跑次），并在 [`INDEX.md`](../../../INDEX.md) 更新最近跑次指针与总判定。

## 跑次历史

| 日期 | 跑次文件 | `gitSha` / 镜像摘要 | 覆盖层 | 资源档 | 哨兵退出码 | 判定 |
|---|---|---|---|---|---:|---|
| — | 尚无跑次 | — | — | — | — | **NOT RUN** |

---

## 新建跑次模板（直接复制）

```markdown
# YYYY-MM-DD — 503／504 高水位压测复跑（<tag>）

| 元数据 | 内容 |
|---|---|
| Suite / REQ | `UAT-SUITE-HIGH-WATERMARK-503-504-STRESS` / **REQ-0202** |
| 日期 / 执行人 | YYYY-MM-DD / <name> |
| 候选构建 | `gitSha=<sha>`（`gitDirty=<0|1>`）｜`imageId=<sha256:...>` |
| 覆盖层级 | Tier 1（／Tier 2／Tier 3） |
| 伴随哨兵 | `stability-sentinel --mode=gate` 退出码 = `<0|1>`；`summary.json` = `inbox/...` |
| 关联 MIP | [UAT-SUITE-MCP-INQUIRY-PERF](../../mcp-inquiry-performance/suite.md)（`UAT-MIP`） |
| 总判定 | **PASS** / **PASS WITH GAP** / **NOT PASS** / **FAIL** / **BLOCKED**（≠ 功能合同收口；≠ 可上线） |

## WebUI 计时索引（前台 Chrome 1920×1080）

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---:|---:|
| WebUI 证据（HWS-01 宽角色保存） | 前台 | <ms> ms | <ms> ms |
| WebUI 证据（HWS-03 行级策略搜索） | 前台 | <ms> ms | <ms> ms |

## 用例结果明细

| 用例 | 水位 / 资源档 | 结果 | 浏览器 ms | API / MCP ms | 关键观测（503/504/replace/RSS/吞吐保有率） |
|---|---|---|---:|---:|---|
| HWS-R0 | `target-3m` · `2C/4Gi` | | — | — | `check:target-3m` exit= |
| HWS-01 | `target-3m` · `2C/4Gi` | | | | 503=0, 504=0, replace=0, RSS= |
| HWS-02 | `target-3m` · `2C/4Gi` | | | | 前2笔=200, 第3笔=409, OOM=0 |
| HWS-03 | `target-3m` · `2C/4Gi` | | | | Tab POST=0, 单表<2s, SSE>35s ok, 撤权≤2s |
| HWS-04 | `target-3m` · `4C/4Gi` | | — | | 最高达标档=, 保有率=%, 502/503/504=0, RSS= |
| HWS-04 | `target-3m` · `4C/8Gi` | | — | | 最高达标档=, 保有率=%, 502/503/504=0, RSS= |
| HWS-05 | `target-3m` · `4C/4Gi(或8Gi)` | | | | 目录共建=1, 两重页200, p99Ms= |
| HWS-06 | `target-10k` · `2C/4Gi` | | | | replace=0, startup_deadline=0, readyz=100% |
| HWS-07 | `scale/10k` · `2C/4Gi` | | | | 504=0, 同窗MCP 100%/零503 |
```
