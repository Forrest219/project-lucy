# UAT-SUITE-OPS-CA-WIKI 跑次报告（2026-12-25 lean / 纯 MCP + 真实前台 Chrome）

- **套件**：`UAT-SUITE-OPS-CA-WIKI`（`REQ-0175`：配置助手 C1a Wiki 正文 MCP + 同波 `gov_wiki_access_apply`）
- **环境档位**：隔离 Docker `lean`（`deploy/compose/docker-compose.sqlite-demo.yml`，项目名 `lucy-req0175-uat`，镜像 `project-lucy:req0175-uat`）
- **结构化证据**：[`report.json`](report.json)
- **结论**：**PASS WITH FINDINGS（15/16 PASS，0 BLOCKED；`CAW-09` 夹具缺口如实保留）**

## 1. WebUI 前台浏览器证据（`CAW-11/16`，SC-11 / SC-16）

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| WebUI 证据 | 前台 | 455.05–1228.85 ms | 101.96 ms |

- `/wiki`（library 态）：`open-wiki-library` = `455.05 ms`（`visibilityState: visible`、`hasFocus: true`），`wiki-upload-button` 可见。
- `/wiki?key=...`（loaded 态）：`open-wiki-page` = `875.51 ms`（`visibilityState: visible`、`hasFocus: true`），`wiki-upload-replace-button`、`wiki-edit-button`、`wiki-version-button`、`wiki-manage-access-button` 全部可见。
- 上传覆盖（`ui-upload-replace`）：`1228.85 ms`（`/api/wiki/upload/preview` HTTP 200 + `/api/wiki/upload/commit` HTTP 200）；独立 API 复读 `api-read-after-ui` = `101.96 ms`。
- 消费者经原对象 ACL 搜索并读取更新后正文：**PASS**；未授权身份读取被拒：**PASS**。

## 2. 首轮 UAT 发现与修复闭环

1. **`CAW-17`（真实产品缺陷，已修复并重建镜像）**：`webui/server/proxy/acl.ts` 中 `roleOpsToolNames` 原先仅对 `spec?.probe` 校验 `managedAssetKinds` 覆盖，导致跨 grant 拼接时 `gov_wiki_content_apply` 泄漏进 `tools/list`。已改为 `(spec?.probe || spec?.wikiScoped)` 同步 fail-closed 校验；复测 `CAW-17` **PASS**（且 `CAW-06` 更早被护栏以 `ops_not_granted` 拒绝）。
2. **`CAW-04`（UAT 断言口径）**：`GET /api/wiki/:key` 对缺失文件返回编辑占位空对象（`rawMarkdown === ""`），已修正 `apiGetWiki` 判 `null`；复测 `CAW-04` **PASS**（整批拒绝、零写入）。
3. **`CAW-11/16`（UAT 断言口径）**：`wiki-upload-button` 仅在 `/wiki` 列表态（`library`）渲染，其余 4 入口在文档态（`loaded`）渲染；已分步核验通过；并修正未授权消费者 token 标签名笔误。

## 3. 全量用例结果（16 项）

| 用例 | 判定 | 耗时 | 说明 |
|---|---|---:|---|
| `CAW-R0` | PASS | 6 ms | 健康与鉴权前置 |
| `CAW-01` | PASS | 1570 ms | 工具可见性与未授权直调拒绝 |
| `CAW-02` | PASS | 1340 ms | 正文 upload/create/update/restore |
| `CAW-03` | PASS | 2707 ms | 过期 expected 冲突与正文工具禁改 ACL |
| `CAW-04` | PASS | 1387 ms | 作用域栅栏、反枚举、路径穿越/symlink、整批原子拒绝 |
| `CAW-05` | PASS | 1233 ms | 对象 ACL 工具（`gov_wiki_access_apply`） |
| `CAW-06` | PASS | 2081 ms | 正文与 ACL 分授及拼接拒绝（`ops_not_granted` / `ops_grant_unmatched`） |
| `CAW-07` | PASS | 157 ms | Operator 越权拒绝 |
| `CAW-08` | PASS | 887 ms | 精确 key / 前缀边界 |
| `CAW-09` | **FINDING（FAIL）** | 0 ms | `sqlite-demo` 模板无业务 `demo-mysql` 连接（`demo_agent` `role_resolution_failed`）；且临时构造的 `lucy-ops` `self` 目录角色预览返回 `400 INVALID_ROLE`。待在带业务 DB 的 `demo` 栈补跑该对照臂。 |
| `CAW-10` | PASS | 213 ms | §5.2.1 写权扩展保留原 Key |
| `CAW-11/16` | PASS | — | 真实前台 Chrome 主路径回归 + 消费者检索读取 + 未授权拒绝 |
| `CAW-12` | PASS | 0 ms | 兼容与静态护栏 |
| `CAW-14` | PASS | 1135 ms | 目标角色上限与 `private → public` |
| `CAW-15` | PASS | 830 ms | TOCTOU / 幂等重放 |
| `CAW-17` | PASS | 4133 ms | 拼接身份拦截、合法双角色（Explorer + content write）与首授撤权门禁 |

- 脱敏核验：`report.json` 不含任何 Token、Cookie、密码明文。
- 环境回收：`docker compose -f deploy/compose/docker-compose.sqlite-demo.yml -p lucy-req0175-uat down` 已执行（保留 named volume）。
