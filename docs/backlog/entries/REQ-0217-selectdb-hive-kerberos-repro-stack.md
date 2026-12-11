# REQ-0217：SelectDB + hive / hive_jd（Kerberos）组合复现栈固化

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**开发授权 |
| 稳定 ID | `REQ-0217` |
| 类型 | `需求`（本地复现能力固化） |
| 优先级 | `P1`（不入既有核心分母） |
| 阶段 | `S0`（登记占位；无独立 Spec） |
| 目标版本 | `—` |
| 授权边界 | **入池 ≠ 立项 ≠ 终稿确权 ≠ 开发授权**。2026-12-11 已明示授权 lucy-scale-init 本机夹具与初始化（见下文）；Lucy 产品运行代码与原草案其余范围未授权；S0 不变；≠ 可上线 |

## 来源与背景

- 2026-12-11 追加授权：按当前全量可见目录低压探查 DDL，少量 seed 覆盖空表/分区等特殊形态，固化可增量刷新的高仿真环境；委托人已明确授权使用已有私有凭据只读采集。执行边界见 Plan §13；原始 DDL 留私有目录，缺原始 DDL 的表单独披露，不把语义快照视为精确物理 DDL。

- 2026-12-11 委托人基于真实 WebUI＋MCP 组合探查，明示要求「在 lucy scale init 补充这些链接和数据脚本，并初始化到 orbstack」。授权本次本机夹具配置/数据脚本与初始化，不含客户配置写入、Lucy 产品运行代码或客户凭据提取；落位改为既有持久 `lucy-scale-init/targets/`。按 lean 复用 ORC 卷，补双 Catalog／SASL HMS、只读连接和合成 MySQL 数据。S0 保持不变，不将夹具初始化冒称产品 UAT。详见配对 Plan §12。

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

## 2026-12-11 本机夹具增量执行结果

已在持久 `lucy-scale-init/targets/orbstack-customer-combination/` 补双 Catalog/SASL HMS/KDC、只读 Doris/MySQL、13 连接片段及合成语义生成器，并完成 OrbStack 初始化。复用旧 ORC 卷，三 Catalog 的 11 张 ORC 表原始行多重集一致，MySQL 11 Schema、Doris 原生、SQLite、拒写及 down 后重启复用通过；配置导出卷按 UID10001 检查可读。入口为 [Compose wrapper](../../../deploy/compose/docker-compose.customer-combination.yml)；持久证据为该 target 的 `notes/2026-12-11-initialization.md` 和 proof/restart JSON。

会话结束已 down 保卷，原 demo 仍 healthy。本次是数据层夹具验证，**不改变 S0、不主张产品 UAT PASS**。HDFS 仍 simple，真实精确版本、Lucy 权限/发布代/工作负载矩阵另验；未改当前 demo 连接、客户系统或 Lucy 产品运行代码。

## 2026-12-11 现场结构覆盖增量

委托人随后授权只读采集已有凭据对应的现场 DDL，并要求低压力、小数据、可持续更新（Plan §13）。本轮冻结13连接、35Schema、3287目录项，取得2247份真实DDL，787项暂用既有Schema快照；253项在本次账号/Catalog/时窗不可见，保留目录缺失状态，不造空表掩盖。缺失回执不证明物理删除，快照结构不冒充物理DDL。

OrbStack现已实际初始化3034对象（Hive2175、Doris61、MySQL754、SQLite44），62037列、8208合成行，覆盖298张空表、1913张分区表。原始现场行未保存或作为seed；源端只读且限速，原始DDL仅保存在同步区外私有runtime。入口 [customer-site Compose wrapper](../../../deploy/compose/docker-compose.customer-site.yml)，持久 `lucy-scale-init/targets/orbstack-customer-combination/SITE-README.md` 与 `scripts/02-site.sh` 提供采集、结构差异、生成、增量初始化、逐值校验和down。结构漂移拒绝静默覆盖。

这只是本机工程环境增量，**S0及产品UAT状态不变**。finance认证/marketingapi网络、787项真实DDL、现场精确版本及HDFS安全形态仍有缺口；完整执行证据见该target的 `notes/2026-12-11-site-replica.md`。

本机验证：3034对象逐表限定读取及类型归一多重集对账通过，代表性空分区查询96次；保卷down/up后全部3034物理对象仍在，34个连接/格式/空表代表对象再验通过。四项seed/防误判回归通过，13连接/35Schema配置导出及UID10001读取检查通过。首次五张整数分区seed失败和一次内存水位取消均保留，修正/重试成功不抹掉历史错误。

委托人明确此事为长期任务，持续跟进客户连接/结构/配置变化。维护总入口已登记在坚果云 `lucy-scale-init/CUSTOMER-ALIGNMENT.md`，当前基线由target `CURRENT.json`指向；`runs/20261211-customer-baseline/`冻结复用代码/Compose、前后合成seed、脱敏证据和文件哈希，提供离线核查入口。Python环境改为同步区外私有目录，不依赖inbox存活。私有凭据/原始DDL/数据卷仍不进入同步区；本地文件完整性不等于坚果云远端上传完成。后续每次新RUN保留增删改、未对齐项及验证/清理结果，不覆盖历史记录。

Git侧对应版本由 [customer-site-assets.lock.json](../../../deploy/compose/customer-site-assets.lock.json) 绑定：记录坚果云180项文件索引、前后代码快照、合成seed归档及CURRENT的SHA256。坚果云目录不是Git仓库；脚本/seed留在该工作区，Git提交Compose入口、任务记录和哈希绑定。后续刷新新建run，核验完成后更新锁文件，不修改旧run。
