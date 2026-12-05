# REQ-0191 v0.2-draft 交叉评审复审

**可交终稿确权**

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0191 SQLite 全链路闭环 v0.2-draft 复审 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-05 |
| 撰写人 | Cursor Grok 4.7 |
| 委托人 | xingchen |
| 基于材料 | [v0.1 退回修订](2026-12-05-req0191-sqlite-connection-cross-review.md)；Spec／Plan／UAT v0.2-draft；`suite-faces.json`；`e2e-ledger.md`；现行 `acl.ts` `isInEnabledTableRange`、`enabled-table-identity.ts`、`ops-evidence/contract.ts` |
| 适用范围 | 判断 v0.2-draft 能否送终稿确权。本复审不代替终稿确权，不构成开发授权 |
| 输出位置 | docs/reviews/2026-12-05-req0191-sqlite-connection-rereview.md |

## 1. 上一轮阻塞的闭合

| 原编号 | 复审 | 证据 |
|---|---|---|
| F-01 | 闭合 | D1 与伪代码把真实 `ktx.yaml` 的 `persistedPath` 和临时探测 yaml 的 `probeAbsolutePath` 拆开。SC-01、SQLITE-02 锁定相对路径 `data/sqlite-demo-fixture.sqlite` 探测成功且落盘仍是相对路径 |
| F-02 | 闭合 | D2 强制 `readonly: true`，显式 `false` 返回 `400 SQLITE_READONLY_REQUIRED`，界面不提供取消勾选。D6 写了去注释、去字符串、顶层分号切句、多语句拒绝、`WITH` 仅尾句 `SELECT` 放行，并拒绝 `load_extension` 与赋值／带参 `PRAGMA`。SC-09、SQLITE-07 覆盖这些绕过，并要求样本 SHA-256 不变 |
| F-03 | 闭合 | D7 与套件冻结 `orders` 6 行、`total_amount = 600`、`region = 'East'` 为 3 行／300，`people` 3 行。运行期禁止自插自查 |

F-04 按委托人批准的方案 A 收口，不沿用复审当时建议的 `enabled_tables: [main.<裸表名>]`。现行 `isInEnabledTableRange` 只比对 `physicalTable`（`acl.ts`）。Spec 149 冻结契约写明 SQLite 的 `physicalTable` 与 `enabled_tables` 都用裸名（`ops-evidence/contract.ts`）。共享正则 `ENABLED_TABLE_NAME_RE` 要求至少一段点号，所以今天的 `validateEnabledTables` 会拒绝裸名。方案 A 与这两处一致；若启用表改写 `main.orders`，而目录物理名是 `orders`，范围判断会零命中。本复审接受方案 A。

F-05 至 F-13 在 Spec、Plan、套件、`suite-faces.json`（strict，webui＋mcp＋api，mip exempt）和勾连表 §2 均有对应句子。Plan 完成定义改为先落盘 `SQLITE-R0`–`SQLITE-07`，再更新矩阵指针，最后由 `SQLITE-08` 核验并宣告套件 PASS。

## 2. 送终稿时保留的限制

这些不构成退回：

- 样本没有视图。SC-04 的「视图出现在清单且不默认启用」没有 UAT 臂，实现时用单测覆盖即可。
- Plan 开工前置仍须在改代码前确认容器内 KTX `0.16.0` 接受临时 yaml 里的绝对 `path`，并在 `readonly: true` 下执行只读查询。合同已经写死路径分工；这条是实现前事实核对。
- 放行单段启用名只能加在 `driver === "sqlite"` 分支。不得改共享的 `ENABLED_TABLE_NAME_RE`，否则 MySQL／PostgreSQL 的 `schema.table` 身份会被放宽。

## 3. 边界

权威文本是 Spec／Plan／UAT 的 `S1｜v0.2-draft`。本复审未改运行代码，未改阶段或状态。SC 未执行。未终稿确权。未开发授权。UAT 仍是 NOT RUN。可交终稿确权不等于可上线。
