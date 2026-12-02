# UAT-SUITE-ENABLED-TABLES-ENTER-PERF — 2026-12-02 cursor ete-r2（冷路径复测）

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-ENABLED-TABLES-ENTER-PERF 跑次 ete-r2 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Composer |
| Suite | `UAT-SUITE-ENABLED-TABLES-ENTER-PERF`（REQ-0158） |
| 跑次 | `2026-12-02-cursor-ete-r2` |
| 环境 | 本机 Docker demo **scale**（`uat:scale-baseline` 退出 0）。WebUI `http://127.0.0.1:55176`；MCP `http://127.0.0.1:57881`。真实前台 Chrome 1920×1080（Playwright `headless:false` `channel:chrome`） |
| 范围 | **复测 warm + ETE-05**。ETE-01～04／06～08 仍以 [ete-r1](./2026-12-02-cursor-ete-r1.md) 为准 |
| 强制 miss | **口径 3＋2**：先 SPA 离开到概览 → 无订阅等待 **≥65s**（TTL／staleTime）→ `touch` authoring `_schema/*.yaml` → **SPA 默认进入**（对齐 Spec 基线，不用硬 `goto` 风暴） |
| 本跑次判定 | warm **PASS**；ETE-05 **PASS**（5 次有效 miss）。套件总判见 INDEX（与 r1 合并） |
| 证据目录 | [20261202-ete-r2/](./20261202-ete-r2/) |

## 方法修正（相对 ete-r1）

ete-r1 ETE-05 用硬 `page.goto` + 连续 digest touch，网络／浏览器 wall 抖动到数秒。复测改为 Spec 写的「默认进入」：SPA 导航；并先离开再等 TTL（避免在启用表页挂着 RQ 订阅干等导致偶发仍 0×`/tables`）。

## 结果

| 用例 | 结果 | 证据／说明 |
|---|---|---|
| warm（≈ETE-01∧02） | **PASS** | SPA×5；primaryReady wall **p50=280ms**≤800；**0×`/tables`**（路径 B） |
| ETE-05 | **PASS** | 有效强制 miss×5（另 1 次 apiHits=0 **未计入**——未证明前端 miss，非「为过预算删慢样本」）。网络落定 p50 **404ms**≤2000；浏览器 wall p50 **749ms**≤2500。每次 13 条 `/tables` |

### ETE-05 有效样本

| i | networkSettleMs | browser wallMs | apiHits |
|---|---|---|---|
| 1 | 404 | 740 | 13 |
| 2 | 335 | 710 | 13 |
| 3 | 448 | 837 | 13 |
| 4 | 172 | 749 | 13 |
| 5 | 452 | 793 | 13 |

## 与 ete-r1 对照

| 项 | ete-r1 ETE-05 | ete-r2 ETE-05 |
|---|---|---|
| 进入方式 | 硬 goto | SPA 默认进入 |
| 网络 p50 | 2295／安静 4467（超） | **404** |
| 浏览器 p50 | 2352／4498（超） | **749** |

## 不可主张

- 本跑次单独不重开 ETE-03／04／06／07／08（沿用 r1）
- ≠ 功能合同收口；≠ 可上线（须看 INDEX 合并总判与开发台阶段）

## WebUI 计时索引

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 749 ms | 404 ms |

ETE-05 复验，取浏览器 wall 与网络落定 p50。
