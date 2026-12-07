# REQ-0185 正式冷构建与默认 300s 温缓存重建实测记录（S5 工程门禁出口）

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0185 正式冷构建与默认 300s 温缓存重建实测记录 |
| 文档类型 | Review |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-07 |
| 撰写人 | KSCC #3 ＋ Antigravity（复核与收口） |
| 委托人 | xingchen |
| 基于材料 | [REQ-0185 正文](../backlog/entries/REQ-0185-demo-upgrade-reliability.md) · [前次验证记录](2026-12-04-req0185-demo-upgrade-reliability.md) · `scripts/upgrade/upgrade-lucy.sh` · `Dockerfile` |
| 适用范围 | `REQ-0185`（本机 Docker 重建可靠性修复，工程门禁，不入 0.40 核心分母）最终实机验证与 S5 出口；**≠ 完整 MCP 兼容 PASS；≠ 可上线** |
| 输出位置 | `docs/reviews/2026-12-07-req0185-cold-warm-validation.md` |

## 1. 测试环境与隔离边界

- **干净工作树**：通过 `git worktree add --detach /private/tmp/lucy-req0185-wt HEAD` 创建隔离干净树，提交 `0c4fd4cf639274f535198023d42fa3438b3a5648`（`dirty=0`），不携带主工作区任何未提交改动。
- **隔离栈与镜像**：`COMPOSE_PROJECT_NAME=lucy-uat-req0185`，通过临时 compose override 指定独立镜像标签 `project-lucy:req0185-test` 及独立端口 `55218:5174`、`57918:7879`，全程未触碰 `compose-lucy-1`、`lucy-v3-wrc-*`、`lucy-attachment-ref-*` 及 `project-lucy:demo`。
- **网络条件（如实披露）**：本机 Docker daemon 直连 `registry-1.docker.io` 返回 EOF 且宿主代理 `7890` 未运行；通过临时 compose build-args override 传入 `LUCY_BASE_REGISTRY: docker.io`（命中 daemon 已配置 mirror，pinned digest 不变，**未修改全局 Docker／代理配置**）。
- **兼容逃生声明**：执行时显式设置 `LUCY_MCP_COMPAT=0`，聚焦 `REQ-0185` 核心重建可靠性与 300s 温缓存目标；完整 MCP 兼容（P1-53）记为 `NOT RUN`。

## 2. 实测结果总表

| 轮次 | 命令口径 | 构建耗时 | 容器重建／就绪 | 保留核验 | 核心总耗时 | 结果 |
|---|---|---|---|---|---|---|
| **冷构建（`cold3`）** | 正式入口 `--no-cache --timeout-seconds 1200` | `301.3s`（`301323 ms`） | recreate `2.6s`／ready `33.9s` | `preserve check ok`（`59 ms`） | **`342.5s`**（`17:52:46Z`→`17:58:28Z`） | **PASS**（exit 0） |
| 缓存未命中对照组（`warm3`） | 默认 `300s` 预算（隔夜后 `ktx install layer: MISS`） | `254.0s` | recreate `6.6s`／ready `36.7s` | 仅余 `126 ms` 触发预算取消（exit 124） | `300s` 精准截止 | 按设计超时拦截（exit 1） |
| **温缓存重建（`warm4`）** | **默认 `300s` 预算**，无 `--no-cache`／无 `--fresh` | **`3.4s`**（`3387 ms`，`ktx install layer: CACHED`） | recreate `2.7s`／ready `118.4s` | **`preserve check ok`（`preserved=true`）** | **`131.9s`**（`131881 ms` ≪ `300s`） | **PASS**（exit 0） |

### 关键实测核对

1. **镜像与代码真实性**：
   - `cold3` 生成新镜像 `sha256:c7f86e6560fb52ea07a96ecda2027e144695e29f562354a483b7fc3b205742a2`，`warm4` 生成 `sha256:3394c17c5224396eb7f6b42894ad4f9686ea0de466cd07f1bf7e712290446fee`。
   - `warm4` 跑后 `GET http://127.0.0.1:55218/api/health` 返回 `ok: true`、`data.status: "ok"`、`lucyVersion: "0.40.0"`、`gitSha: "0c4fd4cf639274f535198023d42fa3438b3a5648"`、`gitDirty: false`、`ktxRuntime.ready: true`；`GET /api/branding` 返回 HTTP `200`。
2. **默认 300s 预算与超时兜底双实证**：
   - 温缓存命中时（`warm4`），核心总耗时 **131.9s**，远低于 300s 目标，且前后快照 `preserve-verify` 通过（`preserved=true`）。
   - 缓存未命中时（`warm3`），共享预算在 300s 处按期终止后续阶段（exit 124）并明确报告 `preservation is NOT verified`，未假成功。
3. **前序自动化门禁（2026-12-04 已通过）**：47 项 upgrade 单测／集成回归、34 项 `smoke:p0:upgrade-lucy:test`、build-context 隔离测试、Bash 3.2 语法检查均 PASS。

## 3. 跑后清理与零残留核对

- 已执行 `docker compose -p lucy-uat-req0185 ... down -v`、移除残余已退出容器与卷、`docker rmi project-lucy:req0185-test`、`git worktree remove --force /private/tmp/lucy-req0185-wt` 及清理 `/private/tmp/lucy-req0185*`。
- 核对结果：`req0185` 容器 **0**、卷 **0**、网络 **0**；受保护容器（`compose-lucy-1`、`lucy-v3-wrc-lucy-1`、`lucy-attachment-ref-lucy-1` 等）全部 healthy；`project-lucy:demo` 镜像维持 `sha256:3962a78e219598fd4e53232d73545bf9de8c0ced0bbbbb949a3bcd37068bc46f` 未改动。

## 4. 结论与边界

- **结论**：`REQ-0185` 正式冷构建、默认 300s 温缓存重建、数据卷保留核验与前序自动化回归全部通过，**工程门禁出口达成，升 S5**。
- **边界**：本记录不代表完整 MCP 兼容（P1-53 `NOT RUN`）、不代表 WebUI 业务验收、不入 0.40 核心分母、**≠ 可上线**。
