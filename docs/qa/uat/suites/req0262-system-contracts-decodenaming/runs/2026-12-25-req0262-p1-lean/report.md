# UAT-SUITE-REQ0262-DECODENAMING 跑次报告（2026-12-25 lean / Wave P1）

- **套件**：`UAT-SUITE-REQ0262-DECODENAMING`（`REQ-0262` **Wave P1**；接续已合入的 Wave P0；Wave P2 SQLite 物理列留远期 Backlog）
- **环境档位**：隔离 Docker `lean`（`deploy/compose/docker-compose.demo.yml` + 可写 evals 卷覆盖，项目名 `lucy-req0262-p1-uat`，镜像 `project-lucy:req0262-p1-uat`，MySQL 8.4 `demo-db`）
- **驱动脚本**：[`scripts/uat/req0262-wave-p1-uat.mjs`](../../../../../../scripts/uat/req0262-wave-p1-uat.mjs)
- **结构化证据**：[`summary.json`](summary.json)
- **结论**：**PASS（6/6 用例组、40/40 断言全 PASS；≠ 可上线）**

## 1. 逐项实测结果

| 用例 | 关联 SC | 判定 | 明细 | 说明 |
|---|---|---|---:|---|
| `P1-01` | SC-04 | PASS | 3/3 | `GET /api/version` 与 `GET /api/health` 均返回 200 且双写 `productVersion === lucyVersion === "0.44.2"` |
| `P1-02` | SC-02 | PASS | 17/17 | Fastify `X-Gateway-Bootstrap-Token` 与 MCP 入口 `X-Gateway-Turn-Id` / `X-Gateway-Session-Id` / `X-Gateway-Platform` 单传新/单传旧/同值双传全通过；异值双传 fail-closed 返回 `400 AMBIGUOUS_PROTOCOL_HEADER` 且响应体零回显原始值 |
| `P1-03` | SC-02 | PASS | 3/3 | Eval 套件下载双写 `X-Eval-Suite-Id` / `X-Eval-Suite-Hash` / `X-Eval-Runner-Command` 与 `X-Lucy-*`；审计导出双写 `X-Audit-Export-Row-Count` 与 `X-Lucy-Export-Row-Count` |
| `P1-04` | SC-03 | PASS | 8/8 | 登录仅签发 `console_admin_session`；仅携带旧 `lucy_admin_session` 访问 `/api/auth/status` 与 `/api/admin/admins` 无感续接；双 Cookie（有效新 + 无效旧）fail-closed 返回 401 且 `Set-Cookie` 双清；`POST /api/auth/logout` 同时清除新旧双 Cookie，重放旧 Cookie 返回 401 |
| `P1-05` | SC-08 | PASS | 4/4 | 纯 MCP 无度量明细查询（`data_query_run`）成功返回；编译 SQL 使用中性 `_detail_row_count`（零 `_lucy_detail_count`）；最终返回 `headers`（`["region"]`）与 `rows` 完整剥离技术列零泄漏 |
| `P1-06` | SC-09 | PASS | 5/5 | 修改 `branding.yaml` 产品名与 `brandSlug` 后版本键、Cookie 名与协议头冲突信封 100% 恒定，结束后恢复原品牌配置 |

## 2. 边界与回收

- 敏感凭据（bootstrap token、管理员密码、Agent Token）仅留内存，未写入跑次目录。
- Wave P2（SQLite 物理表列名、内部 UDS 线头与测试脚手架头）属远期无锁演进范围，不在本轮声称完成。
- 环境回收：`docker compose -f deploy/compose/docker-compose.demo.yml -p lucy-req0262-p1-uat down` 已执行（保留 named volume），临时覆盖文件与 bootstrap token 已清理。
