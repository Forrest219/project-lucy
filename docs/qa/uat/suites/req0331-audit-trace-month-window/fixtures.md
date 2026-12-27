# 夹具与环境档位：`UAT-SUITE-REQ0331-AUDIT-TRACE-MONTH-WINDOW`

## 环境档位与复用策略

- **最低充分档位**：隔离 Docker `scale`（**2C/4Gi**，仓库统一 UAT 门禁档；历史 2C/2Gi 跑次仍有效，新正式门禁按 2C/4Gi 取证），合成库达到 `site-scale` 量级（≥40 万 calls、≥45 万 turns、≥82 万 events）；`lean` 仅作快验。
- **复用策略**：显式项目名启停；结束后 `docker compose -p <project> down` 保留 named volume；最高等级数据与临时探针不写腾讯云现场。

## 工具与探针

- `webui/server/__tests__/fixtures/req0314-turns-probe.mjs`：`--site-scale`、`--profile-sql`、`--day`、`--month`、`--daily-month`、`--inject-event-lag`、`--pair`。
- `REQ-0317` 共享库：`scripts/uat/lib/process-continuity-gate.mjs`、`scripts/uat/stability-sentinel.mjs --mode=gate`、`npm run lint:uat-anti-greenwash`。
- 证据：`runs/` 下保留 `report.md`、`summary.json`、原始探针/耗时、首败与 SHA-256。
