# UAT-SUITE-REQ0314-AUDIT-SQL-PAGINATION 夹具说明

## 1. 环境与档位

> 最低充分夹具档与水位定义见 [`scale-baseline.md` §0](../../scale-baseline.md#0-环境档位选型leanscale)。

- **功能与契约臂（`lean`）**：本地 Vitest 内存/文件 SQLite 夹具与隔离 `lean` 容器，用于黄金等价测试、`operation_id > 20,000` 边界构造、前端组件测试及 P2 长尾回归。
- **规模压测臂（`scale`）**：2C/2Gi 隔离容器（`mem_limit=2g`、`cpus=2.0`），复用既有 100 万审计行 named volume `lucy-w1a-scale_lucy-demo-data`（1,011,569 行），30 天时间窗有效行 ≥ 200,000 行；严禁无故重灌，跑次结束 `docker compose ... down` 保留卷。

## 2. 数据夹具

| 夹具 ID | 适用用例 | 构造 / 复用内容 | 清理要求 |
| --- | --- | --- | --- |
| `FIX-ASPG-AUDIT-1M` | `ASPG-R0`, `ASPG-01`, `ASPG-02`, `ASPG-05`–`ASPG-11` | 复用 `lucy-w1a-scale_lucy-demo-data`（≥ 100 万行 `access_log`，30 天窗 ≥ 200,000 行） | 不重灌；跑次后 `down` 保卷 |
| `FIX-ASPG-OPID-20K` | `ASPG-03` | `lean` 临时文件型 SQLite：`access_log` 写入 ≥ 20,500 个不同 `operation_id`，并在 `security.db` 为最新页记录写入权威交付事件 | 单测结束后删除临时目录 |
| `FIX-ASPG-CONCURRENT-WRITE` | `ASPG-04` | `lean` 临时文件型 SQLite：首屏请求取得 `readToken` 后并发插入新行，随后携带 `readToken` 读取第 2/3 页 | 单测结束后删除临时目录 |
| `FIX-ASPG-EXPORT-25K` | `ASPG-10` | 在 `FIX-ASPG-AUDIT-1M` 中选取约 25,000 行（< 64 MiB）时间窗及超 64 MiB 窗口（触发 `413`） | 只读查询；核验临时 ZIP 文件 0 残留 |
| `FIX-ASPG-ADMINS` | `ASPG-06` | 临时创建 3 名 operator 管理员（与 owner 共 4 并发身份） | 跑次后还原 `admins.yaml` 与 `security.sqlite` 备份 |

## 3. 前台浏览器与取证要求

- 桌面视口固定 `1920×1080`、`dpr=1`、`Asia/Shanghai`，Chrome `headless:false` 真实前台窗口。
- 浏览器导航/首屏就绪计时与同窗口 API 耗时分列登记，完整覆盖交互合同元素清单 `E1`–`E18`。
