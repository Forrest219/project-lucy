# Fixtures — UAT-SUITE-HIGH-PRESSURE-HARDENING

本套件复用 [HWS 夹具](../high-watermark-503-504-stress/fixtures.md)（`lucy-retest-split`、`lucy-retest-10k`、`target-3m`／`target-10k`、`split + WAL`、`--no-build`），不另建环境。

| 用例 | 水位与资源档 | 专用夹具 |
|---|---|---|
| `HPH-01` | `target-3m` · `2C/4Gi` | 宽角色（≥186 表）；可注入 504／503 的网关夹具或测试代理 |
| `HPH-02`、`HPH-03`、`HPH-04` | `target-3m` · `2C/4Gi` | 2,800 表宽角色 `uat_role_wide_3k`；200 表专项宽角色；预览编译与目录读取调用计数 |
| `HPH-06` | `target-3m` · `4C/4Gi` | HWS-04 的多 Token 题组与到达参数 |
| `HPH-07` | `target-3m` · `2C/4Gi` | 访问配置全量处理次数计数（调用计数，非埋点常驻） |
| `HPH-08` | `target-10k` · `2C/4Gi` | `lucy-retest-10k` 隔离卷 |
| `HPH-09` | `target-3m` · `2C/4Gi` | [WRC-03 夹具](../wide-role-cartesian-elimination/fixtures.md)：200 表 × 20 可达 Agent |
| `HPH-11` | `target-3m` · `2C/4Gi` | 百万行审计夹具 |
| `HPH-12` | `target-3m` · `2C/4Gi` | `e59f9994` 与 fix67 两个候选镜像 |

约定：计数与计时用测试夹具或诊断开关取得，不把常驻埋点带入产品代码；凭据只走仓库外 `0600` 私有文件。
