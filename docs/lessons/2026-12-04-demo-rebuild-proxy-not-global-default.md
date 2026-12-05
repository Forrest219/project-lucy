# 错题：把个别机器的本机代理升格成 demo 重建默认步骤

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-04 |
| 标签 | `ops-delivery` `gate-gap` `sev-med` |
| 环境 | 本机 Docker Desktop arm64；demo `npm run demo:upgrade`；个人规则含 TaiShanNet `127.0.0.1:7890`（仅个别外网模型服务） |
| 相关 | [本机 demo 重建](../runbooks/deployment-docker.md#local-demo-rebuild) · [DEVELOPMENT 本地 Docker demo 重建](../governance/DEVELOPMENT.md#本地-docker-demo-重建) · [Cursor 重建入口](../../.cursor/rules/lucy-docker-cache-rebuild.mdc) · [REQ-0185 验证记录里的机型特例](../reviews/2026-12-04-req0185-demo-upgrade-reliability.md) |
| 状态 | `mitigated`（指引／脚本已纠偏；不等于温缓存升级已通过） |

## 1. 症状与影响

Agent 在 demo 镜像平滑升级卡住拉基础镜像时，把「先启动 TaiShanNet → 检查 7890 → crane 预取」说成默认处置，差点改成所有开发机的重建前置。影响是把单机个性化网络设置升格为共享路径，导致：代理未开时误导排障、与默认直连路径冲突、其他不装 TaiShanNet 的机器被错误要求开代理。

## 2. 复现要点

1. 用户要求「用缓存重建 docker 里的 lucy」。
2. 构建日志出现 Docker Hub 层长时间 `0B / …` 或短暂 EOF。
3. Agent 读取用户规则里的 TaiShanNet／7890（本意仅 Google／Gemini／OpenAI），或 runbook 里个别机型的 crane／代理恢复段，直接当成默认重建步骤。

## 3. 根因

- **合同／指引边界被读扩**：TaiShanNet 用户规则与 REQ-0185「个别机器宿主机代理＋crane 预取」是机型特例，不是共享默认。
- **文档曾可被误读为默认**：runbook「大陆网络」曾把「终端要走代理」与 demo 重建并列；错题／恢复笔记里的代理路径未标明「禁止升格」。
- **环境变量可静默带入**：shell 若 export 了 loopback `HTTP(S)_PROXY`，可能被误当成全局构建配置；代理进程不在时反而制造拒连。

## 4. 为何漏检

- 没有硬性负例：「禁止把本机代理写成所有机器的 demo:upgrade 前置」。
- Agent 规则把「外网模型代理」与「Docker 基础镜像拉取」混用。
- 共享脚本未主动剥离 loopback 代理，个性化 env 容易渗进公共重建。

## 5. 举一反三

1. **本机 demo 重建默认直连**官方基础镜像与 Dockerfile 镜像阶梯；慢下载先看完整层日志／是否冷构建／是否需 `--timeout-seconds`。
2. **禁止默认**启动 TaiShanNet、检查 `127.0.0.1:7890`、设置 `HTTP(S)_PROXY`、或 `crane` 预取；TaiShanNet 规则不覆盖 demo 重建。
3. **机型特例不得升格**：仅委托人明示、且已证实 daemon 直连失败时，才走该机已有代理／预取；不得写进共享脚本默认分支或 Agent 默认话术。
4. **共享脚本剥离 loopback 代理**：`upgrade-lucy.sh` 构建前 scrub `HTTP(S)_PROXY`／`ALL_PROXY` 指向 `127.0.0.1`／`localhost`／`::1` 的值；保留须显式 `LUCY_UPGRADE_KEEP_HOST_PROXY=1`。
5. 改指引时同步清掉相反建议；文档补丁 ≠ 自动化已修好，也不等于当次升级已成功。

## 6. 后续动作

| 动作 | 状态 | 说明 |
|---|---|---|
| Cursor 重建入口、DEVELOPMENT、runbook、旧错题补「默认直连／禁止升格」 | 完成 | 含 §15 大陆网络代理行改写 |
| `upgrade-lucy.sh` scrub loopback 代理＋单测门禁 | 完成 | 登记 ≠ 温缓存升级已 PASS |
| 终止误开的代理路径后重跑平滑升级 | 完成 | 直连构建成功；卷内曾缺 preserve 标记进入 bootstrap，已重建所有者；MCP 兼容套件 NOT RUN |

## 7. 证据指针

- 误开代理话术出现在本会话对卡住构建的处置提议（未改全局 Docker 代理配置）。
- 脚本与测试：`scripts/upgrade/upgrade-lucy.sh`（`scrub_loopback_host_proxies`）、`scripts/upgrade/upgrade-lucy.test.mjs`。
