# 事故注记 — 098 G-C：语义发布门阻塞与 06c 注入致容器启动失败（2026-12-08）

> **状态：已解决（2026-12-08 04:18）。** 全部根因定位并落地，seed 全绿（nonce `412bb34e`，ok=true），清理回执全 200。

## 0. 根因与修复（结论）

| # | 根因 | 修复 |
|---|---|---|
| A | ktx overlay 校验两条规则：① `grain` 列须在源自身 `columns` 中**声明**（无 expr；仅靠 manifest 命中不够，`semantic-layer.service.js` 的 `missingGrainColumns` 先看 declared）；② `measures` 只能引用源的**输出列**（declared 非 expr ∪ computed），manifest 物理列须先声明为输出列 | seed 的语义 YAML 在 `columns` 中声明全部五个物理列（order_id/region/order_date/status/delivery）；主源与 05 源均已修正 |
| B | `MIRROR_SYNC_FAILED`（500）与 `semantic_recovery_required`（409）由内容根内**不可读文件**（此前 06c `chmod 000` 残留）触发；恢复日志由**服务启动期恢复流程**消化 | 恢复 06c 文件权限；重启容器消化恢复日志；镜像同步恢复 |
| C | 05 角色创建 `role_resolution_failed`：selector（table5/source5）在角色创建时尚无 enabled 解析面 | 调整顺序：先 `enabled_tables` 增表 → 再建角色（带一次重试）；此后 200 |
| D | `docker compose --force-recreate` 会重置 **ktx 工程兄弟视图**（`/data/lucy/semantic-layer` 回到模板）；内容根（`/data/lucy/config`）保留 | 已知代价；发布前的 `prepareSemanticLayerForKtx` 镜像会回灌，不影响正常流程 |

## 1. 语义发布门（Grain 校验）环境级阻塞

| 项 | 事实 |
|---|---|
| 现象 | `POST /api/semantic-assets/publish` 对**任何** table-bound overlay 返回 422 `VALIDATION_GATE_FAILED`：`grain column(s) absent from physical table "<schema>.<table>": <col>`；同一源内度量引用列也判 unknown |
| 复现范围 | ① 05 源（`uat_ctx_orders5_<n>_ctx`，03:55:21 起连续 3 次重试均失败）；② **既有主表形态**（`uat_ctx_orders_cbc85923_ctx`，04:00 起同样失败）；③ **superstore 探针**（`table: dataforai.superstore_orders`，grain `row_id`，`/data/lucy` 与人工 staging `/tmp/stgtest` 均失败） |
| 反例（限定） | 同环境 03:55:18 主源 overlay publish **曾成功**（release `rel_20261208_035518_026_d57eaff2`）；此后同类请求全部失败 → ktx 侧状态在运行期退化，非 fixture 逻辑问题 |
| 关键旁证 | `ktx sl validate` 的 manifest 解析见 `/usr/local/lib/node_modules/@kaelio/ktx/dist/context/sl/semantic-layer.service.js:validatePhysicalTableReferences`；直接按同款逻辑用 `yaml` 解析 shard（`/data/lucy/semantic-layer/demo-mysql/_schema/dataforai.yaml`）列完整（superstore 30 列含 row_id；uat 表 5 列）；`/data/lucy/runtime/semantic-layer` 为陈旧镜像（0 个 uat 表）且启动脚本「preserved 24 existing runtime mirror」不回灌 |
| 上游限制 | `ktx ingest demo-mysql` 失败（enrichment 未配置），无法借 ingest 重建 catalog/索引 |
| 影响 | 05 已治理直通夹具（独立 Source＋度量口径）不能走产品发布通道；`P0-5b` 的 05 一半受阻。06 夹具与探针不受影响（已完成） |
| 待选 | a) 深查 `.ktx/db.sqlite` catalog 索引与 shard fallback 的实际解析路径并重建索引；b) 为 r4 demo 配置 enrichment 后跑 `ktx ingest` 刷新；c) 05 改用 ad hoc 口径表达式（偏离 fixtures「语义度量定义」字面，需委托人确认） |

## 2. 06c「读取失败」注入与容器启动

- 注入方式：seed 对 06c 页执行 `chmod 000`（`Dockerfile` 入口启动时会 `cp` config/wiki → 遇 000 文件报 `Permission denied` 并进入重启循环）。
- 恢复：用一次性容器挂卷 `compose_lucy-demo-data` 恢复 644；容器挂载缓存需 `docker compose -f deploy/compose/docker-compose.demo.yml up -d --force-recreate lucy` 刷新后恢复 healthy。
- 后续约束：06c 注入只允许发生在**运行窗内**（seed 末步），cleanup **第一步**恢复 644；注入窗口内禁止重启容器，跑次报告须披露。
