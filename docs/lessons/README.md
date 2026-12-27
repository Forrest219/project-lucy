# 错题本（Lessons）

开发／交付过程的错题本：登记已经核实的错误，写清根因与漏检点，抽出可迁移的「举一反三」规则。  
**登记 ≠ 开发授权**；需要改产品时另开 Spec／Plan／需求池条目。

**别名**：事故清单／问题清单／经验清单／复盘清单 → **本目录**（不是 `docs/runbooks/*checklist*` 出包勾选表）。Agent 入口见仓库根 [`AGENTS.md`](../../AGENTS.md)。

## 何时写入

| 写入 | 不写入 |
|---|---|
| 已复现，有根因（或明确「未知待查」） | 未核实的猜测 |
| 合同／实现／数据／门禁叠加导致的失效 | 纯过程对抗笔记（→ `docs/reviews/`） |
| 客户或部署侧可感知的回归／空态／误报 | 一次性调试输出（→ `inbox/`） |

## 怎么新增（按周可扩展）

1. 复制 [`_template.md`](_template.md) → `YYYY-MM-DD-<slug>.md`（`slug` 小写连字符，一眼能懂）。
2. 填完「一句话错题／根因／漏检／举一反三／后续动作」。
3. **在本页索引表最上方加一行**（最新在上）。
4. 有相关 Spec／commit／环境证据时用相对链接引用；不要把大段日志贴进正文。

### 扩展约定

- **近期**：文件平铺在本目录；靠日期前缀排序。按周新增没有问题。
- **标签**：每条选 1–4 个（见下表），方便按主题扫，而不是只靠文件名。
- **变多以后**：单年超过约 40 条或索引难扫时，再拆 `docs/lessons/YYYY/`，本 README 的索引可改成分年小节；**不要**提前建空年份目录。
- **Agent**：改访问面几何、关联口径、默认筛选、空态呈现等主题前，先按标签扫本索引；相关错题的「举一反三」优先遵守。

### 推荐标签

| 标签 | 含义 |
|---|---|
| `contract-stack` | 多条合同／呈现叠加后失效 |
| `empty-default` | 默认筛／默认口径把主路径滤成空 |
| `data-trust` | 关联／信任／confirmed 等数据口径 |
| `viz-geometry` | 图／桑基／计量几何 |
| `gate-gap` | 门禁／验收没盖住部署实况 |
| `ux-regression` | 用户可感知的空／错／不可用 |
| `ops-delivery` | 升级／镜像／客户环境 |

严重度（可选）：`sev-high`（主功能在部署侧几乎不可用）、`sev-med`、`sev-low`。

## 索引（最新在上）

| 日期 | 一句话错题 | 标签 | 文件 |
|---|---|---|---|
| 2026-12-27 | 临时度量与字段同名引发循环依赖，固定客户端对照通过但真实追问失败 | `contract-stack` `gate-gap` `ux-regression` | [聚合别名自引用](2026-12-27-mcp-measure-self-reference.md) |
| 2026-12-25 | UAT 把故障洗绿：AAGC-04 出现 30,146 次 503（99.33%）仍因 `!== 502` 判 PASS；全库 386 个 UAT 脚本中仅 1 个引用 `unclean_exit_detected`（0 个设 `== 0` 硬红线）、`stability-sentinel` 与 10 个 `docker inspect` 脚本对容器内 supervisor 重启失明，另查出 `roles-agent-scale-stress` 静默重试吞 503 | `gate-gap` `contract-stack` `ux-regression` `sev-high` | [2026-12-25-uat-greenwash-503-backpressure-and-missing-process-runid-gate.md](2026-12-25-uat-greenwash-503-backpressure-and-missing-process-runid-gate.md) |
| 2026-12-22 | 升级 v0.43.0 后 API 语义配置频繁 503：语义配置路由本身几乎未改，实为新增审计增强读（`traceSchema=1`）无界主线程扫描/OOM 与 3,378+ 源冷启动 5–11s 停顿拖垮共享主线程，叠加 `POST /api/connections` 重载单飞 503 跳过策略编译（v0.44.0 已止血，余项 REQ-0301/0302 挂车 v0.44.1） | `ops-delivery` `ux-regression` `contract-stack` `gate-gap` `sev-high` | [2026-12-22-v043-upgrade-semantic-api-503-event-loop-and-reload.md](2026-12-22-v043-upgrade-semantic-api-503-event-loop-and-reload.md) |
| 2026-12-16 | UAT 原始回执和进程参数将凭据带入仓库 | `gate-gap` `ops-delivery` | [采集前限定字段](2026-12-16-uat-credential-capture.md) |
| 2026-12-11 | 明细测试使用唯一键健康表，GROUP BY丢失重复行仍被当成查询正确；ORC/NULL/真实身份与发布覆盖缺少同候选组合验收 | `gate-gap` `data-trust` `contract-stack` `sev-med` | [2026-12-11-detail-grouping-and-healthy-fixture-blindspot.md](2026-12-11-detail-grouping-and-healthy-fixture-blindspot.md) |
| 2026-12-09 | 无度量明细 `field_exposure_unavailable` 12-06 UAT 就见过：诊断完整却被裁为「既有设计」，只登记 REQ-0212 S0（无负责人／出口条件），UAT 补一步绕过；v0.40.0 出 tag 次日客户现场同症状全连接再现，现场成因待确认 | `gate-gap` `ux-regression` `contract-stack` `sev-med` | [2026-12-09-symptom-seen-classified-as-design-no-followup.md](2026-12-09-symptom-seen-classified-as-design-no-followup.md) |
| 2026-12-09 | 为 ops 窗口提速的 size／mtime 复用落到全部「现取」调用方：同长度改写且 mtime 被保留时，Role 预览与策略快照读到旧来源映射；测试缺「内容变而判据不变」反例 | `contract-stack` `gate-gap` `sev-med` | [2026-12-09-source-map-size-mtime-reuse.md](2026-12-09-source-map-size-mtime-reuse.md) |
| 2026-12-06 | 并行分支各自分配稳定 ID，合并时池表只取一边：5 处撞号、7 份正文无池行，`inventory-stage` 只查池行不反查正文 | `gate-gap` `sev-med` | [2026-12-06-backlog-id-collision-and-merge-row-loss.md](2026-12-06-backlog-id-collision-and-merge-row-loss.md) |
| 2026-12-06 | WAL 权威栈 UAT 灌数四陷阱：audit seed 默认容器名误写主栈（100 万行）、supervisor circuit 持久化恢复不 spawn、stage-access-wal 门闩拒绝二次导入、buildx 离线 digest 重打包差异 | `ops-delivery` `gate-gap` `sev-med` | [2026-12-06-gday0-uat-runbook-findings.md](2026-12-06-gday0-uat-runbook-findings.md) |
| 2026-12-04 | demo 重建 31 分钟：supervisor apt 慢下载被 tail 隐藏，重跑又遇 builder／frontend 故障，health 顶层 ok 提前报成功 | `ops-delivery` `gate-gap` `sev-med` | [2026-12-04-demo-rebuild-hidden-download-and-readiness.md](2026-12-04-demo-rebuild-hidden-download-and-readiness.md) |
| 2026-12-03 | demo `cache_from: project-lucy:demo` 经 DaoCloud／registry HEAD 403 或长时间挂起，重建像卡死 | `ops-delivery` `gate-gap` `sev-med` | [2026-12-03-demo-cache-from-registry-hang.md](2026-12-03-demo-cache-from-registry-hang.md) |
| 2026-12-03 | 明文 HTTP 下新建／保存 Agent／角色报「保存结果待确认」：实为浏览器无 `crypto.randomUUID`，请求未发出 | `ux-regression` `gate-gap` `ops-delivery` `sev-high` | [2026-12-03-http-randomuuid-agent-role-save.md](2026-12-03-http-randomuuid-agent-role-save.md) |
| 2026-12-02 | 客户 amd64 镜像打入 docs/qa UAT 证据（~680MB），离线包超 GitHub 2 GiB 无法发布 | `ops-delivery` `gate-gap` `sev-med` | [2026-12-02-customer-image-docs-qa-bloat.md](2026-12-02-customer-image-docs-qa-bloat.md) |
| 2026-12-02 | Role 行权限 WebUI 保存把「多表共用 1 谓词」写成 N 条，触发 `final_rows_limit_exceeded`（≥33 张 scoped 同组才爆） | `ux-regression` `contract-stack` `gate-gap` `sev-med` | [2026-12-02-role-row-policy-webui-save-predicate-multiply.md](2026-12-02-role-row-policy-webui-save-predicate-multiply.md) |
| 2026-12-01 | 已知授权写 503 族被排进夜间高压；修复／升级后日间未跑 day-0，浏览器第一笔加表即 503／500（ktx mcp Killed） | `gate-gap` `ux-regression` `ops-delivery` `sev-high` | [2026-12-01-fix-day0-probe-deferred-to-night.md](2026-12-01-fix-day0-probe-deferred-to-night.md) |
| 2026-12-01 | lean UAT 把规模档已经看见的 503 按「重试成功」放行，客户授权写把事件循环占满，页面与问数不可用，自愈不换进程 | `gate-gap` `contract-stack` `ux-regression` `ops-delivery` `sev-high` | [2026-12-01-lean-uat-missed-scale-process-stall.md](2026-12-01-lean-uat-missed-scale-process-stall.md) |
| 2026-11-26 | 大目录（2000 启用表）下任意 access.yaml 写耗时 5–12s：写窗内并发 role-list 读 503（`DISPLAY_SNAPSHOT_BUSY`/`write_pending`），重叠写 0.08s 内 503（`PUBLISH_COORDINATOR_BUSY`）；创建本身始终 200 | `gate-gap` `ux-regression` `contract-stack` `sev-med` | [2026-11-26-large-catalog-role-write-blocks-display-reads.md](2026-11-26-large-catalog-role-write-blocks-display-reads.md) |
| 2026-11-23 | 热读与兼容验收漏掉写入同窗：名册 503 已复现，MCP 并发 P50 超线，现场握手长尾仍待细分归因 | `gate-gap` `ux-regression` `contract-stack` `sev-high` | [2026-11-23-roster-busy-and-mcp-latency.md](2026-11-23-roster-busy-and-mcp-latency.md) |
| 2026-11-22 | 问询预算跨跑次粘连：合法 allow 的 lucy_query 变 question_budget_exhausted，门禁记成 new deny，UAT／开发反复空耗 | `ux-regression` `gate-gap` `contract-stack` `sev-high` | [2026-11-22-question-budget-exhausted-recurring.md](2026-11-22-question-budget-exhausted-recurring.md) |
| 2026-11-20 | Agent 摘要缩至原 roster 的 0.43%，热读变轻，完整冷编译和预热仍超预算；不得以热态收益冒充整项 PASS | `gate-gap` `ux-regression` `contract-stack` `sev-med` | [2026-11-20-agent-summary-cold-compile-cost.md](2026-11-20-agent-summary-cold-compile-cost.md) |
| 2026-11-20 | 诊断截止未停止读取、MCP未登记及npm PID先退出导致假排空；后续目标修复本机Docker局部通过，完整矩阵仍GAP，客户根因未确认 | `gate-gap` `contract-stack` `ux-regression` `sev-high` | [2026-11-20-readyz-timeout-and-mcp-drain-gap.md](2026-11-20-readyz-timeout-and-mcp-drain-gap.md) |
| 2026-11-20 | Roles 卡顿被误判为「P1-13 已修」：客户 `3a9f0711` 已含 batch 仍慢；demo 5 Role UAT 不能消客户单；真修是 P1-58 跨请求展示快照／统计分区（`af13b9d5`） | `gate-gap` `ux-regression` `contract-stack` `ops-delivery` `sev-high` | [2026-11-20-roles-lag-p113-claimed-fixed-still-slow.md](2026-11-20-roles-lag-p113-claimed-fixed-still-slow.md) |
| 2026-11-20 | KSC 实例（0.25.0／6d2664b3，更旧）实测：roles API 48–73 s、页面 58 s；agents 4.8 MB/次无分区、页面 14 s——同症状第三处版本根因；卡的是旧版缺 P1-13+P1-58 全部优化，非新代码回归 | `ux-regression` `ops-delivery` `evidence` | [2026-11-20-ksc-025-roles-agents-stuck-old-build.md](2026-11-20-ksc-025-roles-agents-stuck-old-build.md) |
| 2026-11-19 | begin unresolved 早在行权限 UAT 已记录，但零绑定首次发布／空凭据生命周期没覆盖；组件测试直接提交注册表、源码序锁只看手动 reindex，普通发布成功没有接着验 MCP begin，独立主路径跟进不足；11-20追记真实SQLite锁竞争、完整链路漏装与整包源码差集 | `gate-gap` `contract-stack` `ux-regression` `sev-high` | [2026-11-19-begin-zero-binding-test-gap.md](2026-11-19-begin-zero-binding-test-gap.md) |
| 2026-11-19 | 宽表修复落地后，混合权限缩到单表仍中止其余 29 张合法表；600 张合法表在持续读完时被新增的 100 次请求上限打断，已读 95 张被丢成 0。新测试 mock 了服务端不会返回的成功体，并把 50 张夹具的次数上界写成了全局硬顶 | `gate-gap` `contract-stack` `ux-regression` `sev-high` | [2026-11-19-fde-fix-retest-batch-abort.md](2026-11-19-fde-fix-retest-batch-abort.md) |
| 2026-11-19 | FDE 复核的 5 个缺陷（慢合法 Hive 语法误判超时、宽表整批 deferred 不收敛、单表 deferred 静默假成功、正式导出追平后仍 409、滚动窗口重复归属）本机可复现，旧 UAT 与默认套件都没拦住：用例只测快路径、缺陷代码晚于最后一次 UAT、F01 症状被记成「既有行为」、移植 84 分支测试时计划写「保留」实际全改 `it.skip` 且未入总账、UAT runner 不看 `deferred` | `gate-gap` `contract-stack` `ux-regression` `ops-delivery` `sev-high` | [2026-11-19-fde-3b1c62af-defects-missed-by-uat.md](2026-11-19-fde-3b1c62af-defects-missed-by-uat.md) |
| 2026-11-18 | 回退基线 `3a9f0711` 缺 P1-20 修复：读外部目录字段全部失败（`ktx sql` 拒绝 `DESC`，请求没到 SelectDB），却被当成 hive-jd 的 Kerberos 问题排查；回退前症状仍未解释 | `ops-delivery` `gate-gap` `ux-regression` `sev-high` | [2026-11-18-rollback-baseline-lacks-external-catalog-field-fix.md](2026-11-18-rollback-baseline-lacks-external-catalog-field-fix.md) |
| 2026-11-18 | 访问日志调用流水渲染崩溃（合并进来的 auth_failure 行无 `tool`），被路由兜底边界伪装成「页面资源加载失败，可能是版本已更新」，整页不可用；兜底边界捕获所有渲染错误，`release-ux` 错误判定又不含该文案 | `ux-regression` `gate-gap` `contract-stack` `sev-high` | [2026-11-18-audit-calls-render-crash-misreported.md](2026-11-18-audit-calls-render-crash-misreported.md) |
| 2026-11-18 | 数据库原始错误不透出：外部目录读字段失败时，Kerberos 握手失败、元数据服务太慢、元数据服务起不来在页面上是同一句「没有读到字段」，原文只在容器日志；单表 8 秒预算与超时文案对不上 | `ux-regression` `gate-gap` `contract-stack` `sev-med` | [2026-11-18-db-original-error-not-surfaced.md](2026-11-18-db-original-error-not-surfaced.md) |
| 2026-11-17 | 访问关系图修复后仍不是桑基：线上镜像缺修复，HEAD 在零访问、多 Agent、全未确认下仍退化成文字和发丝 | `viz-geometry` `empty-default` `data-trust` `gate-gap` `sev-med` | [2026-11-17-access-map-sankey-regression.md](2026-11-17-access-map-sankey-regression.md) |
| 2026-11-17 | intranet-HTTP 复制 Toast「已复制」但剪贴板未写入（假成功） | `ux-regression` `gate-gap` `sev-low` | [2026-11-17-clipboard-http-fake-success.md](2026-11-17-clipboard-http-fake-success.md) |
| 2026-11-17 | 下载／导出／保存按钮的成功反馈不以真实结果为前提（静默失败与误报成功） | `ux-regression` `gate-gap` `sev-low` | [2026-11-17-button-feedback-silent-failure.md](2026-11-17-button-feedback-silent-failure.md) |
| 2026-11-17 | 客户 K8s 平滑升级后 event loop 卡顿，readyz 超时摘端点，入口 502／503（根因已定位：推断问询维护器启动 `scanFull` 同步全索引扫描，慢盘＋冷缓存下启动超时；启动幸存时重建页单页同步 2.7–5.9 秒致 livez 反复数秒；本机复现，Spec／Plan／测试台已起草） | `ops-delivery` `gate-gap` `ux-regression` `sev-high` | [2026-11-17-k8s-upgrade-event-loop-readiness-timeout.md](2026-11-17-k8s-upgrade-event-loop-readiness-timeout.md) |
| 2026-11-16 | 表级歧义门闩把「已限定表名的查数」变成单向死路，且无逃生通道 | `contract-stack` `gate-gap` `ux-regression` `sev-high` | [2026-11-16-source-ambiguity-gate-deadlock.md](2026-11-16-source-ambiguity-gate-deadlock.md) |
| 2026-11-13 | 7 天访问日志同步重算占住事件循环，存活探针把 Pod 杀掉，概览报无法刷新 | `gate-gap` `ops-delivery` `ux-regression` `sev-high` | [2026-11-13-audit-read-blocks-event-loop.md](2026-11-13-audit-read-blocks-event-loop.md) |
| 2026-11-13 | 外部目录能列表却读不出字段：`ktx sql` 禁止 `DESC`，测试替身比真实 KTX 宽松 | `contract-stack` `gate-gap` `ux-regression` `sev-high` | [2026-11-13-external-catalog-column-read-ktx-describe.md](2026-11-13-external-catalog-column-read-ktx-describe.md) |
| 2026-11-13 | 访问关系图：confirmed-only × usage-first 叠出空桑基 | `contract-stack` `data-trust` `viz-geometry` `empty-default` `ux-regression` `sev-high` | [2026-11-13-access-map-sankey-empty.md](2026-11-13-access-map-sankey-empty.md) |
| 2026-09-02 | K8s 原地升级：镜像过门禁仍因 Chart／入口／PVC 契约失败 | `ops-delivery` `gate-gap` `contract-stack` `sev-high` | [2026-09-02-k8s-inplace-upgrade-contract.md](2026-09-02-k8s-inplace-upgrade-contract.md) |
| 2026-08-28 | 客户 MCP「未就绪」：未配对外 URL 却走 fallback | `ops-delivery` `ux-regression` `gate-gap` `sev-high` | [2026-08-28-mcp-public-url-fallback.md](2026-08-28-mcp-public-url-fallback.md) |
| 2026-08-27 | 客户 amd64：ELF／离线 uv／盲复用坏 tar | `ops-delivery` `gate-gap` `sev-high` | [2026-08-27-customer-amd64-elf-uv-blind-reuse.md](2026-08-27-customer-amd64-elf-uv-blind-reuse.md) |

## 与其他目录的边界

| 目录 | 职责 |
|---|---|
| `docs/lessons/`（本目录） | 错题／复盘／举一反三 |
| `docs/specs/` · `docs/plans/` | 功能合同与实施计划（改产品走这里） |
| `docs/reviews/` | 审阅、收口、实施笔记 |
| `inbox/` | 临时取证，可删 |

治理总纲见 [`docs/governance/DEVELOPMENT.md`](../governance/DEVELOPMENT.md)。本目录不替代功能闭口与发布取证。
