# 共享夹具

- 使用 `lean` 档，复用 Docker／OrbStack `lucy-doris-sim` 及已有 Doris→Hive 四分区。启动后先核对 Doris 后端、MCP 和既有语义状态。[档位 SOT](../../scale-baseline.md#0-环境档位选型leanscale)
- 共用交互、集成、字段及行权限负控身份。HDR-01 的同形请求冻结为：身份类型 `integration`；连接 `doris-hive-part`；来源 `detail_dt`；分区列 `dt`；字段 `detail_dt.id`、`detail_dt.city`、`detail_dt.amount`；无业务度量。`2026-12-07` 为 1,000 行臂（另取 `limit=1`），`2026-12-06` 为 500 行短分区。对照按 `id` 排序。客户现场的连接名和表名不写入本夹具。
- 跨版本保全同一夹具，确需不同镜像，分别记录 Git SHA 与配置。
- 发布失配、授权写和负例在独立卷或专属来源验证，测后清理。P1 复用 20,000 行分区，只补组合键、宽行、重复业务值与数据变化的专用夹具。固定读视图使用真实连接可核验的机制。
- 涉及 FUP 额外表形态、基线构建或真实 Agent 时，照各 FUP 原前置补齐。

- **REQ-0239 FQ-01–07**：OrbStack Docker lean。复用 Hive 合成明细及本地卷，补建同名物理表与跨连接逻辑短名的最小 Doris 哨兵夹具，按表、行、列拆分授权对照。 [正式跑次](runs/2026-12-10-req0239-orbstack/report.md)
