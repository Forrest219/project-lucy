# UAT-SUITE-REQ0235-OPS-EVIDENCE-DETAIL-OBSERVABILITY — 夹具

| 项 | 值 |
|---|---|
| 档位 | **lean**（最低充分档）；不主张 scale／target-3m／target-10k |
| 数据源 | docker-compose demo 自带 MySQL `demo-mysql`（`dataforai.superstore_orders`／`superstore_people`／`superstore_sales` 等 demo 种子） |
| 管理入口 | WebUI API（引导 owner 管理员；凭据仅本地 0600，未入库） |
| 角色 1 | `r263_full`：demo-mysql 三表全量只读、明细工具齐备；用于无度量明细／带度量／审计臂 |
| 角色 2 | `r263_limited`：仅 `superstore_people`（未授权来源对照，归一化防越权） |
| 角色 3 | `r263_rowpol`：`permission_model_version: 2`，`superstore_orders` `row_access: scoped`，谓词 `region = East` |
| 运维 Agent | `r235_ops_agent` 绑定系统角色 `lucy_ops_reader`（ops-evidence ensure 写入），用于 `lucy-ops` 查询与 SC-01 reload 臂 |
| 发布基线 | `POST /api/semantic-assets/reindex {force:true}`；确认 `GET /api/semantic-assets/publish-authority` 为 `proven`／generation 1 |
| 故障注入 | 仅临时操作隔离栈 `.ktx-ui` 文件与 `ktx.yaml` 注释；执行前备份、finally 还原并校验 sha256／内容一致 |
| 清理 | 结束 `docker compose -f deploy/compose/docker-compose.demo.yml -f inbox/.../compose-override.yml -p lucy-uat-req0263-0235 down`（保卷）；临时角色／Agent／Token 仅存在于隔离 named volume，凭据不入库；`project-lucy:demo` 标签维持原镜像 |
