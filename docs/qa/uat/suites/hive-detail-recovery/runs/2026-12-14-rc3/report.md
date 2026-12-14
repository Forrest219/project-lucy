# RC3 控制实例前台复验 · GR/PG E1–E9（lucy-hd-1214-control）

| 元数据 | 内容 |
|---|---|
| 跑次 | 2026-12-14 RC3 · control only（site + control；未启主实例） |
| 目标 | `http://127.0.0.1:55315` · 项目 `lucy-hd-1214-control` |
| 镜像 | `project-lucy:hd-1214-rc3-7a0a223f` · `sha256:6f5994308366005b8db684d368b0b09c67f1dd86dea69eef3f8427f0cf82ef1b`（与 `inbox/mj270/tasks/rc3-ready.txt` 一致） |
| 端口映射 | `5174/tcp=55315` · MCP `7879/tcp=58015`（本臂未连 MCP） |
| worktree-bind | `f9095bf14fbaabc45e5e2123e6fc23633abaefbeac3084be965af1ba4ed467ef`（`evidence.rc3/worktree-bind.json`） |
| 视口 | 1920×1080 · headed Chrome · `visibilityState=visible` |
| soft-reload | **未使用**（`softReloadUsed=false`） |
| 产品改动 | 无（本臂只重建本地 overlay 镜像验证已有抽屉修复） |
| 脚本 | `inbox/mj270/browser-rc3/joint-gr-pg-rc3.mjs`（派生自 browser-rc2；禁止 API-assist） |
| 终跑 | `inbox/mj270/browser-rc3/runs/20261214T114110Z-rc3` · 退出码 **0** · fail=[] |

## 独立判定（本臂）

**原生发布复验 PASS，完整联合验收 BLOCKED**。相对 RC2：原生抽屉一次提交 HTTP **200**，请求体 **含** `idempotencyKey`（仅记布尔，不保留值），`nativePublishAttempts=1`，`apiAssist.used=false`。新鲜导出维护包以 RC3 注释制造真实文件差（name／grain 列及顺序不变），未出现 `noChange`，未使用 API 补参。

**不等于**整套 `hive-detail-recovery` PASS：本文件只覆盖 control 前台 GR/PG；DS／EX／纯 MCP 矩阵不在本臂。

## Spec E 编号对照（实测／未测）

对照 `docs/specs/lucy-20261214-hive-grain-disclosure-spec.md` 与 `docs/specs/lucy-20261214-detail-publication-guidance-spec.md` 原文 E1–E9。

### GR（REQ-0271）

| E | Spec 状态 | 本跑 | 说明 |
|---|---|---|---|
| E1 首访 | 上传前说明适用范围 | 实测 ok | 可见 scope-note；**不**据此证明「首次无基线」 |
| E2 空 | 无文件时保留上传入口 | 实测 ok | |
| E3 加载 | 校验中禁重复提交 | 实测 ok | 缺表 dryRun 下 submit 保持禁用 |
| E4 错误 | 缺表维护包路径＋保留原文件 | 实测 ok REAL | OVERLAY_MISSING_TABLE；关抽屉后 hint／retain |
| E5 0 条 | 筛选无结果可清筛选 | 未核验 | 工作台无独立筛选清空；按选择器合同记 N/A 理由 |
| E6 成功 | 生效回执 | 实测 ok REAL | 原生第二会话成功 UI；非 API-assist |
| E7 部分 | 未通过项不写入 | 实测 ok | blocked／hint 观测 |
| E8 主动作 | 既有校验发布步骤 | 实测 ok | |
| E9 决定信息 | 文件／目标／风险可展开 | 实测 ok | |

### PG（REQ-0212）

| E | Spec 状态 | 本跑 | 说明 |
|---|---|---|---|
| E1 首访 | 最近一次可核实状态 | 实测 ok | **proven 首访 ≠ 首次无基线**；未另造空基线夹具 |
| E2 空 | 无基线说明首次同步 | 未核验 | 未单独构造「无基线」终态证明 |
| E3 加载 | 查询中不显示过期同步建议 | 实测 ok | |
| E4 错误 | 读失败保留刷新／交接，禁重复写 | 实测 ok **SIMULATED** | `route.abort` publish-authority；无 soft-reload |
| E5 0 条 | 无筛选结果不清成无发布 | 未核验 | |
| E6 成功 | 证明成立后提示重试 | 仅见已生效 | 相关发布成功臂另见 second-session／session1-observe |
| E7 部分 | 终态缺证明按原因提示 | 未核验 | **未**单独构造「终态缺证明」夹具 → 不主张该状态已证 |
| E8 主动作 | 等待期只刷新 | 未核验 | 第一会话只观察到 proven，额外同步点击为 0，不能证明等待期间禁写 |
| E9 决定信息 | 批次／时间／证明分列 | 实测 ok | |

## 脚本观测（关键路径）

| 项 | 结果 | 标记 |
|---|---|---|
| 镜像／端口预检 | PASS | 仅 control；拒 55314 |
| 连接／Schema 下拉 | PASS | `hive-jd` / `app` |
| GR 缺表＋文件保留 | PASS | REAL |
| 重开抽屉 file pill＋无重选 revalidate | PASS | REAL（retain-rc2 方式） |
| PG 跨区刷新不冲 GR | PASS | REAL |
| PG-E4 abort／recover | PASS | **SIMULATED** |
| 第二会话相关发布 | PASS | REAL 原生 200；含 key；attempts=1 |
| session1 观察相关发布 | PASS | REAL；GR 缺表 hint 仍在 |
| API-assist | **未使用** | 禁止计 PASS |
| noChange | **未出现** | RC3 注释差 |

## REAL vs SIMULATED

| 臂 | 标记 |
|---|---|
| 缺表上传失败＋保留／重开 | REAL |
| 连接／Schema | REAL |
| PG 跨区刷新 | REAL |
| 原生相关发布＋session1 观察 | REAL |
| PG-E4 abort／recover | **SIMULATED**（`page.route` abort） |

## 计时（浏览器 vs API，分列；ms）

| id | browserMs | apiMedianMs |
|---|---:|---:|
| primaryReady | 639 | 45 |
| GR-upload-failure-retain | 933 | 51 |
| cross-zone-pg-refresh-gr-retain | 385 | 35 |
| PG-E4-sim-abort | 338 | — |
| PG-E4-sim-recover | 74 | 49 |
| reopen-drawer-retain-proof | 809 | 8 |
| second-session-related-publish | 11258 | 30 |
| session1-observe-related-publish | 500 | 33 |

写次数：`publishSubmitClicks=1`，`syncIndexClicks=0`。

## 测试命令与退出码

```bash
cd "$LUCY_REPO"
# build（独立证据目录；未改 params.env / evidence.rc2）
CANDIDATE_BUILD_EXECUTE=yes \
CANDIDATE_IMAGE_OUT=project-lucy:hd-1214-rc3-7a0a223f \
CANDIDATE_EVID_DIR="$PWD/inbox/mj270/candidate/evidence.rc3" \
  bash inbox/mj270/candidate/build-candidate.sh execute
# → exit 0；Id=sha256:6f5994308366005b8db684d368b0b09c67f1dd86dea69eef3f8427f0cf82ef1b

# bringup（gate 后；site+control only）
CANDIDATE_RUN_DIR=… CANDIDATE_PARAMS_FILE=inbox/mj270/candidate/params.rc3.env \
CANDIDATE_EXEC_MODE=execute I_UNDERSTAND_THIS_STARTS_SERVICES=yes \
  bash inbox/mj270/candidate/rc3-bringup.sh
# 首次因 site-env 读入 params.env 误挂 RC2 镜像；已 force-recreate 到 RC3 并写 rc3-ready.txt

export MJ270_BROWSER_EXEC=execute
export I_UNDERSTAND_THIS_CONNECTS_ISOLATED_UAT=yes
export I_UNDERSTAND_THIS_SUBMITS_WORKBENCH_WRITES=yes
export MJ270_WEBUI_BASE=http://127.0.0.1:55315
export MJ270_RC3_EXPECTED_IMAGE=sha256:6f5994308366005b8db684d368b0b09c67f1dd86dea69eef3f8427f0cf82ef1b
node inbox/mj270/browser-rc3/joint-gr-pg-rc3.mjs \
  --out inbox/mj270/browser-rc3/runs/20261214T114110Z-rc3 \
  --second-session
# 退出码 0
```

## 证据路径

- 本报告：`docs/qa/uat/suites/hive-detail-recovery/runs/2026-12-14-rc3/report.md`
- 脱敏 JSON：`evidence/joint-gr-pg-rc3-report.json`
- 截图抽样：`evidence/screenshots/`（1920×1080；无凭据／行数据）
- 夹具摘要：`evidence/fixture-sha256.json`
- 构建：`inbox/mj270/candidate/evidence.rc3/`
- 脚本：`inbox/mj270/browser-rc3/`

## 独立审阅

首次启动时环境参数覆盖了镜像选择，检查发现仍为 RC2。重新指定 RC3 参数并重建对照容器，页面测试前核对了实际镜像。测试后已关闭对照及数据项目，保留卷。原有 demo 实例保持健康。

**阻塞原因**为旧工作台构建和真实宿主兼容证据缺失，Docker 断连注入判据无效，且未在同一候选完成全矩阵。原生发布通过仅适用于该项修复。第一会话刷新时已是 proven。无额外点击不能证明等待期间禁写。未造出实际条件的选择器结果不计通过。另见[独立审阅](../../../../../../reviews/2026-12-14-hive-detail-cr.md)、[RC2 服务与前台首败](../2026-12-14-rc2/report.md)、[独立对端断连](../2026-12-14-rc2/peer.md)。

## 未覆盖（如实）

- 纯 MCP 合法／拒绝矩阵（主实验）
- DS／EX 组
- PG「首次无基线」「终态缺证明」专用夹具构造
- 导航 IA、客户环境、外发
