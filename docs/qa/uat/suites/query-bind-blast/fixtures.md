# Fixtures — UAT-SUITE-QUERY-BIND-BLAST

## 默认连接

| 用途 | 建议 |
|---|---|
| 好表集合（≥3） | demo-mysql／`dataforai`：`superstore_orders`、`superstore_returns`、`superstore_people`（或隔离栈等价三表） |
| MCP | `http://127.0.0.1:${LUCY_DEMO_PROXY_HOST_PORT:-57881}` |
| WebUI／API | `http://127.0.0.1:${LUCY_DEMO_WEBUI_HOST_PORT:-55176}` |

跑次前经 `lucy_catalog`／`GET /api/sources` 核对三表均启用且可 `lucy_query`。

## 夹具臂（跑次构造；末尾必须还原）

| 臂 | 构造 | 用于 | 还原 |
|---|---|---|---|
| 加表 | 在同一 schema 建空表 `uat_qb_new_table`（无 Manifest） | QB-01 | DROP TABLE |
| 加列 | 对一好表 `ALTER TABLE ... ADD COLUMN uat_qb_extra ...` | QB-02 | DROP COLUMN |
| 坏表 | 备份后 DROP（或 RENAME）一**非**三好表核心的可牺牲源；若必须动 demo 表，用隔离卷副本 | QB-03／06 | 恢复表＋reindex |
| 坏列 | 备份后 DROP／RENAME `superstore_orders.Sales`（或等价被 `sales`／营收类 measure 引用的列；跑次须写死列名） | QB-04 | 恢复列＋YAML 一致 |
| join 坏依赖 | 临时 overlay／Manifest join 指向已删表；或选用已有 join 目标作坏表 | QB-05 | 还原 join／表 |

**纪律**：默认 demo 共享卷上破坏性操作须隔离 project／临时库，或跑次记录写明备份字节／digest；禁止留下永久坏状态。

## 实现未落地时

正式跑次须 **开发授权后**执行。未落地时套件保持 **NOT RUN**／用例 **BLOCKED（未实现）**，不得记 PASS。
