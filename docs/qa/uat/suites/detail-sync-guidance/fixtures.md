# 夹具 — `UAT-SUITE-DETAIL-SYNC-GUIDANCE`

| 项 | 值 |
|---|---|
| 档位 | `lean`（最低充分档；不启用 `target-10k`） |
| Compose | `deploy/compose/docker-compose.demo.yml`，隔离项目名 `lucy-uat-req0212` 与独立端口；结束 `docker compose down` 保卷 |
| 镜像 | 候选 `project-lucy:demo`（记录完整 SHA、`gitDirty=false`）；改前对照使用独立基线镜像/标签并记录 SHA |
| 语义目录 | 复用 `examples/docker-demo/project-template/semantic-layer/demo-mysql/_schema/dataforai.yaml` 及 demo 种子，必要时在隔离栈内新增小型测试来源/表（不入库） |
| 身份 | 管理员（语义发布/重建索引权限）＋普通查看者（无发布权限）＋纯 MCP 业务 Agent；临时短期凭据仅存隔离栈与 `inbox/req0212-uat/`，跑后撤销 |
| WebUI 验收 | 真实前台 Chrome 1440×900，浏览器与 API 耗时分列；截图与网络记录落 runs |

## 夹具要素

1. 未同步新表/保存 Manifest 后未点击同步的发布权威未证明状态（`index_not_synced`）。
2. `recovery_open`/执行层未确认 / 服务代次不一致的可控注入或状态构造（覆盖 `recovery_pending`、`execution_unconfirmed`、`generation_mismatch`）；若某类在隔离栈不可构造，登记对应 BLOCKED/缺口，不得以单测主张 S5 PASS。
3. `grain_not_exposed`/`no_grain`/`detail_grain_internal_error` 等其他明细拒绝对照夹具（验证不混淆、不被改写）。
4. 管理员/非管理员 WebUI 账号与真实前台会话。
5. 改前/候选各自独立数据卷或不可变快照，避免同步/权限编辑污染 MIP 对照。

## 未覆盖 / 限制

- `REQ-0212` v1.0 已授权并按[联合跑次范围](suite.md)收口。独立 DSG 仍为 NOT RUN，尚无本套件的冻结夹具和实跑记录。
- 若候选未包含 `REQ-0284` 公共信封载体，本套件对应字段断言依赖联合合入顺序，须在跑次标注。
