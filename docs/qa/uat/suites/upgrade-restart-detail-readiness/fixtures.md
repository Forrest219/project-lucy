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
