# 共享夹具

- **版本边界**：本轮锁定 Doris `2.0.14`。只把该版本支持的插件及对应场景列入 UAT。该版本不支持的插件场景不计入验收范围，也无需初始化对应数据。每次跑次记录 Doris 实际版本。 [支持形态取证](../../../../reviews/2026-12-10-req0237-hive-support-shape-spike.md)
- **环境准备**：OrbStack 数据环境由坚果云 `WIP@坚果云/lucy-scale-init` 维护。本机入口是 `/Users/zhangxingchen/Nutstore Files/WIP@坚果云/lucy-scale-init`。使用 `lean` 档，先核对 Doris 后端、MCP、语义状态和所需数据。已有夹具直接复用，只对验收范围内缺失的服务或数据按对应 target 补齐。复验通过后执行产品 UAT。 [档位 SOT](../../scale-baseline.md#0-环境档位选型leanscale)
- 共用交互、集成、字段及行权限负控身份。HDR-01 的同形请求冻结为：身份类型 `integration`；连接 `doris-hive-part`；来源 `detail_dt`；分区列 `dt`；字段 `detail_dt.id`、`detail_dt.city`、`detail_dt.amount`；无业务度量。`2026-12-07` 为 1,000 行臂（另取 `limit=1`），`2026-12-06` 为 500 行短分区。对照按 `id` 排序。客户现场的连接名和表名不写入本夹具。
- 跨版本保全同一夹具，确需不同镜像，分别记录 Git SHA 与配置。
- 发布失配、授权写和负例在独立卷或专属来源验证，测后清理。P1 复用 20,000 行分区，只补组合键、宽行、重复业务值与数据变化的专用夹具。固定读视图使用真实连接可核验的机制。
- 涉及 FUP 额外表形态、基线构建或真实 Agent 时，照各 FUP 原前置补齐。
- **REQ-0237 固定视图夹具**：复用坚果云 `lucy-scale-init/targets/orbstack-doris-hive-frozen` 的 `scripts/fixture.py setup` 和 `verify`。专用 Catalog 中的 `detail_exported` 提供四个静态分区，`detail_live` 用于活动变化对照，`detail_fixed` 记录直接读取 HDFS 快照路径的负例。HPT 的 Lucy 工具路径与验收状态由测试台登记。 [夹具验证](../../../../reviews/2026-12-10-req0237-hive-support-shape-spike.md#orbstack-固定读视图夹具)

- **REQ-0239 FQ-01–07**：OrbStack Docker lean。复用 Hive 合成明细及本地卷，补建同名物理表与跨连接逻辑短名的最小 Doris 哨兵夹具，按表、行、列拆分授权对照。 [正式跑次](runs/2026-12-10-req0239-orbstack/report.md)

## REQ-0244 ORC 持久夹具

设计与初始化来源：[lucy-scale-init target](</Users/forrest/Nutstore Files/WIP@坚果云/lucy-scale-init/targets/orbstack-hezhou-orc-detail/README.md>)。入口为 `deploy/compose/docker-compose.hezhou-orc-uat.yml`，项目名 `lucy-orc-uat`，lean。主表含非唯一键/205 NULL/完全重复行，库存分区8458与15254总量；35/36列、两级分区、Parquet正控。每批记录生成器与文件指纹，独立Doris真值；旧状态红证与升级后绿证分列。
