# G-DAY0 — 最终共享候选 Day-0（主列车统一验证轨开跑）

| 字段 | 内容 |
|---|---|
| 日期 | 2026-12-06 |
| 候选 | `lucy-v0.40@750f43bc`（worktree `uat-gday0`，`gitDirty=false`） |
| 镜像 | `project-lucy:demo`＝`sha256:503b3fc894c59533ce0e4ab4b690d3275a320406bc617461273272345ef56818`（linux/arm64；ELF 门禁 `assert-image-elf-arch` PASS） |
| 构建 | `lucy-builder-host`（docker-container driver）；宿主网络受限，基础镜像经本地 registry `127.0.0.1:5001` 提供（digest 为同镜像重打包，层内容与 Docker Hub pin 一致）；显式 `--build-arg TARGETPLATFORM=linux/arm64 TARGETARCH=arm64 LUCY_GIT_SHA=… LUCY_GIT_DIRTY=0` |
| 环境 | 独立 Compose 项目 `lucy-gday0`；split WAL 运行时（supervisor＋ktx＋proxy＋control）；lean 数据（demo MySQL）；WebUI `:55178`、MCP `:57883` |
| 迁移 | `stage-access-wal`：sourceDigest `f8a2607ffcb5ed5c715c2bbd5358852242f7860c48d8e73ddf6f2765c2b2c266`；4 roles／3 agents／2 tokens／0 revoked；policyRev=1 |
| 结果 | **Day-0 PASS**（基础设施取证）；**四套全量 BLOCKED**——seed↔WAL 兼容 gap（见下「统一验证轨阻塞」） |

## Day-0 取证

| 分项 | 实测 |
|---|---|
| `gitSha` | `750f43bc65b36a3c4a82c17a1191f74304d480e4`；`gitDirty=false` |
| Proxy `/livez` | `{"ok":true}` |
| WebUI `/api/health` | `ok:true`；`ktxRuntime.ready=true`；policyVersion `wal-…`（[证据](evidence/day0-health.json)） |
| WAL 权威状态 | migration `completed`；policyRev=1；roles=4／agents=3／tokens=2／revoked=0（[证据](evidence/day0-wal-authority.json)） |
| 回执 | migration-import `committed`＋`runtime_ack=1`；签发 token 回执 `policy_rev=2`＋`runtime_ack=1`（[证据](evidence/day0-wal-receipts.json)） |
| 所有者 bootstrap | `POST /api/auth/bootstrap`（`X-Lucy-Bootstrap-Token`）→ 200；`uat_owner`（owner） |
| Token 签发 | `POST /api/admin/agents/demo_agent/tokens` → 200；policyRev=2；`policyRuntimeAck=true`（[证据](evidence/day0-token-issue.json)） |
| 纯 MCP `initialize` | 200；server `ktx 0.16.0`；instructions 注入（[证据](evidence/day0-mcp-init.json)） |
| 纯 MCP `tools/list` | 200；10 tools（data-plane）；`lucy_ops_*` 不在列表（正确）（[证据](evidence/day0-mcp-tools.json)） |
| 纯 MCP `lucy_query` | 200；`sum(superstore_orders.sales)`＝`1459476.0953`；latency≈439ms；answer_verifiability＋SQL＋行数据（[证据](evidence/day0-mcp-query.json)） |
| 预期拒绝：未授权工具 | `lucy_ops_connection_tables` → `ops_not_granted:lucy_ops_connection_tables`（工具级拒绝正确） |
| 预期拒绝：无效 Token | 401 Unauthorized（`invalid-token-12345`） |

## 过程记录（与 r3-w2 Day-0 的差异）

1. 首次启动 proxy／control-plane 反复失败：WAL 权威模式要求先执行 `stage-access-wal`（fresh 卷无 `.lucy-access`）；手动执行迁移后恢复。
2. 失败重试触发 supervisor circuit OPEN 且状态持久化；重启后需先 `docker stop` → 删除 `<ipcDir>/supervisor/*.state.json` → 再 `start`，否则 `state_recovered` 继续恢复 circuit-open 而不 spawn。
3. 上述两点是**运行手册级发现**（fresh WAL 候选栈的初始化顺序），不是产品缺陷证据；建议后续写入 `docker-compose.demo.split-wal.yml` 头注释或 demo split 升级脚本。

## 统一验证轨阻塞（R3 出口前的真 gap）

**seed-target-3m 与 WAL 权威运行时不兼容**：

- `scripts/uat/seed-target-3m.mjs` 通过 `docker cp` 直写容器内 `/data/lucy/webui/config/access.yaml`（legacy 权威文件）灌入 `uat_role_wide_3k`（2800 表）／`uat_role_catalog_bound`／`uat_role_small` 与 Agent／Token 夹具；
- WAL 权威运行时（`LUCY_SPLIT_WAL_READONLY_TEST=1`）只认 `.lucy-access/access.sqlite`，且 `stage-access-wal` 迁移为一次性门闩（`completed_for_different_source` 拒绝二次导入）；
- 实测：seed 后 `roles` 表仍为迁移导入的 4 条，`uat_role_wide_3k` 经 `GET /api/admin/roles/uat_role_wide_3k` 404；`check-uat-scale-baseline --profile target-3m` 的内容维度 PASS 读的是 legacy `access.yaml`，**不能作为 WAL 栈夹具就绪的证据**；
- 水位校验现状：内容维度全 PASS＋资源档经 `docker update --memory 4g --cpus 2` 修复后 PASS（退出码 0）——但按上述口径，该 PASS 只证明 legacy 夹具，不构成 WRC/LCR/RWD 的正式夹具门槛。

**修复方向（须另行授权/排期，不属本跑次）**：seed 改走控制面写端口（admin API → WAL write port），或提供受控的「WAL 重导入」维护通道。修复后重跑 seed＋水位校验，四套 G-SUITE-* 才具备正式开跑条件。

## 边界

- 本 Day-0 为**最终共享候选**的基础设施取证；CDP Day-0 维度的 WAL／health／MCP 探针／预期拒绝全部有证。
- `target-3m` 夹具已在 legacy 路径灌入并过水位校验；但 WAL 权威栈的正式夹具依赖 seed↔WAL 兼容修复（见阻塞节），四套 G-SUITE-* 全量与 REQ-0162 BTO r2 在修复前 **BLOCKED**。
- 未执行 CDP-01–09 完整套件；浏览器臂（CDP-08 等）须真实前台 Chrome＋即时计时，另行跑次取证。
- 资源档：Docker 默认（非 `2C/4Gi` 门禁档）；lean 数据。规模档判定须另起 `target-3m` 栈，不得以本栈主张。

## 原始证据

| 文件 | 内容 |
|---|---|
| [day0-health.json](evidence/day0-health.json) | WebUI `/api/health` 全量 |
| [day0-wal-authority.json](evidence/day0-wal-authority.json) | WAL 迁移／权威状态＋计数 |
| [day0-wal-receipts.json](evidence/day0-wal-receipts.json) | policy_revisions＋idempotency 回执 |
| [day0-mcp-init.json](evidence/day0-mcp-init.json) | MCP initialize 响应 |
| [day0-mcp-tools.json](evidence/day0-mcp-tools.json) | MCP tools/list 响应 |
| [day0-mcp-query.json](evidence/day0-mcp-query.json) | MCP lucy_query 实跑 |
| [day0-token-issue.json](evidence/day0-token-issue.json) | Token 签发回执（2026-12-16 仅保留写入状态、日期、操作标识、版本和生效回执，原 HTTP 200 见上表） |
| [image-digest.txt](evidence/image-digest.txt) | 候选镜像 digest |
