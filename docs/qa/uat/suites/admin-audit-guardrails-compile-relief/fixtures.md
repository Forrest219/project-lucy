# UAT-SUITE-ADMIN-AUDIT-GUARDRAILS-COMPILE-RELIEF 夹具说明

## 1. 环境与档位

> 最低充分夹具档与水位定义见 [`scale-baseline.md` §0](../../scale-baseline.md#0-环境档位选型leanscale)。

- **功能臂夹具（`lean`，复用策略：复用已有卷＋小批量自建）**：独立隔离 Docker Compose 栈（禁止污染共享 demo 卷），启用 WebUI 管理端认证。
- **压测臂夹具（`scale`，复用策略：独立隔离卷 ensure 一次、跑后释放）**：独立隔离 Docker Compose 栈，满足 `AAGC-04` 与 `AAGC-06` 规模下限，**不得在 `lean` 档缩水替代**。

## 2. 数据夹具清单

| 夹具 ID | 适用用例 | 构造内容 | 清理要求 |
| --- | --- | --- | --- |
| `FIX-AAGC-AUDIT-LEAN` | `AAGC-01`, `AAGC-02`, `AAGC-03`, `AAGC-08` | 审计库内跨越最近 48 小时与 40 天前的混合 `access_log` 样本（含空窗时间段用于验证 0 条/空态） | 跑次后 `docker compose down` 保卷或清理临时播种行 |
| `FIX-AAGC-AUDIT-1M` | `AAGC-04` | 100 万级模拟 `access_log` 行（覆盖多时间窗与多种 `primaryStatus`），用于验证只读 Worker + 探针保活 | 独立隔离卷，跑后释放 |
| `FIX-AAGC-CONFIG-AUDIT` | `AAGC-05`, `AAGC-08` | `config_change_log` 内包含 `committed`、`failed`、`pending`、`rolled_back` 四类状态记录，且失败记录包含模拟含敏感 token 片段的原始错误信息（验证脱敏） | 跑后清理测试记录 |
| `FIX-AAGC-SOURCES-3500` | `AAGC-06` | 3,500 个模拟源 YAML 清单目录，用于冷启动分片让出压测 | 独立隔离卷，跑后释放 |
| `FIX-AAGC-CONFIG-BURST` | `AAGC-07` | 可重复触发的新建连接脚本（100ms 间隔 5 次突发观察＋间隔大于重载时长的 5 次连续写入）与同步 `/api/livez` 采样器 | 跑后还原测试配置 |

## 3. 前台浏览器与取证要求

- 视口固定 `1920×1080`，覆盖 `/admin/audit` 与 `/admin/config-audit` 全部状态 `E1`–`E18`。
- 浏览器页面渲染耗时与服务端 API 耗时须分列记录。
