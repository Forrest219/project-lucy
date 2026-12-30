# 夹具 — `UAT-SUITE-UPGRADE-RESTART-DETAIL-READINESS`

| 项 | 值 |
|---|---|
| 档位 | `lean`（最低充分档；不启用 `target-10k`） |
| Compose | `deploy/compose/docker-compose.demo.yml`，隔离项目名 `lucy-uat-req0286` 与独立端口；结束 `docker compose down` 保卷 |
| 镜像 | 候选 `project-lucy:demo`（记录完整 SHA、`gitDirty=false`）；改前对照使用独立基线镜像并记录 SHA |
| 语义目录 | 复用 demo 语义层模板与 named volume；在隔离栈构造 QA–043–B6EE54B1 同构态（待发布 0 但发布权威未证明、陈旧时间戳、部分未加载连接、`recovery_open`） |
| 身份 | `owner｜operator` 管理员＋纯 MCP 业务 Agent；临时短期凭据跑后撤销（站点无独立 viewer 只读角色，见 2026-12-20 D2 裁定） |
| WebUI 验收 | 真实前台 Chrome 1440×900，浏览器与 API 耗时分列；截图与网络记录落 runs |

## 未覆盖 / 限制

- 2026-12-20 本套件已执行并 PASS（Wave 1/2 两轮隔离 Docker lean 跑次）；保留边界：F-03 既有健康/运行状态路径字段脱敏另案评估、F-04 demo 模板夹具另案修复；普通查看者只读站点角色不在现有角色模型内，另案立项。

<a id="upgrade-0451"></a>

## v0.45.1 · LUCY-027 · URD-11～13

构造合成用例。MySQL 组覆盖会话、字符集、TLS、参数绑定和配置不一致。其他引擎组覆盖带日期分区过滤的 Hive 及 Doris。独立对照覆盖重复行、单行和真值零行。按夹具定义逐槽核对连接族、列类型与原请求形状，保留脱敏对应表。MySQL 及重复行对照插入两条投影相同但物理键不同的可见行，单行对照仅插入一条可见行，零行对照不插入可见行。各组另加一条不可见行。固定 limit=2，过滤或排序保证预期可见行命中，独立真值含重复次数。缺少等价配置证明时不得臆造，合成分支只能证明机制。
