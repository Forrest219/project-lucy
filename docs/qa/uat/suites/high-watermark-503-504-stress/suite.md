# UAT-SUITE-HIGH-WATERMARK-503-504-STRESS — 503／504 历史故障 × 高水位可复用压力测试套件

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-HIGH-WATERMARK-503-504-STRESS` |
| 总账 ID | **REQ-0202**（跨套件对靶：`REQ-0171`／`0172`／`0173`／`0143`／`0162`／`0186`／`0189`） |
| 目标 | v1.2。按变更选择定向验证，完整基准保留 Tier 1–3 及失败短路。 |
| 合同回链 | [Spec](../../../../specs/lucy-20261206-high-watermark-503-504-stress-suite-spec.md) v1.2 `SC-01`–`SC-08`；[REQ-0202](../../../../backlog/entries/REQ-0202-high-watermark-503-504-stress-suite.md)；性能关联 [UAT-SUITE-MCP-INQUIRY-PERF](../mcp-inquiry-performance/suite.md)（`UAT-MIP`）；勾连 [e2e-ledger](../../../../governance/e2e-ledger.md) |
| cases | [cases.md](cases.md) |
| fixtures | [fixtures.md](fixtures.md) |
| 跑次归档 | [历史与缺口](runs/README.md) · 整套 FAIL，开发台 S3。2026-12-14 仅复评。 |

## 必做环境

- **隔离 Docker Compose（`split + WAL`）**：优先复用核验一致的干净候选镜像，再按档位叠加 `docker-compose.demo.split-wal.yml` 与资源限制层（**务必带 `--no-build`**），严禁污染日常 demo 主卷。
- **数据水位**：
  - Tier 1／Tier 2：`target-3m`（`npm run uat:scale-baseline:check:target-3m` 退出 `0`）；
  - Tier 3：`target-10k`（`npm run uat:scale-baseline:check:target-10k` 退出 `0`）；
  - **在 `lean` 档跑本套件一律记 `BLOCKED`，禁止缩夹具凑绿。**
- **资源档**：Tier 1 与 Tier 3 门禁档为 **`2C/4Gi`**；Tier 2 并发摸高档为 **`4C/4Gi` vs `4C/8Gi`** 分时配对（Tier 3 `HWS-06` 可附 `4C/8Gi` 对照）。
- **伴随哨兵（强制）**：全过程后台运行 `node scripts/uat/stability-sentinel.mjs --mode=gate`。
- **真实入口（强制）**：WebUI 用例须使用**真实前台 Chrome `1920×1080`**，浏览器耗时与 API 耗时分列；MCP 用例须使用真实公开 MCP 入口与独立已授权凭据。

## 选例与完整基准

按[联验规则](../../../../plans/lucy-20261213-req0143-req0202-combined-uat-plan.md#增量验证与证据复用)选择分项。定向验证仅做目标档 R0 和所选用例，必须全程保留哨兵，单独标明环境差异与未覆盖项。仅诊断时可使用小样本，不能作为正式分项。下表为完整基准。SC-08 在 REQ-0172 W2 和 REQ-0171 W3 交付后由 GOV3-05 联判，此前 NOT RUN。

| 层级 | 用例 | 属性 | 墙钟预估 | 说明 |
|---|---|---|---|---|
| 前置 | `HWS-R0` | 必做 | ~5 min | 镜像冻结、三进程树核验、水位 `check=0`、伴随哨兵起跑 |
| **Tier 1（Day-0 阻断层）** | `HWS-01`、`HWS-02`、`HWS-03` | **必做（一票否决）** | ~15–20 min | 宽角色保存／写窗零 503／并发写排队／行策略 Tab 零 504／长 SSE 保活；**任一项 FAIL 立即停跑** |
| **Tier 2（高水位并发混压）** | `HWS-04`、`HWS-05` | **必做** | ~45–60 min | `C20→C35→C50` 并发问数叠加控制面高压与强杀重启（`4C/4Gi` vs `4C/8Gi`）；20 路冷去重与两张管理重页冷读 |
| **Tier 3（万表新水位极限）** | `HWS-06`、`HWS-07` | **必做**（仅跑 Tier 1–2 时记缺口，不标整套 PASS） | ~30–40 min | `target-10k` 冷启动稳态与 5,000 表宽角色打开；2,000–5,000 表大批量启用写韧性 |

## 边界

- 登记 ≠ 执行；本套件 `PASS` ≠ 功能合同收口（各功能仍归各自 Spec 与套件） ≠ 可上线。
- 只跑 Tier 1（Day-0）可用于每次更新后的快速打假并留档 `runs/`，但不得在 `INDEX.md` 中将整套标为 `PASS`。
- 凭据与口令只通过仓库外 `0600` 私有文件或环境变量注入，严禁写入 `runs/` 报告或截图说明。
