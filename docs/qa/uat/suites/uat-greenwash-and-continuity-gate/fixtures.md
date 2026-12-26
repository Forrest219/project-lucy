# UAT-SUITE-UAT-GREENWASH-AND-CONTINUITY-GATE 夹具说明

> 遵守 [`CONVENTIONS.md`](../../CONVENTIONS.md)「环境档位选型」与「fixtures 可写／禁写」；水位数字仅引用 [`scale-baseline.md` §0](../../scale-baseline.md#0-环境档位选型leanscale)，不复制第二套口径。

## 环境档位与复用策略

| 档位 | 适用用例 | 入口与复用策略 | 资源与前置检查 |
| --- | --- | --- | --- |
| **`lean`（隔离栈）** | `UGCG-R0`、`UGCG-01`、`UGCG-02`、`UGCG-05`、`UGCG-06`、`UGCG-07`、`UGCG-08` | 独立 Compose 项目（建议 `lucy-uat-ugcg-lean`）与独立回环端口（如 WebUI `55318`、MCP `57918`），不触碰本机共享 `compose` 卷；`UGCG-07` 含受控 `SIGKILL` 进程注入，**必须在可丢弃隔离栈执行** | `/api/livez` 返回 `200`；`/api/admin/diagnostics/runtime-summary` 与 `/api/admin/diagnostics/causal` 管理员可读；**执行 `UGCG-06` 须在隔离栈显式注入环境变量 `LUCY_OPS_STEP_UAT=1`**（否则 `ops-step-uat` 诊断注入路由返回 `404`，`UGCG-06` 须记 `BLOCKED`） |
| **`scale`（隔离栈）** | `UGCG-R0`、`UGCG-03`、`UGCG-04` | 复用本机已达标 `scale` named volume（先跑 `npm run uat:scale-baseline` 只读检查，退出码 `0` 才开跑；缺数据水位再 `uat:scale-baseline:ensure`，禁止无故抬档至 `target-10k`） | 满足 `scale-baseline.md` 全局规模基线（含百万级审计行）；`lean` 档下 `UGCG-03`/`UGCG-04` 一律记 `BLOCKED`，不得用单测回放替代实栈负控 |

## 凭据与环境变量（禁写明文）

- 管理员凭据通过环境变量（`LUCY_DEMO_ADMIN_ID` / `LUCY_DEMO_ADMIN_PASSWORD`、`LUCY_SENTINEL_ADMIN_ID` / `LUCY_SENTINEL_ADMIN_PASSWORD`）或仓库外 `0600` 凭据文件路径（`LUCY_DEMO_LOGIN_FILE` / `--password-file`）注入进程，**禁止**将口令、Token 或 cookie 写入本目录或跑次报告。
- 目标地址与容器名通过 `LUCY_DEMO_WEBUI`、`LUCY_DEMO_CONTAINER`（或各脚本对应的 `--base-url` / `UAT_WEB` / `UAT_CONTAINER` / `UAT_OUT`）指定，输出原始证据写入 `inbox/` 后再向 `runs/` 落盘脱敏摘要报告。

## `UGCG-07` 精确 `SIGKILL` 注入约定

- 禁止使用 `pkill -9 -f "webui/server"`（容器镜像 `debian:bookworm-slim` 未必预装 `pkill`，且命令行可能为编译产物路径或存在误杀 supervisor 风险）。
- 统一通过读取容器黑盒心跳 `/data/lucy/.ktx-ui/runtime-heartbeat.json` 获取当前 WebUI Node 精确 `pid` 后发送 `SIGKILL`：

```bash
docker exec "${LUCY_DEMO_CONTAINER}" node -e \
  'const fs=require("fs"); const hb=JSON.parse(fs.readFileSync("/data/lucy/.ktx-ui/runtime-heartbeat.json","utf8")); if(!Number.isInteger(hb.pid)||hb.pid<=1) process.exit(2); process.kill(hb.pid,"SIGKILL"); console.log("killed pid="+hb.pid+" prevRunId="+hb.processRunId);'
```

## 一键前置自动化入口（S3 实施后执行）

```bash
node --check scripts/uat/lib/process-continuity-gate.mjs \
  && node --check scripts/uat/stability-sentinel.mjs \
  && node --check scripts/uat/req0296-0297-scale-uat.mjs \
  && node --check scripts/uat/roles-agent-scale-stress.mjs \
  && node --check scripts/uat/ops-step-suite.mjs \
  && node --check scripts/lint/uat-anti-greenwash-gate.mjs

node --test \
  scripts/uat/__tests__/process-continuity-gate.test.mjs \
  scripts/uat/__tests__/stability-sentinel.test.mjs \
  scripts/uat/__tests__/req0296-0297-scale-uat.test.mjs \
  scripts/uat/__tests__/roles-agent-scale-stress.test.mjs \
  scripts/uat/__tests__/ops-step-suite.test.mjs \
  scripts/uat/__tests__/req0310-continuity.test.mjs \
  scripts/lint/uat-anti-greenwash-gate.test.mjs

npm run lint:uat-anti-greenwash
npm run lint:uat-verdict
npm run lint:spec-suite
npm run test:ci-workflow-contracts
```

## 清理与收口

- 跑完 `UGCG-05` 如执行过 `seed`，须执行 `cleanup` 确认零 `uat_racs_*` 残留。
- 所有隔离栈跑次结束后执行 `docker compose -p <project> down`（保留 named volume，不删数据卷）。
