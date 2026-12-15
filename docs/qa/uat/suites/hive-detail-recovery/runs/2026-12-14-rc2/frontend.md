# RC2 前台 · GR/PG E1–E9（lucy-hd-1214-control）

| 元数据 | 内容 |
|---|---|
| 跑次 | 2026-12-14 RC2 · control only |
| 目标 | `http://127.0.0.1:55315` · 项目 `lucy-hd-1214-control` |
| 镜像 | `project-lucy:hd-1214-rc2-7a0a223f` · `sha256:ad583f28dd778eeafe5729febe3957a83ed411e5ac0b2e93acb21f97410c5307`（与 `inbox/mj270/tasks/rc2-ready.txt` 一致） |
| 端口映射 | `5174/tcp=55315` · MCP `7879/tcp=58015`（本臂未连 MCP） |
| 视口 | 1920×1080 · headed Chrome · `visibilityState=visible` |
| soft-reload | **未使用**（`softReloadUsed=false`）；PG-E4 在 SPA 缓存现场下 `route.abort` + 刷新 |
| 产品改动 | 无 |
| 脚本 | `inbox/mj270/browser-rc2/joint-gr-pg-rc2.mjs`（派生自 browser-cr／browser/lib） |
| 终跑 | `inbox/mj270/browser-rc2/runs/20261214T112023Z-rc2` · 退出码 **0** · fail=[] |

## 独立 CR 判定

**FAIL**。原生抽屉提交缺幂等键，服务返回 400。补参数后同会话 API 完成发布，随后相同文件无差异。两次均不能证明原生提交成功。下表只记录脚本所见。首访不能证明空基线、筛选空结果或终态缺证明，未实际构造的状态不计通过。[独立重开抽屉与内容摘要核验](retention.md)另证文件留存。

## 脚本观测

| 项 | 结果 | 说明 |
|---|---|---|
| 镜像／端口预检 | PASS | 仅 control；拒 55314 |
| 连接下拉 `semantic-asset-publish-connection` | PASS | 选中 `hive-jd` |
| Schema 下拉 `semantic-asset-publish-schema` | PASS | 选中 `app` |
| GR 首访 | 部分覆盖 | 同一次时间线 |
| GR-E4 OVERLAY_MISSING_TABLE | PASS | publish.py 形 `name`+`grain`、无 `table`；抽屉／面板分区定位 |
| 文件／错误保留 | PASS | 关抽屉后 hint+retain-note+文件名在 hint；`grain-upload-retained-files` 列表因 validate `files=[]` 未挂出（如实） |
| PG 首访 | 部分覆盖 | primaryReady 后等待 body／error settle，禁止纯 loading 过关 |
| PG 刷新不冲 GR | PASS | REAL |
| PG-E4 模拟断网 | PASS | **SIMULATED**；无 reload；旧 proven body 隐藏、错误可见、同步指针隐藏、sync 禁写、GR 保留 |
| PG-E4 恢复 | PASS | unroute + 刷新；无 reload |
| 第二会话相关发布 | SKIPPED（本终跑） | validate `noChange`（合法 grain 已与现场一致）；见下方「相关发布」 |
| GR-E6 成功回执 | SKIPPED | 随第二会话 noChange |

**未虚报全绿套件**：本文件只覆盖 GR/PG 前台臂；DS/EX/MCP 矩阵不在本臂。

## REAL vs SIMULATED

| 臂 | 标记 | 证据 |
|---|---|---|
| 缺表上传失败 + 保留 | REAL | validate `OVERLAY_MISSING_TABLE`；抽屉／面板 hint |
| 连接／Schema 选择 | REAL | hive-jd / app |
| PG 刷新跨区 | REAL | |
| PG-E4 abort／recover | **SIMULATED** | `page.route` abort `publish-authority` |
| 相关发布（有 delta 时） | REAL | 见 `frontend-evidence/prior-related-publish/`（`20261214T111815Z-rc2`）：抽屉提交先得 `SEMANTIC_IDEMPOTENCY_KEY_REQUIRED`，同会话 `page.request` 补 `idempotencyKey`+`planDigest` 后 HTTP 200，session1 观测到 `waiting` |

明示：抽屉 UI 对 maintenance batch **未带 idempotencyKey** 会 400；这是产品抽屉缺口，本臂未改产品，以 API-assist 完成合法声明并披露。终跑因 `noChange` 未再写。

## 计时（浏览器 vs API，分列）

终跑抽样（ms）：

| id | browserMs | apiMedianMs |
|---|---:|---:|
| primaryReady | 1127 | 58 |
| GR-upload-failure-retain | 1067 | 20 |
| cross-zone-pg-refresh-gr-retain | 371 | 8 |
| PG-E4-sim-abort | 307 | — |
| PG-E4-sim-recover | 56 | 27 |
| second-session (noChange) | 1169 | 41 |

写次数（终跑）：`publishSubmitClicks=0`，`syncIndexClicks=0`。有 delta 的先验跑次：`publishSubmitClicks=1` + API-assist 一次。

## 测试命令

```bash
cd "$LUCY_REPO"
export MJ270_BROWSER_EXEC=execute
export I_UNDERSTAND_THIS_CONNECTS_ISOLATED_UAT=yes
export I_UNDERSTAND_THIS_SUBMITS_WORKBENCH_WRITES=yes
export MJ270_WEBUI_BASE=http://127.0.0.1:55315
node inbox/mj270/browser-rc2/joint-gr-pg-rc2.mjs \
  --out inbox/mj270/browser-rc2/runs/20261214T112023Z-rc2 \
  --second-session
# 退出码 0
```

## 证据路径

- 报告：`frontend-evidence/joint-gr-pg-rc2-report.json`
- 截图：`frontend-evidence/screenshots/`（1920×1080；含夹具身份徽标，无客户凭据／行数据）
- 夹具摘要：`frontend-evidence/fixture-sha256.json`
- 相关发布先验：`frontend-evidence/prior-related-publish/`
- 脚本：`inbox/mj270/browser-rc2/`（含 README）

## 风险与建议提交边界

1. **勿提交** 产品代码／阶段台账／导航；本臂仅 `inbox/mj270/browser-rc2/**` 与本 `frontend.md`＋`frontend-evidence/**`。
2. 抽屉 maintenance 发布缺 `idempotencyKey` → 建议另开产品修复 REQ；验收勿把 API-assist 当成抽屉 UI 已修好。
3. `grain-upload-retained-files` 依赖 validate `files[]`；现场 OVERLAY_MISSING_TABLE 常空 `files`，文件身份落在 hint／retain-note——判据已按合同「保留原文件」覆盖，勿只认列表 testid。
4. 本臂未启停容器、未碰主实验 `:55314`、未改权限配置。

## 未覆盖（如实）

- 纯 MCP 合法／拒绝臂（主实验矩阵）
- DS／EX 组
- 导航 IA
- 客户环境／外发
