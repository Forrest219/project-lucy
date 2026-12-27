# Wave 1 执行回执（Task C）

> 生成时间：2026-12-20（Asia/Shanghai）· 执行者：Claude Code（宿主非沙箱）
> 分支：`uat/lucy-wave1-20261220`（从 `docs/lucy031-req0292-stale-execution` @ `9f7f2c9d` 切出；未修改 `main`）

## 1. 分支、commit 与工作树

- 执行分支：`uat/lucy-wave1-20261220`
- Task A 改动 commit：`60d2ed73c4b331c4b9a9b35e4a5680a61d0d6ac3`
- Task B 报告与证据 commit：`dde74e151917b686a1d2264a9c816c877dfd1a42`
- 基线 `main`：`c4b60e02e49a599321c2ab157fd7be438f375e6a`（未改动；`git fetch` 后 `origin/main` 无领先提交）
- `git status -s`（提交完成时）：空（干净工作树）
- 候选镜像：`project-lucy:uat-req0286-60d2ed73` · `sha256:cf32f0158790a58f4837cbb822445497d2fcdbd10c105b9cb31255fce56b4b7b`
- 镜像 `BUILD_REVISION` / `/api/version`：`60d2ed73c4b331c4b9a9b35e4a5680a61d0d6ac3` · `gitDirty=false` · `lucyVersion=0.43.0` · `bundledKtxVersion=0.16.0`（镜像内 `@kaelio/ktx 0.16.0`）

## 2. Task A — 四个 FDE 回归单测精确结果

运行命令（宿主 Node v24.14.1）：

```bash
cd webui && PATH=/Users/forrest/.local/node-current/bin:$PATH npx vitest run \
  server/__tests__/audit-export-n26.test.ts \
  server/__tests__/external-catalog-ec14-17.test.ts \
  server/__tests__/inferred-turn-sc11-16.test.ts \
  server/__tests__/large-schema-ls19-24.test.ts
```

| 测试文件 | 总用例 | 通过 | 失败 | 跳过 | 耗时(ms) | 退出码 |
|---|---:|---:|---:|---:|---:|---:|
| `audit-export-n26.test.ts` | 9 | 9 | 0 | 0 | 2677.5 | 0 |
| `external-catalog-ec14-17.test.ts` | 7 | 7 | 0 | 0 | 13.8 | 0 |
| `inferred-turn-sc11-16.test.ts` | 6 | 6 | 0 | 0 | 2814.1 | 0 |
| `large-schema-ls19-24.test.ts` | 6 | 6 | 0 | 0 | 652.7 | 0 |
| **合计** | **28** | **28** | **0** | **0** | **4 files all passed** | **0** |

- 执行时 HEAD：`9f7f2c9d213bb3c31e2d927a266e8c12980f497a`；随后按结果提交 docs 改动 `60d2ed73`。
- 首次使用宿主默认 `node v22.20.0` 运行时：`2 failed | 2 passed (4)`、`15 failed | 13 passed (28)`，exit 1，失败原因原文见 §5；切换宿主已有 `node v24.14.1`（与已安装 `better-sqlite3` 的 `NODE_MODULE_VERSION 137` 匹配）后重新真实运行全绿（exit 0）。

## 3. Task B — UAT 用例结论与清理

报告：[report.md](report.md)；证据：[evidence/](evidence/)。

| 用例 | 结论 | 摘要 |
|---|---|---|
| URD-R0 | **PASS**（普通查看者臂缺口转入 URD-06） | 隔离 lean 栈 healthy；镜像摘要／完整 SHA／`gitDirty=false`／KTX 0.16.0／初始基线代次 1；`owner`、`operator` 可用；`role:"viewer"` 创建 400 `ADMIN_ROLE_INVALID` |
| URD-01 | **PASS** | 重启后启动只读自检产出 `protected_blocked`／`blockedReasonCodes=["execution_unconfirmed"]`／连接 0/2 未知 2／`selfCheckCheckedAt`；基线代次 1 未变；零自动 reindex POST；零 `lucy` 应用用户下游 SQL；纯明细 fail-closed `detail_reason=execution_unconfirmed`；聚合对照成功 |
| URD-02 | **PASS** | API：`updated=0,deleted=0`，代次 `1→2`，`reconfirmationMode=generation_reconfirmed_no_content_change`，`summaryMessage=已重新确认代次；无内容变更`，历史记录字段齐全；WebUI 确认弹窗提交回执「已重新确认代次；无内容变更（代次 6 → 7）」＋历史行展示；重放纯明细与独立 SQL 真值一致 |
| URD-03 | **PASS** | ① 全连接加载（2/2）时零变更重索引 `4→5`：`verificationCheckedAt` 刷新，`reloadFinishedAt` 保持 `2026-12-14T08:28:12Z` 未伪造，`status=ready`。② 部分未知连接（3 配置／1 已加载／2 未知）时 `5→6`：保持 `status=reload_required`，`verificationCheckedAt` 刷新、`reloadFinishedAt` 保持，`reloadReasonCode=unknown_connections_pending_reload` 且 `staleReason` 明示连接数与影响边界 |
| URD-04 | **PASS** | `recovery_open` 同构态：`publish-authority`／`/api/health.detailReadiness`／WebUI `/overview`＋`/publish/history` 三端口径一致（`protected_blocked`／`close_recovery_first`／`recovery_pending`）；WebUI 仅显示「前往关闭恢复流程」，无重确认 CTA |
| URD-05 | **FAIL** | `baseline.json` 不可读注入后实际 `detailReadiness=protected_blocked`＋`recommendedAction=inspect_integrity_error`（`proofReason=state_io_error`），未达期望 `degraded_unverified`；无盲目同步按钮成立；完整 `/api/health` 与 `/api/admin/mcp-runtime/status` 含既有本地绝对路径字段（`contentLayout.*`、`config.projectRoot`） |
| URD-06 | **FAIL** | `owner`／`operator` 均见重确认 CTA，加载/刷新零控制面自动 POST（仅 `ui-usage/page-view` 统计 POST）；但产品无普通查看者角色（仅 `owner｜operator`，`viewer` 创建 400），无法验证「普通查看者仅见只读提示无按钮」；未登录写请求 `POST /api/semantic-assets/reindex` 返回 401 且零写入 |
| URD-07 | **PASS** | REQ-0212／0225／0235／0286 相关 10 个 vitest 文件 `10 passed (10) · 99 passed (99) · exit 0`；临时 `uat_operator` 已删除；注入 reload state 已删除；fixture 注入字段已还原；`down --remove-orphans` 后无 `lucy-uat-req0286` 残留容器，named volume `lucy-uat-req0286_lucy-demo-data` 保留 |

**清理命令结果**：

```text
docker compose -f deploy/compose/docker-compose.demo.yml -f inbox/uat-req0286/compose-override.yml -p lucy-uat-req0286 down --remove-orphans
→ 退出码 0；容器/网络已移除；docker ps -a 无 lucy-uat-req0286 容器
→ 保留 volume: lucy-uat-req0286_lucy-demo-data
→ 保留 image: project-lucy:uat-req0286-60d2ed73 (cf32f0158790)
```

**汇总判定**：非全量 PASS（URD-05、URD-06 FAIL），按要求保持 `REQ-0286` 与 `REQ-0212` 为 `S4.1`，未回填报告链接。

## 4. 修改的 Spec／Plan／Backlog 文件（Task A commit `60d2ed73`）

- `docs/backlog/README.md`（`REQ-030-041`／`REQ-030-055`／`REQ-030-059` 阶段镜像 `S1 → S4.1`）
- `docs/specs/lucy-20261020-v2p5-audit-increment-spec.md`（状态行补充 2026-12-20 回归结果；保留 G6 延期／≠ 可上线）
- `docs/specs/lucy-20261113-external-catalog-column-read-spec.md`（`S1 → S4.1`，补充回归结果；保留 D5／G6 边界）
- `docs/plans/lucy-20261113-external-catalog-column-read-plan.md`（状态镜像同步）
- `docs/specs/lucy-20261117-inferred-turn-rebuild-yield-spec.md`（`S1 → S4.1`，补充回归结果；保留 O3 未授权边界）
- `docs/plans/lucy-20261117-inferred-turn-rebuild-yield-plan.md`（状态镜像同步）
- `docs/specs/lucy-20261115-large-schema-ingestion-spec.md`（`S1 → S4.1`，补充回归结果；保留 D5 边界）
- `docs/plans/lucy-20261115-large-schema-ingestion-plan.md`（状态镜像同步）
- Task B 新增：`docs/qa/uat/suites/upgrade-restart-detail-readiness/runs/2026-12-20-req0286-lean-docker/`（`report.md`、`wave1-summary.md`、`evidence/*`），commit `dde74e15`（本汇总文件随后提交）

## 5. 失败／环境阻塞原话与复现

1. **宿主 Node 22 原生模块 ABI 不匹配（Task A 首跑 15/28 失败）**：
   ```text
   Error: The module '/Users/forrest/GitHub/project-lucy/webui/node_modules/better-sqlite3/build/Release/better_sqlite3.node'
   was compiled against a different Node.js version using
   NODE_MODULE_VERSION 137. This version of Node.js requires
   NODE_MODULE_VERSION 127. Please try re-compiling or re-installing
   the module (for instance, using `npm rebuild` or `npm install`).
   ```
   处置：改用宿主已有的 `node v24.14.1` 真实执行，全部通过；未改源码／锁文件。
2. **Git 远端初始拉取代理不可用（环境）**：
   ```text
   fatal: unable to access 'https://github.com/Forrest219/project-lucy.git/': Failed to connect to 127.0.0.1 port 7890 after 0 ms: Couldn't connect to server
   ```
   处置：单次 `git -c http.proxy= fetch origin --prune` 直连成功，`origin/main` 与本地基线一致；未修改仓库或全局 proxy 配置。
3. **URD-05 状态枚举不符（产品缺陷线索）**：`chmod 000 /data/lucy/.ktx-ui/publish-workbench/baseline.json` 后：
   - 期望：`detailReadiness="degraded_unverified"`
   - 实测：`detailReadiness="protected_blocked"`, `recommendedAction="inspect_integrity_error"`, `publishAuthoritySummary.proofReason="state_io_error"`, `blockedReasonCodes=["definition_or_generation_unavailable"]`
   - 同时完整 `/api/health` 含 `data.contentLayout.contentRoot="/data/lucy/config"` 等既有本地路径（非 detailReadiness 新字段）。
4. **URD-06 普通查看者角色缺失**：`POST /api/admin/admins` `{role:"viewer"}` 返回：
   ```json
   {"ok":false,"error":{"code":"ADMIN_ROLE_INVALID","message":"站点角色仅支持 owner／operator（兼容旧值 admin→operator）"}}
   ```
   未登录写请求 `POST /api/semantic-assets/reindex` 返回 `401 AUTH_REQUIRED`，baseline 文件不变；「普通查看者只读提示无按钮」无法用现有身份验证。
5. **夹具观察（非 REQ-0286 运行代码修改）**：标准 demo 模板 `superstore_orders` overlay 的 `order_year` 列未在 `_schema/dataforai.yaml` 声明，纯明细查询 `superstore_orders` 返回 `raw_detail_execution_unavailable`（explain `stage=compile, cause=compile_rejected`）；本轮纯明细断言改用同角色授权的 `superstore_people` 完成，未改仓库模板／业务代码。
6. **Docker 构建环境**：本机 `docker build` 默认网络访问 registry.npmjs.org 首次 120s 超时且 npmmirror 返回 `No matching version found for @looker/sdk-rtl@21.6.8`；改用 `--network=host --build-arg NPM_REGISTRY=registry.npmjs.org` 完成同一干净 HEAD 构建（非候选源码问题）。
