# LUCY-049 Docker 端到端补测报告

| 元数据 | 内容 |
|---|---|
| 文档名称 | LUCY-049 MySQL / Doris schema-structure 修复 Docker 端到端补测报告 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-27 |
| 撰写人 | KSXC |
| 委托人 | zhangxingchen |
| 基于材料 | `20261225-zhaomin-MySQL准备表结构无法列出表` 现场故障目录；`main` 提交 `6965a74c3`（LUCY-049 修复）与 `c08e3c752` |
| 适用范围 | LUCY-049 修复在发布前的隔离 Docker 活库端到端复测，不替代客户现场 0.44.2 复测 |
| 输出位置 | `/Users/zhangxingchen/Projects/project-lucy/docs/reviews/2026-12-27-lucy049-docker-verification.md` |

## 结论

**PASS**。在 `main` HEAD `c08e3c752`（版本 `0.45.0`，`gitDirty=false`，KTX `0.16.0`）的隔离 Docker 环境中，对真实 MySQL 8.0.46 与真实 Doris 2.0.14 活库执行端到端复测：

- `POST /api/connections/:connId/schema-structure`（仅 `schema`，即事故页面「准备表结构」第一步）返回 HTTP 200，列出 4 张对象：2 张 `BASE TABLE` + 2 张 `VIEW`。
- 勾选普通表与视图后读取字段返回 HTTP 200，2 张表共 8 列，YAML 包含 `amount`、`qty`。
- `live-tables` 同样返回 4 张对象，且 `readChannel=metadata`（不再回退 `ktx_fallback`）。
- 元数据通道仍拒绝未授权谓词 `table_type IN ('BASE TABLE', 'SYSTEM VIEW')` 与尾随 `; DROP TABLE` 注入语句。
- 旧语法 `table_type = 'BASE TABLE'` 仍被接受，向后兼容未被破坏。

## 证据环境

| 项 | 值 |
|---|---|
| 候选代码 | `main` @ `c08e3c7522f6c0cf489d0a5c5fcbd9000da41e19` |
| 产品版本 / 通道 | `0.45.0` / `preview` |
| 构建镜像 | `project-lucy:lucy049-verify`，image `sha256:25b340191bfcd8e3a40561c063480a8634892ed6c2bbb8e315051d3fa09a2a53` |
| 运行容器 | 隔离 Compose 项目 `lucy049-verify`，WebUI 端口 `56176` |
| MySQL | 官方 `mysql:8.0` 镜像，服务端版本 `8.0.46`，临时 schema `dm` / `dm_doris` |
| Doris | `selectdb/doris.fe-ubuntu:2.0.14` + `selectdb/doris.be-ubuntu:2.0.14`（本机 arm64 原生镜像），schema `dm_doris_real` |
| 账号 | 临时 owner `lucy049-owner`；数据库用户 `lucy`；未使用任何客户凭据 |
| 证据目录 | `docs/reviews/evidence/2026-12-27-lucy049-docker-verify/` |

测试对象均由测试 SQL 创建：`orders`、`order_items` 两张普通表，`v_orders`、`v_order_items` 两张视图。

## 复测结果

| 用例 | 入口 | 结果 |
|---|---|---|
| MySQL 连接测试 | `POST /api/connections/lucy049-mysql` | PASS，`testStatus=ok` |
| MySQL 列名 | `POST /api/connections/lucy049-mysql/schema-structure` `{schema:"dm"}` | PASS，HTTP 200，`tableCount=4`，`namesOnly=true`，含 `orders` / `v_order_items` |
| MySQL 字段 | 同上 `{schema:"dm", tables:["orders","v_order_items"]}` | PASS，HTTP 200，`tableCount=2`，`columnCount=8` |
| MySQL 库内表清单 | `GET /api/connections/lucy049-mysql/live-tables?...&schema=dm` | PASS，4 张，`readChannel=metadata`，与 `schema-structure` 一致 |
| Doris 连接测试 | `POST /api/connections/lucy049-doris-real`（`engine=doris`，Doris 2.0.14） | PASS，`testStatus=ok` |
| Doris 列名 | `POST /api/connections/lucy049-doris-real/schema-structure` `{schema:"dm_doris_real"}` | PASS，HTTP 200，`tableCount=4`，`namesOnly=true`，含视图 |
| Doris 字段 | 同上 `{schema:"dm_doris_real", tables:["orders","v_order_items"]}` | PASS，HTTP 200，`tableCount=2`，`columnCount=8` |
| Doris 库内表清单 | `GET /api/connections/lucy049-doris-real/live-tables?...&schema=dm_doris_real` | PASS，4 张，`readChannel=metadata`，与 `schema-structure` 一致 |
| 语法白名单（MySQL / Doris 容器内） | `openMetadataChannel` 执行 `table_type IN ('BASE TABLE','VIEW')` | PASS，返回 `order_items`、`orders`、`v_order_items`、`v_orders` |
| 语法白名单（旧语法） | `openMetadataChannel` 执行 `table_type = 'BASE TABLE'` | PASS，返回 `order_items`、`orders` |
| 语法白名单（拒绝用例） | `SYSTEM VIEW` 谓词 / 尾随 `; DROP TABLE` | PASS，均抛 `Unsupported catalog statement` |

## 原始证据

| 文件 | 内容 |
|---|---|
| [`e2e-result.json`](evidence/2026-12-27-lucy049-docker-verify/e2e-result.json) | MySQL 与模拟 Doris 引擎连接的 HTTP 端到端结果 |
| [`doris-e2e-result.json`](evidence/2026-12-27-lucy049-docker-verify/doris-e2e-result.json) | 真实 Doris 2.0.14 的 HTTP 端到端结果 |
| [`channel-check-mysql.txt`](evidence/2026-12-27-lucy049-docker-verify/channel-check-mysql.txt) | MySQL 元数据通道允许 / 拒绝用例输出 |
| [`channel-check-doris.txt`](evidence/2026-12-27-lucy049-docker-verify/channel-check-doris.txt) | Doris 元数据通道允许 / 拒绝用例输出 |
| [`health.json`](evidence/2026-12-27-lucy049-docker-verify/health.json) | 复测时 `/api/health` 原始响应 |
| [`identity.txt`](evidence/2026-12-27-lucy049-docker-verify/identity.txt) | 镜像 ID、BUILD_REVISION、VERSION |
| [`build-receipt.json`](evidence/2026-12-27-lucy049-docker-verify/build-receipt.json) | 镜像构建回执（git SHA / image ID） |
| [`install-verify.json`](evidence/2026-12-27-lucy049-docker-verify/install-verify.json) | 候选镜像安装身份校验 |

## 边界与说明

- 本轮是 API 端到端复测，使用与页面相同的 `POST /api/connections/:connId/schema-structure` 接口；未做浏览器点击验收。
- MySQL 覆盖 `8.0.46`；Doris 覆盖客户同代基线 `2.0.14`（本机 arm64 原生镜像）。
- 复测使用的两条连接均由测试临时创建，复测结束后已清理容器与临时卷；未触碰任何客户实例或既有 demo 数据。
- Docker 宿主机 `vm.max_map_count` 曾为启动 Doris BE 临时调至 `2000000`，清理阶段已恢复为 `262144`。
- 客户现场 0.44.2 的最终闭环仍需拿到包含本修复的发布包后，在同连接、同 Schema 上复测。
