# UAT-SUITE-SQLITE-CONNECTION-FULL-LOOP 跑次 2026-12-06-cursor-sqlite-r2（SQLITE-08 复跑）

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0191 SQLite 通用数据连接全链路闭环 UAT 跑次 r2（仅复跑 SQLITE-08） |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-06 |
| 撰写人 | Cursor Agent（子代理，UAT 复跑） |
| 委托人 | xingchen |
| 基于材料 | [r1 report](../2026-12-06-cursor-sqlite-r1/report.md)；`suite.md` SQLITE-08；`scripts/smoke/p0-sqlite-demo-smoke.mjs`（提交 `a516fa62` 后）；`deploy/compose/docker-compose.sqlite-demo.yml`；本机 Docker 镜像与本跑次 `evidence/` |
| 适用范围 | 仅用于判定 SQLITE-08（`npm run smoke:p0:sqlite-demo`）在 r2 环境的结果；不代替整套 UAT 结论；≠ 功能合同收口、≠ 可上线 |
| 输出位置 | `docs/qa/uat/suites/sqlite-connection-full-loop/runs/2026-12-06-cursor-sqlite-r2/report.md` |

| 项 | 内容 |
|---|---|
| Suite | `UAT-SUITE-SQLITE-CONNECTION-FULL-LOOP` |
| 仓库 HEAD | `aa368ae0e2201c99366eb81c036748659aef607b`（分支 `lucy-v0.40`，`evidence/git-head.txt`） |
| 结果 | **FAIL**（SQLITE-08 按 suite 通过判据「`npm run smoke:p0:sqlite-demo` 退出 0」：两次 exit **1**） |

## 总判

| 判定 | 说明 |
|---|---|
| **FAIL** | 两次 SKIP_BUILD 复跑 exit 1。r1 的失败点（East 明细 string dimensions，`dimensions_items_must_be_objects`）**已越过**——脚本修复（`a516fa62`）有效。新失败点在其后的 `SQLITE-07 quoted load_extension`：本机 `project-lucy:sqlite-demo` 镜像（`de91e4772d44`，2026-12-05 17:08 构建）**早于** SQLite 只读守卫加固提交 `98cc2e61`（2026-12-05 18:49），镜像内 `sqlite-readonly-guard.ts` 与当前仓库不一致（缺引号标识符 `"load_extension"(...)` 的识别），该语句被更早的 `raw_query_forbidden` 拦下而非返回 `SQLITE_READONLY_VIOLATION`。**根因＝本机 `project-lucy:sqlite-demo` 标签落后于仓库，不是脚本断言错误；是否为真实产品缺陷需在含 `98cc2e61` 的镜像上复验**。补充诊断（非正式判定）见下。≠ 功能合同收口；≠ 可上线。开发台状态不由本报告改动。 |

## 用例结果

| 用例 | 判定 | 说明 |
|---|---|---|
| `SQLITE-R0` | 沿用 r1，未重跑 | r1 为 PASS；r2 未重新验证（冒烟内含的 fixture SHA 打印 `3a0a7101…cc27` 与 r1 相同，仅作旁证，不当作 R0 复验） |
| `SQLITE-01` ~ `SQLITE-07` | 沿用 r1，未重跑 | r1 前台／MCP／API 证据；r2 未重新验证。冒烟内含的同名断言在 r2 run1/run2 均先于失败点通过，仅作旁证；且 r1 对应的镜像（digest D）已不在本机 |
| `SQLITE-08` | **FAIL** | `npm run smoke:p0:sqlite-demo`（SKIP_BUILD）两次 exit 1，失败信息一致：`SQLITE-07 quoted load_extension: expected SQLITE_READONLY_VIOLATION in Access denied: raw_query_forbidden …`。`evidence/sqlite-08-smoke-run1.log`／`sqlite-08-smoke-run2.log`／`sqlite-08-run{1,2}.exit` |

SQLITE-08 的另一半判据（支持矩阵与 `version-matrix.md` §4 指针核对）本跑次**未执行**——命令判据未过，且按任务红线不修改这些文档。

## 环境与镜像 ID

| 项 | 值 |
|---|---|
| 正式判定使用镜像 | `project-lucy:sqlite-demo` = `sha256:de91e4772d44243bf643b1bef2ed6bc4a37614c2eb8e5cf1e81b6ee8dca2f585`（compose 文件写死此标签；镜像 `BUILD_REVISION` = `9938916d881736c2f8df3640754b20624ec2ae3f`；创建 2026-12-05 17:08:48 +0800） |
| r1 报告镜像 digest D | `sha256:467d92300beabe4c219964238c2fc8309c83e3814a812a464116ebb8a5c1a48c`——**本机已不存在**（`docker image inspect` No such image）。r1 称 D＝`project-lucy:demo` 同 ID 打标 `sqlite-demo`；现 `sqlite-demo` 已不是 D，且与 D 的差异无法逐层比对，**不声称与 D 一致** |
| 当前 `project-lucy:demo` | `sha256:503b3fc894c59533ce0e4ab4b690d3275a320406bc617461273272345ef56818`（2026-12-06 10:39:51；`BUILD_REVISION` `750f43bc…`）；**未用于正式判定** |
| lucy_query dimensions 对象门禁 | 两镜像的 `webui/server/proxy/mcp-proxy.ts` 均含 `_items_must_be_objects` 门禁（该门禁自 2026-07 起存在；r1 也是被它拒绝），所以 sqlite-demo 镜像「包含」该门禁 |
| 与当前仓库一致性 | `sqlite-demo`(de91)：`mcp-proxy.ts`／`sqlite-readonly-guard.ts`／`sqlite-path-guard.ts`／`acl.ts` 四份 SHA-256 **均与仓库不同**（守卫文件为 98cc2e61 之前版本）。`demo`(503b)：前三份与仓库**一致**，`acl.ts` 不同（仓库更新）。见 `evidence/source-hash-compare.txt`／`guard-load-extension-compare.txt` |
| 镜像操作 | 未 rebuild／retag／rmi／prune；`images-before.txt` 与 `images-after.txt` 一致（含保留标签 `debug-main`／`main-0.35.0` = `aabae96930b7`）；未执行 `buildx create` |
| 项目名／端口 | run1：`lucy-uat-sqlite-r2-run1`，WebUI 55197／MCP 57897；run2：`lucy-uat-sqlite-r2-run2`，55198／57898；两者均与 r1（55190／57890，冒烟 55195／55196）不同，启动前 `lsof` 确认空闲，未触碰 demo／attachment-ref／hive-hms 等容器 |

## 命令与退出码

| 跑次 | 命令（环境变量见 `evidence/command-run*.txt`） | 退出码 | 时间 |
|---|---|---|---|
| run1 | `LUCY_SQLITE_DEMO_SKIP_BUILD=1 LUCY_SQLITE_DEMO_COMPOSE_PROJECT=lucy-uat-sqlite-r2-run1 LUCY_SQLITE_DEMO_WEBUI_HOST_PORT=55197 LUCY_SQLITE_DEMO_PROXY_HOST_PORT=57897 npm run smoke:p0:sqlite-demo` | **1** | 20:28:34–20:28:50 |
| run2 | 同上，项目名 `…-run2`，端口 55198／57898 | **1** | 20:28:56–20:29:11 |

两次日志失败行逐字相同；未见构建（SKIP_BUILD 复用本地镜像，无 pull／build）。

### 补充诊断（非正式判定，不计入 SQLITE-08）

为定位根因，在临时目录放了一份仅把 `image:` 改为 `project-lucy:demo` 的 compose 副本（脚本与仓库文件未改；副本存于 `evidence/diag-compose-demo-image.yml`，临时目录已删），用同一未改脚本跑 1 次：项目 `lucy-uat-sqlite-r2-diag`，端口 55199／57899，**exit 0（`[p0-sqlite-demo-smoke] PASS`）**，`evidence/diag-smoke-demo-image.log`／`diag-demo-image.exit`。这说明：脚本断言本身与含 98cc2e61 守卫的镜像兼容。**但**它不是 suite 规定的命令形态（镜像标签与 compose 被替换），且 `project-lucy:demo` 的 `acl.ts` 与仓库不同，故**不能据此把 SQLITE-08 记 PASS**；正式 PASS 需要在 `project-lucy:sqlite-demo` 标签指向含当前仓库 SQLite 相关代码的镜像（经授权 rebuild／retag）后以原命令复跑。

## 清理

- run1／run2／diag 三个临时 compose 项目均由脚本 `down -v` 清理；跑后核对：名含 `r2` 的容器 0、卷 0、网络 0。
- 本机原有卷 `lucy-p0-sqlite-demo_lucy-sqlite-demo-data`（非本跑次创建）未动。
- 本跑次开始时 `git status` 仅有 r2 目录；跑后出现 `docs/qa/uat/INDEX.md`、`docs/roadmap/lucy-20261203-s2-s3-s4-dependency-progress.md`、`docs/user-guide/data-sources.html` 的修改——**非本代理所为**（本代理只写 r2 目录），见 `evidence/git-status-*.txt`。

## 残余 GAP 与建议

1. **SQLITE-08 仍 FAIL，阻塞套件 PASS**；阻塞原因在环境（`sqlite-demo` 标签陈旧），不在脚本。需委托人授权 rebuild（按 `lucy-docker-cache-rebuild` 规则与 `npm run demo:upgrade` 入口）或授权将 `project-lucy:sqlite-demo` 指向含当前代码的镜像，然后以原命令复跑 ≥2 次。本代理未获授权，未做。
2. 建议主会话考虑：冒烟脚本／compose 的 `up -d`（SKIP_BUILD）不核对镜像是否含当前仓库代码，易复现「标签陈旧导致误判」；可在冒烟前增加 `BUILD_REVISION` 与仓库 HEAD 的核对（仅建议，未改脚本）。
3. r1 的 D 已无法在本机核对；r1 的 R0~07 证据对应的镜像身份只能依 r1 报告自述。
4. 矩阵／`version-matrix.md` §4 指针核对未执行；`INDEX.md`／总账请由主会话据本证据回写，且不得写 PASS。
5. r1 记录的两个 Finding（safe 态不展示「预期只读」徽标；无 measure 的 detail-mode `field_exposure_unavailable`）本跑次未验证，仍开放。

## 产物（`evidence/`）

`sqlite-08-smoke-run1.log`／`sqlite-08-smoke-run2.log`／`sqlite-08-run1.exit`／`sqlite-08-run2.exit`／`command-run1.txt`／`command-run2.txt`／`run{1,2}-{start,end}.txt`／`images-before.txt`／`images-after.txt`／`containers-before.txt`／`volumes-before.txt`／`source-hash-compare.txt`／`guard-load-extension-compare.txt`／`git-head.txt`／`git-status-before.txt`／`git-status-after.txt`／`diag-*`（补充诊断）。
