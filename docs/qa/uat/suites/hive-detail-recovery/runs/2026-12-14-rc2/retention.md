# RC2 前台交叉 CR · 文件留存与无重选重校验

| 元数据 | 内容 |
|---|---|
| 跑次 | `20261214T111556Z-retain` |
| 实例 | 仅对照 `lucy-hd-1214-control` · WebUI `http://127.0.0.1:55315` |
| 镜像 | `project-lucy:hd-1214-rc2-7a0a223f` · Id=`sha256:ad583f28dd778eeafe5729febe3957a83ed411e5ac0b2e93acb21f97410c5307`（与 `inbox/mj270/tasks/rc2-ready.txt` 一致） |
| 映射 | `127.0.0.1:55315->5174` · MCP `58015->7879`（本臂未调用 MCP） |
| 视口 | 1920×1080 · headed Chrome · `softReload=false` |
| 范围 | 第一会话缺表 validate dryRun + PG 进度刷新 + **SIMULATED** 断连／恢复 + 重开抽屉无重选文件再校验 |
| 禁止项 | 第二会话、发布、同步索引、启停服务、改 `rc2-ui-done.txt` |
| 证据根 | `inbox/mj270/retain-rc2/runs/20261214T111556Z-retain/` |
| 脚本 | `inbox/mj270/retain-rc2/retain-reopen-revalidate-rc2.mjs`（派生自 `browser-rc2/joint-gr-pg-rc2.mjs`） |
| 夹具 | `app_user_tail_behavior_i_d.yaml` · sha256=`449b4af70b563cfbf2193efa786e17e36481ec7c2034cba8f6eb0b52a534436b` |
| 总墙钟 | **5824 ms**（脚本内 wallMs） |
| 判定 | **PASS**（exit 0）· `failIds=[]` |

## 命令与退出码

```bash
export MJ270_BROWSER_EXEC=execute
export I_UNDERSTAND_THIS_CONNECTS_ISOLATED_UAT=yes
export MJ270_WEBUI_BASE=http://127.0.0.1:55315
# 未设置 I_UNDERSTAND_THIS_SUBMITS_WORKBENCH_WRITES
node inbox/mj270/retain-rc2/retain-reopen-revalidate-rc2.mjs \
  --out inbox/mj270/retain-rc2/runs/20261214T111556Z-retain
# EXIT:0
```

首次实跑（`20261214T111532Z-retain`）全部观测项已绿，但报告写出时误调 `ledger.snapshot` 崩溃（exit 经管道未计）；修正为 `ledger.summary` 后重跑本跑次。截图目录两跑均有；以本跑次 `retain-report.json` 为准。

## 分列计时（浏览器墙钟 vs API 中位）

| 步骤 | 种类 | browserMs | apiMedianMs | ok |
|---|---|---:|---:|---|
| primaryReady | REAL | 551 | 113 | true |
| GR-upload-failure-retain（缺表 dryRun→关抽屉） | REAL | 1180 | 208 | true |
| cross-zone-pg-refresh-gr-retain | REAL | 358 | 34 | true |
| PG-E4-sim-abort（route.abort，无 soft-reload） | SIMULATED | 257 | — | true |
| PG-E4-sim-recover（unroute+刷新） | SIMULATED | 53 | 18 | true |
| reopen-drawer-revalidate-no-repick | REAL | 971 | 10 | true |
| retain-not-hint-only（合成闸） | — | — | — | true |

动作账：total=9 · gr-upload=5 · pg-progress=3 · other=1。无 publish／sync-index 提交。

## 关键证据（不可 hint-only）

1. **关抽屉前**抽屉内 `semantic-asset-publish-files` 文件胶囊真实可见（`drawerFilePillTrue=true`），非仅提示文案。
2. **面板** `grain-upload-retained-files` 列表本次为 **false**（`validation.files[]` 在 `OVERLAY_MISSING_TABLE` 下可空）；`filenameInHint=true` **单独不足以判留存**。
3. **PG 刷新与 SIMULATED 断连／恢复后**，缺表提示仍在 GR 区；恢复后 guidance body 再可见、error 消失。
4. **重开抽屉**：文件胶囊再次真实可见（截图 `06-reopen-drawer-file-pill.png`）。
5. **未再 `setInputFiles`**：以 `schema:dim->app` 切换回同一目标触发第二次 validate；`setInputFilesUsed=false`。
6. **请求体仅保留散列**：首／次 validate POST 均 `contentBytes=455`，`contentSha256=449b4af7…534436b`（与夹具文件一致）；证据 JSON 不含 YAML 原文。错误码两次均为 `OVERLAY_MISSING_TABLE`，HTTP 200，`valid=false`，提交钮保持禁用。

## 截图

| 文件 | 含义 |
|---|---|
| `01-primaryReady.png` | 工作台 primaryReady |
| `02a-drawer-after-validate.png` | 缺表 dryRun 后抽屉内文件与错误 |
| `02-after-close-panel-retain.png` | 关抽屉后面板保留提示 |
| `03-pg-refresh-retain.png` | PG 刷新后 GR 仍保留 |
| `04-pg-e4-abort.png` | SIMULATED 断连错误面 |
| `05-pg-e4-recover.png` | 恢复后面板 |
| `06-reopen-drawer-file-pill.png` | 重开后原文件胶囊仍可见 |
| `06-reopen-revalidate-done.png` | 无重选重校验完成后关抽屉 |

## 风险与边界

- 本臂只证明 **对照实例** 上会话内 React 态留存与无重选重校验；不代表主实验 `:55314` 矩阵、第二会话发布或纯 MCP 矩阵已绿。
- PG-E4 断连为 **SIMULATED**（Playwright `route.abort`），已与 REAL dryRun 分列标注。
- 面板 `retained-files` 列表缺席时，必须以抽屉胶囊 + 请求体散列对齐夹具为硬证据；不得用「提示含文件名」染绿。
- 未改产品代码、阶段台账、导航或 `rc2-ui-done.txt`；未启停 Docker。

## 建议提交边界（供委托人）

仅当需要归档本交叉 CR 证据时，建议边界为：

- `inbox/mj270/retain-rc2/**`（脚本、夹具副本、本跑次报告与截图）
- `docs/qa/uat/suites/hive-detail-recovery/runs/2026-12-14-rc2/retention.md`

勿夹带他人未提交改动、`browser-rc2` 全量第二会话失败证据或产品源码。
