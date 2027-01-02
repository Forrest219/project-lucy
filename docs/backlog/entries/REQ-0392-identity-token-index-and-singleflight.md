# REQ-0392：大规模 Agent／凭据下 `identity.ts` O(1) 哈希索引缓存与冷加载并发合并

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文（一需一档）。**不是**功能 Spec，**不构成**上线或发布授权 |
| 稳定 ID | `REQ-0392` |
| 类型 | `性能与稳定性优化`（单进程默认代理鉴权路径 O(N) 扫描收敛与冷加载防雪崩） |
| 优先级 | `P1`（不入既有核心分母） |
| 目标版本 | v0.46.0 · [2027-01-02 规划](../README.md#plan-046-0102) |
| 阶段 | S5｜v1.0 功能合同已收口 · [专项复验](../../qa/uat/suites/req0392-identity-cache/runs/2027-01-02.md) |
| 授权边界 | 2027-01-02 委托人批准先验收、再按实修复并推进 S5，单独提 PR，暂不合并。原授权为 2027-01-01 委托人明示确认 `2+3`（`2C/4Gi` 容器实测 + 入池并直接实施 `identity.ts` 索引缓存优化）；仅限 `webui/server/proxy/identity.ts`、配对单测与需求池登记，不改对外协议、错误码、ACL 语义、WebUI 或导航 IA |

## 2027-01-02 收口

原工程出口为单测和容器基准，先实施后补合同。补验发现强读与普通读并发、旧格式快照协议元数据两处问题，修复提交 `2ac55c826`，T01–T10 通过。保留下方原始基准与当时决策。

## 来源与背景

- 任务：核实「大量 Agent／凭据规模下 `identity.ts` 兜底 O(N) 扫描耗时未实测」风险项，明确其真实生效路径、量化容器限额下的实际开销，并决定是否实施最小优化。
- 证据：
  1. **代码路径核实**：默认单进程模式（`webui/server/index.ts` `startServer()` → `buildProxy()` 未传 `dataPlane`）下，`webui/server/proxy/mcp-proxy.ts` 直接以 `identifyRequestDetailed` 作为全部 MCP 请求的鉴权路径，而非仅在异常时触发的兜底；每次热缓存请求均 O(N) 遍历 `users × tokens` 并逐条分配 `configuredTokenHashes` 数组。此外 `loadConfig()` 在 30s `CACHE_TTL` 过期后无并发 single-flight 合并。
  2. **优化前 `2C/4Gi` Docker 容器实测**（OrbStack `linux/arm64`，`cgroup cpu.max=200000 100000`、`memory.max=4294967296`，Node `v22.23.5`，`docker compose -f deploy/compose/docker-compose.demo.yml -f deploy/compose/docker-compose.customer-stability.yml`，真实 `identity.ts` + 临时 SQLite `isTokenRevoked` 基线 p50 = `19.5 µs`）：
     - `500 × 3`（1,500 凭据，全局规模基线）：尾命中 p50 `256.9 µs` / p95 `577.8 µs`，未命中 `token_unrecognized` p50 `260.2 µs` / p95 `659.9 µs` / p99 `1.115 ms`（单核上限 ~3,409 req/s）；
     - `5,000 × 3`（15,000 凭据）：尾命中 p50 `1.087 ms`，未命中 p50 `1.095 ms` / p95 `2.162 ms`（上限 ~855 req/s）；旧明文 `value:` 尾命中 p50 `4.284 ms` / p95 `8.327 ms`；
     - `10,000 × 3`（30,000 凭据）：尾命中 p50 `2.496 ms` / p99 `4.868 ms`，未命中 p50 `2.396 ms` / p95 `4.735 ms`（上限 ~372 req/s）；
     - `20,000 × 3`（60,000 凭据）：尾命中 p50 `4.718 ms` / p99 `8.603 ms`，未命中 p50 `4.602 ms` / p95 `5.608 ms`（上限 ~214 req/s）；
     - `5,000 × 3`（3.32 MiB YAML）冷加载：单次 `1,100.3 ms`，10 并发冷加载雪崩 `7,971.7 ms`。
  3. **优化后 `2C/4Gi` Docker 容器对照实测**（同一镜像、同一 `2C/4Gi` cgroup 与临时 SQLite）：
     - `500 × 3`（1,500 凭据）：尾命中 p50 `7.9 µs` / p95 `9.0 µs`（原 `256.9 / 577.8 µs`，降幅 **32× / 64×**），未命中 p50 `6.8 µs` / p95 `7.6 µs`（上限 ~144,251 req/s，原 ~3,409 req/s）；
     - `5,000 × 3`（15,000 凭据）：尾命中 p50 `6.7 µs` / p95 `7.5 µs`（原 `1.087 / 1.289 ms`，降幅 **162× / 172×**），未命中 p50 `6.3 µs` / p95 `7.5 µs`（上限 ~152,518 req/s，原 ~855 req/s）；旧明文 `value:` 尾命中 p50 `9.2 µs`（原 `4.284 ms`，降幅 **466×**）；
     - `10,000 × 3`（30,000 凭据）：尾命中 p50 `6.8 µs` / p95 `7.4 µs`（原 `2.496 / 3.096 ms`，降幅 **367×**），未命中 p50 `6.5 µs`（上限 ~152,041 req/s，原 ~372 req/s）；
     - `20,000 × 3`（60,000 凭据）：尾命中 p50 `7.1 µs` / p95 `14.2 µs`（原 `4.718 / 6.321 ms`，降幅 **665×**），未命中 p50 `13.3 µs`（上限 ~81,632 req/s，原 ~214 req/s）；
     - `createConfirmedTokenHashResolver` 建表耗时亦因去 `.map()` 与单态对象降幅约 25%–33%（15k：`3.241 ms → 2.154 ms`；60k：`24.994 ms → 17.199 ms`）；
     - `5,000 × 3`（3.32 MiB YAML）10 并发冷加载：`7,971.7 ms → 658.9 ms`（降幅 **12.1×**）。
- 决定：**继续（最小局部收敛）**。在 500×3 基线下日常延迟虽未构成瓶颈，但在无效 Bearer 洪泛（CPU 放大）、万级凭据规模及 30s TTL 过期并发雪崩场景下风险明确，且修复集中在 `identity.ts` 内部（零协议面与架构扩张），性价比极高。

## 任务与依据

- 用户或 Agent 的任务、消费侧或治理侧、原本可达的主路径：消费侧与治理侧 MCP Agent 持合法 Bearer Token 经 `/mcp` 访问 Lucy；优化后合法用户（含历史明文 `value:` 凭据、大小写混合或无前缀哈希、重复凭据先匹配优先）行为与错误码（`missing_bearer` / `token_revoked` / `token_expired` / `token_unrecognized`）完全不变，同时拒绝无效 Bearer 的耗时降为 O(1) 常数级。
- [愿景](../../governance/vision.md) §1、§5、§6 及适用的架构和设计依据：保持单进程与 Split 模式下鉴权语义和安全性一致，守住 `REQ-0266 AC-A1`（损坏配置或禁用 `admin_principal_id` 必清缓存 fail-closed）与 `REQ-0316`（大 `access.yaml` 离主线程解析不阻塞事件循环）。
- 保留、推迟或舍弃的内容，批准记录或待裁定事项：
  - 本次纳入：`identity.ts` 随 `configCache` 懒构建并复用 `Map<tokenHash, IndexedToken>` 索引、`loadConfig()` 并发 single-flight 合并与代次防陈旧回写、配对单元测试与 `2C/4Gi` 容器优化前后对照。
  - 本次不改：`createConfirmedTokenHashResolver` 对可变输入对象的快照隔离语义（防调用方就地改写 `config` 后缓存污染）；不改 `delegated-agent.ts` / `delegated-role.ts` / `semantic-batch-handoff.ts` / `start-split-test-plane.ts` 控制面单次鉴权路径；不改 SQLite `isTokenRevoked` 存储层。
- 可观察的改善、拒绝与合法路径验收：`2C/4Gi` 容器下 `identifyRequestDetailed` 尾命中与 `token_unrecognized` 在 300–60,000 凭据区间均保持 O(1) 常量耗时；10 并发冷加载不再叠加为 10 次 YAML 解析；既有 `proxy-identity-device`、`req0266`、`req0316` 等单测全绿。

## 期望方向（非实现承诺）

- 在 `webui/server/proxy/identity.ts` 内随 `configCache` 维护按需构建的哈希索引 `Map`（与 `invalidateAccessConfigCache` / `primeAccessConfigCache` / 失败驱逐严格同步），将 `identifyRequestDetailed` 从 O(N) 降为 O(1)，并对历史明文 `value:` 凭据保留常量时间校验。
- 为非 `fresh` 的 `loadConfig()` 增加按 `(configPath, generation)` 键控的 single-flight 合并，同时保证 `fresh: true` 与 `invalidateAccessConfigCache()` 不受在途陈旧读回写污染。

## 非目标与边界

- 不改动对外 HTTP/JSON-RPC 鉴权错误码、ACL 判定、吊销语义、WebUI 或导航 IA。
- 不代表整包发布取证或正式业务 UAT 通过。

## 关联

- 常青需求池：[docs/backlog/README.md](../README.md)
- 相关已有合同：[REQ-0266](REQ-0266-access-config-cache-and-wide-role-latency.md)（授权配置缓存失效）· [REQ-0316](REQ-0316-runtime-stall-watchdog-and-telemetry-hygiene.md)（大 `access.yaml` 离主线程解析）
- [Spec](../../specs/lucy-20270102-req0392-identity-cache-spec.md) · [Plan](../../plans/lucy-20270102-req0392-identity-cache-plan.md) · [UAT](../../qa/uat/suites/req0392-identity-cache/suite.md) · [收口记录](../../reviews/2027-01-02-req0392-review.md)
