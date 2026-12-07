# REQ-0191 SQLite 通用连接 r4 验收（D5 选项 A）

| 项目 | 实测记录 |
|---|---|
| Suite | UAT-SUITE-SQLITE-CONNECTION-FULL-LOOP |
| 日期 | 2026-12-07（Asia/Shanghai） |
| 整体判定 | **PASS**（严格 PASS） |
| 候选 | `codex/req0191-d5 @ f47fbcdba98f83acd73b97fd7a44c0d7fed5ceb4`，构建时工作区干净。容器 `BUILD_REVISION` 与 `/api/health` 的 Git SHA 相符，`gitDirty=false`。 |
| 镜像与夹具 | `project-lucy:req0191-d5`，`linux/arm64`，`sha256:0cc5a17851541eed2441b91e23dea380fef5e7fd4383503bf2ff6b35989a67a0`。同一镜像用于两个独立 Compose 项目。Lucy 0.40.0，KTX 0.16.0；冻结样本 SHA-256 `3a0a7101dd66c06e7b386d0484c84930f7de8ee654d5ba17c05264ab7069cc27`。 |

## 用例结果

| 用例 | 判定 | 实测记录 |
|---|---|---|
| SQLITE-R0 | PASS | `/api/health` 为 HTTP 200、KTX 就绪、候选指纹与冻结样本一致。并行冷启动和重载期间 Docker 探针曾超时并返回 KTX 未就绪。功能跑完后对原容器复核，12:16:04 探针退出 0，容器恢复为 `healthy`。 [镜像](evidence/image.txt) · [运行时](evidence/health.json) · [Docker 探针](evidence/docker-health.json) |
| SQLITE-01 | PASS | 前台尝试真实符号链接时 API 返回 HTTP 400 `SQLITE_PATH_FORBIDDEN`。冒烟覆盖同一拒绝，以及路径穿越、扩展名、受保护路径、URI。 [截图](evidence/sqlite-01-sandbox.png) |
| SQLITE-02 | PASS | 前台新建使用相对路径，预览含 `readonly: true` 和 `schemas: [main]`。保存后 SQLite 卡片显示「预期只读」，元素处于正常只读状态。冒烟确认 `readonly: false` 返回 HTTP 400。 [卡片](evidence/sqlite-02-readonly.png) |
| SQLITE-03 | PASS | 前台无效路径保存返回 HTTP 400，正常副本保存和恢复原路径均成功并确认执行层加载。冒烟核对回滚及 `lucy-ops` 改删拒绝，前台核对该连接的编辑与删除入口禁用。 [编辑](evidence/sqlite-03-path-edit.png) · [保护](evidence/sqlite-03-ops-protected.png) |
| SQLITE-04 | PASS | 前台从 `main` 查看库内 2 表，辨认出 `orders`、`people`，成功开启持续感知。非 `main` 的表清单和读取表结构请求均验证 `SCHEMA_NOT_FOUND`。 [截图](evidence/sqlite-04-live-tables.png) · [API 补证](evidence/schema-and-config.json) |
| SQLITE-05 | PASS | 前台读取表结构、写入 Manifest 并保存启用表，连接卡片三项计数均为 2。落盘核对列、主键、可空标记、Manifest 与 `enabled_tables` 均使用裸表名。 [连接卡片](evidence/sqlite-05-overview-counts.png) · [落盘核对](evidence/schema-and-config.json) |
| SQLITE-06 | PASS | Overlay 写入 `/data/lucy/config/semantic-layer/sqlite-demo/`。同步索引 HTTP 200、`reindex.ok=true`，新代 `gen-idx_20261207_041421_968_e5452b81` 处于 `OPEN` 且与上游一致。独立纯 MCP 查询聚合 6 行／金额 600；无 `measures` 的 `orders` 返回 6 行、`people` 返回 3 行，均走 `grain_row_projection`，grain 来源为 `governed_overlay`。 [纯 MCP](evidence/mcp-results.json) |
| SQLITE-07 | PASS | East 聚合 3 行／金额 300，纯明细仅 3 行 East，未授权 Agent 返回 `tool_forbidden`。冒烟逐项断言 8 类写入绕过均拒绝，核对拒绝审计与样本 SHA-256 前后一致。 [纯 MCP](evidence/mcp-results.json) · [冒烟](evidence/smoke.log) |
| SQLITE-08 | PASS | 独立 Compose 项目运行 `npm run smoke:p0:sqlite-demo`，12:08:44–12:12:45，退出 0。冒烟独立执行了同步索引、`OPEN` 代次和纯明细 6／3／3 行断言。核对支持矩阵已指向本跑次，版本矩阵继续引用证据命令和支持矩阵。 [退出码](evidence/smoke.exit) · [冒烟](evidence/smoke.log) |

## 前台 Chrome

Chrome 158.0.8127.108，1920×1080，真实前台窗口。每步记录 `visibilityState=visible` 与 `hasFocus=true`。浏览器时间从操作开始到可见断言成立，API 时间从请求到响应。完整计时及多请求步骤见 [计时记录](evidence/browser-timings.json)。

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
| --- | --- | ---: | ---: |
| WebUI 证据 | 前台 | 13911 ms | 13163 ms |

上表为 SQLITE-02 点击确认创建到卡片显示「预期只读」及对应创建请求。SQLITE-01 拒绝为 339／300 ms，SQLITE-04 查看表清单为 876／700 ms，SQLITE-05 保存启用表为 6762／4528 ms。

SQLITE-05 首次自动化定位器等待行内入口超时。该连接已有空 Manifest，读取入口位于 Schema 的「更多」菜单。已在同一 Docker 候选和数据卷上从该菜单完成操作，再回到连接概览核对三项计数。

## 纯 MCP

全量、East 限权、无权限三个角色分别建立独立会话。订单和人员纯明细耗时分别为 442 ms、622 ms，East 明细为 516 ms，越权拒绝为 36 ms。同步索引为 1559 ms。结果行、错误码及代次见 [MCP 结果](evidence/mcp-results.json)。本套件仅验证功能和隔离边界，MIP 豁免见 `suite-faces.json`。

## 独立冒烟

冒烟与浏览器使用不同 Compose 项目和数据卷，镜像摘要相同。首个启动端口发生占用，改用空闲端口后以全新数据卷复跑。退出 0 的跑次日志与退出码已随报告归档。
