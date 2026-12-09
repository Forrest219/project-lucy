# Lucy 复现栈固化设计草案：SelectDB + hive / hive_jd（Kerberos）组合

| 元数据 | 内容 |
|---|---|
| 文档名称 | SelectDB + hive / hive_jd（Kerberos）组合复现栈固化设计草案 |
| 文档类型 | Plan（设计草案，未立项） |
| 版本 | v0.2-draft |
| 状态 | 草稿；未终稿确权；未获开发授权 |
| 撰写日期 | 2026-12-09 |
| 关联需求 | [REQ-0217](../backlog/entries/REQ-0217-selectdb-hive-kerberos-repro-stack.md)（S0，未获开发授权） |
| 基于材料 | `inbox/doris-lab/`（compose.doris-2.0.14.yml、krb-lab/、seed-hive-jd-sim.sql、seed-hive-jd-shapes.sql、repro-hive-jd.mjs、krb-fingerprint.mjs、evidence/）、`deploy/compose/docker-compose.uat-hive-local.yml`、`scripts/uat/seed-large-schema-fixtures.sh`、2026-11-18 两份错题登记与指纹字典 |
| 授权边界 | 本草案只做落位设计；**未获开发授权前不迁移文件、不写正式 compose** |
| 验收 | 见 §4 S0 基线 V1–V5；2026-12-09 V1–V4 PASS、V5 未执行 |

## 1. 目标与非目标

目标：把 2026-11-18 的临时实验栈固化为仓库正式资产，使任何开发者在 Apple Silicon Mac（OrbStack / Docker Desktop）上通过少量命令重建客户现场同形组合：Doris（SelectDB 组织镜像 2.0.14）+ 外部目录 `hive`（非 Kerberos HMS）+ 外部目录 `hive_jd`（Kerberos HMS）。

非目标：客户交付形态；修改 Lucy 运行代码；替代 `docker-compose.doris-hive-uat.yml`（Doris 2.1.7 轻量入口继续保留）。

## 2. 目标拓扑（与 2026-11-18 实验一致）

| 组件 | 镜像 / 主体 | 网络 | 对齐的客户侧对象 |
|---|---|---|---|
| Doris FE | `selectdb/doris.fe-ubuntu:2.0.14`，FE_HOST `172.30.80.2` | `doris_lab`（172.30.80.0/24）+ `lucy-uat-hive`（跨网络连接） | SelectDB FE；`/etc/hosts` 写 `m-4-21` 映射，挂 `krb5.conf` 与 `ocean.keytab` |
| Doris BE | `selectdb/doris.be-ubuntu:2.0.14`，`172.30.80.3` | `doris_lab` | SelectDB BE（SHOW/DESC 不依赖 BE，可后置） |
| 非 Kerberos HMS+HS2 | `apache/hive:4.0.0`（`lucy-uat-hive-hms` / `lucy-uat-hive-hs2`） | `lucy-uat-hive` | 客户 `hive` 目录（IP 直连 HMS） |
| Kerberos HMS | `apache/hive:4.0.0`，容器名 `lucy-krb-hms`，hostname `m-4-21`（principal `hive/_HOST@LAB.TEST` 展开），SASL conf + `hive-m-4-21.keytab` | `lucy-uat-hive` | 客户 `hive_jd` 目录（主机名 + Kerberos HMS） |
| MIT KDC | 自建镜像（Ubuntu + krb5-kdc + faketime），容器名 `kdc-lab` | `lucy-uat-hive` | 客户 Kerberos 域（realm `LAB.TEST`，principal `hive/m-4-21`、`hive/ocean`） |

Catalog 创建语句（对 Doris MySQL 协议 19030）与 2026-11-18 证据一致：`hive` 指向 `thrift://lucy-uat-hive-hms:9083`；`hive_jd` 指向 `thrift://m-4-21:9083`，启用 `hive.metastore.sasl.enabled`、`hadoop.security.authentication=kerberos`、principal `hive/ocean@LAB.TEST`、keytab `/opt/keytabs/ocean.keytab`。

## 3. 落位设计（固化后的仓库结构）

```
examples/doris-kerberos-lab/
  Dockerfile.kdc              # 现 inbox/doris-lab/krb-lab/Dockerfile.kdc（基础镜像改 ARG 可换）
  kdc-run.sh                  # 首启生成 KDC 数据库与两个 principal 的 keytab
  conf/krb5.conf              # REALM LAB.TEST，kdc=kdc-lab:88
  conf/hive-sasl/hive-site.xml
  conf/hive-sasl/core-site.xml
  seed/hive-jd-sim.sql        # 342 张合成表（dim 44 / dw 129 / app 169）
  seed/hive-jd-shapes.sql     # 复杂类型与命名形态表
deploy/compose/
  docker-compose.doris-kerberos-lab.yml   # kdc + doris fe/be + hms-krb 三服务；
                                          # 非 Kerberos HMS 复用 docker-compose.uat-hive-local.yml
scripts/uat/
  setup-doris-kerberos-lab.sh   # 一键 bring-up：网络 → KDC → 非 Kerberos HMS → 种子 →
                                # Derby 元数据复制 → Kerberos HMS → Doris → hosts/krb5/keytab 注入 →
                                # CREATE CATALOG ×2 → S0 基线验证
  verify-doris-kerberos-lab.sh  # 复验：双 catalog SHOW TABLES + 冷表 DESC + KDC ISSUE 计数
  teardown-doris-kerberos-lab.sh
docs/runbooks/doris-kerberos-lab.md      # 使用说明 + 故障注入指南（反向解析/时钟/密钥/慢 HMS）
```

设计要点：

1. **keytab 不入库**：由 `kdc-run.sh` 在容器首启时生成并输出到 compose 卷；脚本把 keytab 从卷内复制进 Doris FE 与 Kerberos HMS。runbook 声明凭据仅限本机实验。
2. **元数据一致性**：先对非 Kerberos HMS 跑全部种子，再复制 Derby `metastore_db` 给 Kerberos HMS（与 11-18 形态一致）；setup 脚本内置该步骤，避免双份种子漂移。
3. **种子入库**：`seed-hive-jd-sim.sql`（342 张）与 `seed-hive-jd-shapes.sql` 迁入 `examples/`；`uat_scale_hive`（600+5）由既有 `scripts/uat/seed-large-schema-fixtures.sh hive` 提供，不重复造轮子。
4. **Doris FE 注入步骤脚本化**：`docker network connect`、写 `/etc/hosts`（`m-4-21`）、挂 `krb5.conf` 与 `ocean.keytab` 后重启 FE 进程——这些是 11-18 手工完成、无 compose 表达的动作，必须落成脚本。
5. **镜像拉取韧性**：setup 脚本复用 `pull-all.sh` 的重试模式（Docker Hub 直连有间歇 reset，实测带重试可通）。
6. **资源水位**：全栈约 8GB Docker 内存；runbook 注明与 demo 栈并存时的取舍（可先停 BE，SHOW/DESC 不依赖 BE）。

## 4. 验收门禁（S0 基线）

| 编号 | 内容 |
|---|---|
| V1 | `SHOW CATALOGS` 含 `hive` 与 `hive_jd` |
| V2 | `hive.dw` 表数 129、`hive_jd.app` 表数 175（169 sim + 6 shapes；`SHOW TABLES` 走通两个 HMS；2026-12-09 实测快照） |
| V3 | 冷表 `DESC hive.dw.dw_sim_001_i_h` 与 `DESC hive_jd.app.app_ad_sim_001_stat_i_d` 成功 |
| V4 | KDC 日志在 V3 期间出现 `hive_jd` 侧 `TGS_REQ … ISSUE`（证明确实走了 Kerberos） |
| V5 | teardown 后重跑 setup 全流程幂等（keytab 重新生成、catalog 重建） |

## 5. 故障注入保留（复现价值的核心）

固化脚本保留 11-18 指纹字典的四类注入能力，作为可选 `--fault <scene>` 参数：

| 场景 | 注入方式 | 预期指纹 |
|---|---|---|
| S1 反向解析 | 移除 FE hosts 映射后 `REFRESH CATALOG hive_jd` | Doris `Unknown database 'default_cluster:app'` / KDC `Server not found` |
| S3 时钟偏差 | KDC 容器 `FAKETIME=+10m` 重启后 REFRESH | KDC `Clock skew too great` |
| S4 密钥不一致 | KDC 重置 principal，HMS 用旧 keytab 重启 | HMS 启动即退出，Doris 连接失败 |
| S5 HMS 慢 | `docker pause lucy-krb-hms` 30s 后冷读 | Doris 最终成功、Lucy 侧超时（对齐客户现象） |

## 6. 开工前置

- REQ-0217 已入常青需求池（S0）；本 Plan 为 v0.2-draft，未终稿确权、未获开发授权。
- 立项前需委托人明确：资产是否从 `inbox/doris-lab/` 迁入 `examples/doris-kerberos-lab/`；是否纳入版本列车；是否允许新增 `deploy/compose` 与 `scripts/uat` 文件。
- 环境前置：Apple Silicon + OrbStack/Docker；Docker 内存约 8GB；VM `vm.max_map_count=2000000`；容器 `nofile≥65535`；Docker Hub 拉取带重试。
- 凭据前置：Lucy WebUI 地址与登录凭据文件（当前缺失）；keytab 仅限本机实验，不入库、不打印。
- 现有非 Kerberos HMS 复用 `docker-compose.uat-hive-local.yml`，不得破坏其默认端口与已有数据。

## 7. 实施分解（预估 2–3 人日，待立项授权）

| 步骤 | 产出 | 预估 |
|---|---|---|
| P1 资产迁移 | `examples/doris-kerberos-lab/` + 种子入库 + `docs/backlog/` 关联更新 | 0.5 日 |
| P2 compose + setup 脚本 | `docker-compose.doris-kerberos-lab.yml` + `setup/verify/teardown` 三脚本 | 1 日 |
| P3 runbook + 验证 | runbook + V1–V5 逐条实测 + 故障注入 `--fault` | 1 日 |
| P4 收口 | 需求池阶段推进、错题本关联回填、（如需）DIV-SH 跑次 | 0.5 日 |

## 8. 实施预演发现（2026-12-09）

在现有 OrbStack 一次性栈上复跑 S0 与故障注入后，固化设计需吸收以下约束：

1. **BE 启动门槛必须前置**：OrbStack VM `vm.max_map_count` 需 ≥2000000，BE 容器 `nofile` 需 ≥65535；缺失时 BE 启动即退出，FE 侧只报 `NoRouteToHostException`。setup 脚本应在 `up` 之前完成 sysctl/ulimit 设置。
2. **后补 compose 参数会重建 FE**：给 BE 追加 `ulimits` 触发 `docker compose up -d be` 连带重建 FE，容器内 catalog、hosts、krb5.conf、keytab 全部丢失。setup 必须一次性带齐参数；FE 注入步骤应设计为可重复的全量恢复，而不是增量补丁。
3. **hosts 回填不能热恢复**：S1 触发后仅追加 `m-4-21` 不足以恢复，JVM 缓存了反向解析结果；恢复顺序必须是“重启 FE → 注入 hosts → 不再重启”。runbook 的 S1 恢复步骤需按此修正。
4. **SELECT 不能作为健康检查**：sim/shapes/large-schema 种子均为纯元数据表，`SELECT` 报 `bucket is null/empty` 属预期；V1–V4 应坚持 `SHOW CATALOGS` / `SHOW TABLES` / `DESC`。`information_schema.tables` 不覆盖外部 catalog。
5. **S5 的 Doris 侧不是快速失败**：HMS 暂停后冷表 `DESC` 阻塞 ≥40s（客户端超时），`unpause` 后成功；runbook 预期指纹应写“阻塞而非立即报错”。
6. **Lucy 侧对照缺少前置**：WebUI 55176 无响应，登录凭据文件缺失，`repro-hive-jd.mjs` / `krb-fingerprint.mjs` 无法运行；P3 验证前需先补齐连接与凭据。
7. **Hive 4 命名限制会截断 shape 种子**：`col.dot` 列名与中文表名 `日活明细` 不被接受，beeline 默认在首条错误处中断，历史上只落了 1/6 shape。修正版需用 `col_dot`、`app_daily_detail_i_d`（保留中文列名），并注意未加引号的混合大小写表名会被 lowercase；Kerberos 侧需用临时非 SASL HMS/HS2 挂载同一 Derby 补种，避免把 `uat_scale_hive` 带入 `hive_jd`。

## 9. 完成定义

- P1 资产迁移：`examples/doris-kerberos-lab/` 含 KDC 镜像、`kdc-run.sh`、SASL 配置、两份种子 SQL；删除 `inbox/` 资产后仍可重建。
- P2 一键脚本：`setup / verify / teardown` 三脚本；`setup` 从零到 V1–V4 全绿；`teardown` 后重跑幂等（V5）。
- P3 runbook：覆盖 §4 已知坑与 S1/S3/S4/S5 故障注入，每场景写明预期指纹与恢复步骤。
- P4 收口：REQ-0217 按 DEVELOPMENT 推进阶段、测试台按需登记、错题本回填。
- 不要求：客户交付形态、Lucy 运行代码改动、Doris/Hive 版本升级。

## 10. 风险

- **资产迁移触碰运行面**：新增 compose／脚本属交付资产扩展；若涉及导航或运行代码需另行授权，本 Plan 不覆盖。
- **镜像漂移**：Docker Hub 间歇 reset，且 tag 必须固定（2.0.14／4.0.0），禁止 latest。
- **FE 状态丢失**：后补 compose 参数会重建 FE，catalog／hosts／keytab 一并丢失；setup 必须一次性带齐 BE 参数。
- **hosts 与 JVM 缓存**：S1 恢复必须重启 FE；脚本需保证“hosts 注入在最后、之后不重启”。
- **种子表被误当数据栈**：纯元数据表不支持 `SELECT`；健康检查只用 `SHOW`/`DESC`。
- **凭据泄漏**：keytab 只在本地卷生成，不入库、不出现在日志与交付件。
- **内存竞争**：与 demo 栈并存约 8GB；可停 BE，SHOW/DESC 不依赖 BE。

## 11. Changelog

| 版本 | 日期 | 说明 |
|---|---|---|
| v0.2-draft | 2026-12-09 | 补入实施预演发现（BE 门槛、FE 重建副作用、hosts 热恢复、SELECT 限制、S5 阻塞、Lucy 前置、Hive 4 shape 命名限制）；V2 基线更新为 175 |
| v0.1-draft | 2026-12-09 | 初稿：基于 2026-12-09 OrbStack 复现评估与 2026-11-18 实验资产清点形成落位设计 |
