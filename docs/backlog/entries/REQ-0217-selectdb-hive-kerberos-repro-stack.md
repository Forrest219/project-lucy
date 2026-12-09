# REQ-0217：SelectDB + hive / hive_jd（Kerberos）组合复现栈固化

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0217` |
| 类型 | `需求`（本地复现能力固化） |
| 优先级 | `P1`（不入既有核心分母） |
| 阶段 | `S0`（登记占位；无独立 Spec） |
| 目标版本 | `—` |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。2026-12-09 委托人提出长期保留复现能力；资产现处 `inbox/doris-lab/`（tmp，随时可删）；未获开发授权；≠ 可上线 |

## 来源与背景

- 提出日期 / 来源：2026-12-09，基于 2026-11-18 的临时实验栈与 `inbox/doris-lab/` 资产清点。
- 目标场景：客户现场同时存在 `hive`（非 Kerberos HMS）与 `hive_jd`（主机名 + Kerberos HMS）两个外部目录，且由 SelectDB/Doris 作为查询入口。该组合在本地不易重建，出现“准备表结构”失败、冷表 DESC 超时、Kerberos 反向解析等问题时缺少可重复现场。
- 现状：OrbStack 上已有一次性可运行栈（Doris FE 2.0.14 + KDC + 双 HMS），但启动、注入、catalog 创建仍依赖手工步骤，资产位于 `inbox/`，进程结束即可删除。
- 2026-12-09 复验：S0 基线 V1–V4 通过；S1 反向解析与 S5 HMS 暂停已复现。证据见 [2026-12-09 复验与故障注入证据](../../../inbox/doris-lab/evidence/2026-12-09-s0-recheck-and-fault-injection.md)。

## 期望方向（非实现承诺）

- 将 `inbox/doris-lab/` 中的 KDC 镜像、HMS SASL 配置、种子 SQL、指纹脚本固化为仓库正式资产（`examples/doris-kerberos-lab/`）。
- 提供 compose 与 `setup / verify / teardown` 脚本，一条命令重建“Doris + 非 Kerberos HMS + Kerberos HMS + KDC”目标拓扑，并自动完成 FE 的网络、hosts、krb5.conf、keytab 注入与两套 catalog 创建。
- 提供 runbook，覆盖已知坑与故障注入（反向解析、时钟偏差、keytab 不一致、HMS 慢）的预期指纹。

## 非目标与边界

- 不是客户交付形态，不替代客户现场部署契约。
- 不修改 Lucy 运行代码；不改 `@kaelio/ktx` 上游源码。
- 不替代 `docker-compose.doris-hive-uat.yml`（Doris 2.1.7 轻量入口继续保留）。
- 未获开发授权前不迁移文件、不写正式 compose、不改运行导航。

## 验收基线（S0 现已验证）

| 编号 | 内容 | 2026-12-09 结果 |
|---|---|---|
| V1 | `SHOW CATALOGS` 含 `hive`、`hive_jd` | PASS（另含 `hive_scale`） |
| V2 | `hive.dw` 129 表、`hive_jd.app` 175 表（169 sim + 6 shapes，当前快照） | PASS |
| V3 | 冷表 `DESC hive.dw.dw_sim_001_i_h` 与 `DESC hive_jd.app.app_ad_sim_001_stat_i_d` | PASS |
| V4 | KDC 出现 `hive/m-4-21` 的 `TGS_REQ ... ISSUE` | PASS |
| V5 | teardown 后重跑 setup 幂等 | 未执行 |

## 已知约束与待澄清

- BE 启动依赖 OrbStack VM `vm.max_map_count=2000000` 与容器 `nofile >= 65535`；缺失时 BE 直接退出，表现为 `NoRouteToHostException`。
- 用 compose 后补 `ulimits` 会连带重建 FE，导致容器内 catalog、hosts、krb5.conf、keytab 丢失；正式 setup 必须一次性带齐参数，或把 FE 状态做成可恢复资产。
- 反向解析修复：仅追加 hosts 不生效（JVM 缓存 canonical hostname），必须“重启 FE → 注入 hosts → 不再重启”。
- 种子表均为纯元数据表，`SELECT` 报 `bucket is null/empty` 属预期；复现范围是 catalog / SHOW / DESC。
- Hive 4.0.0 不接受列名中的 `.`、不接受中文表名，且会把未加引号的混合大小写表名 lowercase；shape 种子需使用兼容命名（`col_dot`、`app_daily_detail_i_d`）。
- Lucy 侧「准备表结构」对照尚未跑通：WebUI 55176 无响应，登录凭据文件缺失。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 设计草案：[lucy-20261209-selectdb-hive-kerberos-repro-stack-plan.md](../../plans/lucy-20261209-selectdb-hive-kerberos-repro-stack-plan.md)
- 临时资产：[inbox/doris-lab/](../../../inbox/doris-lab/)
- 复验证据：[2026-12-09-s0-recheck-and-fault-injection.md](../../../inbox/doris-lab/evidence/2026-12-09-s0-recheck-and-fault-injection.md)
- 复用入口：[docker-compose.uat-hive-local.yml](../../../deploy/compose/docker-compose.uat-hive-local.yml) · [seed-large-schema-fixtures.sh](../../../scripts/uat/seed-large-schema-fixtures.sh)
- 错题本：2026-11-18 两份 Kerberos/HMS 指纹登记
