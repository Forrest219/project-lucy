# UAT-SUITE-REQ0301-AUDIT-TRACE-READ-WORKER 夹具说明

## 1. 环境与档位

> 最低充分夹具档与水位定义见 [`scale-baseline.md` §0](../../scale-baseline.md#0-环境档位选型leanscale)。

- **套件档位**：`scale`（2C/2Gi 隔离容器 `lucy-uat-req0301`）。
- **复用策略**：复用既有 100 万行 named volume `lucy-w1a-scale_lucy-demo-data`（1,011,569 行）；不重灌；跑次结束 `docker compose down` 保留卷。
- **资源限额**：容器 `mem_limit=2g`、`cpus=2.0`（2C/2Gi）。

## 2. 数据夹具

| 夹具 ID | 适用用例 | 构造 / 复用内容 | 清理要求 |
| --- | --- | --- | --- |
| `FIX-RTW-AUDIT-1M` | 全部 | 复用 `lucy-w1a-scale_lucy-demo-data` 中 1,011,569 行 `access_log` | 不重灌；跑次后保卷 |
| `FIX-RTW-DENSE-24H` | `RTW-01`, `RTW-02`, `RTW-07` | 密集 24h 窗口 `2026-12-08T00:00Z..2026-12-09T00:00Z`（14,300 行；浏览器本地时间 `2026-12-08T08:00..2026-12-09T08:00` Asia/Shanghai） | 只读查询，无写入 |
| `FIX-RTW-WINDOW-50K` | `RTW-03` | `2026-12-07T00:00Z..2026-12-10T11:00Z`（49,589 行命中上限内边界） | 只读查询 |
| `FIX-RTW-WINDOW-95K` | `RTW-03`, `RTW-04` | `2026-12-06T00:00Z..2026-12-13T00:00Z`（95,258 行，超 50k 上限） | 只读查询 |
| `FIX-RTW-ADMINS` | `RTW-02` | 临时创建 `uat-load-1..3` operator 管理员（与 owner 共 4 身份） | 跑次后还原 `admins.yaml` 与 `security.sqlite` 备份 |

## 3. 前台浏览器与取证要求

- 视口固定 `1920×1080`、`dpr=1`、`Asia/Shanghai`，Chrome `headless:false` 真实前台窗口。
- 浏览器耗时与同场景 API 耗时分列记录。
