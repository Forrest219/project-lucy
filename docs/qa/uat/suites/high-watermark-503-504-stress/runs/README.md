# 跑次归档 — UAT-SUITE-HIGH-WATERMARK-503-504-STRESS

每次实际执行定向或完整验证时，在此目录新建独立跑次文件 `YYYY-MM-DD-<executor>-<tag>.md`（禁止覆盖历史跑次），并在 [`INDEX.md`](../../../INDEX.md) 更新最近跑次指针与总判定。

## 既有证据与待补项（2026-12-14 复评，无新跑次）

| 用例 | 已有证据 | 后续验收重点 |
|---|---|---|
| 01 | [原失败](2026-12-13-codex-combined-hws-awl.md) 913 MiB、64 次 503。[放宽阈值诊断](2026-12-13-codex-waiver-diagnostic.md)与[后续候选](2026-12-13-codex-s5-clean.md)功能改善 | 后者仍使用 928／1024 MiB 覆盖层，伴随峰值 1,055.916 ms。沉降后另跑不能覆盖写窗越线，按标准阈值及原窗口判定 |
| 02 | [失败](2026-12-13-codex-hws02-overlap.md)后[补丁容器两笔 200、一笔 409、重试 200](2026-12-14-codex-hws02-overlap-pass.md) | 干净候选核对队列、前台草稿、Retry-After 与回读，另记预览到响应和超队判定耗时 |
| 03 | [策略页与搜索](2026-12-13-codex-hws03-row-policy.md)有结果，出现 admission pause 503 | 分开判策略页、公开长 SSE 和撤权截断，长流未测 |
| 04 | [双档阶梯](2026-12-14-codex-hws04-ladder.md)保有率 123.97%／93.64% | 补丁和预览循环有局限，正式候选核对真实压力来源、有效事实及故障窗 |
| 05 | [冷读与资源对比](2026-12-13-codex-tier2-cold.md) | 2C 诊断与 4C 哨兵分列，补合规档同代 20 路共建计数及两张管理页同期前台冷读 |
| 06 | [万表冷启](2026-12-13-codex-hws06-hws07-tier3.md)已有冷启与哨兵证据 | 宽角色与表页 API 200 未证明真实前台渲染 |
| 07 | [首次 6/8，两次 503](2026-12-14-codex-hws07-batch-enable.md) → [83bfe640 可写单进程复测](2026-12-14-codex-hws07-rc.md)全窗 55/55，启用窗 9/9，最慢 4,674 ms | 保留原失败，不能外推 split 或最终候选。补启用锁内请求与事实逐笔关联，核对单次生效 |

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
