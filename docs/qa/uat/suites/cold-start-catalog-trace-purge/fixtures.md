# Fixtures — UAT-SUITE-COLD-START-CATALOG-TRACE-PURGE

## 1. 规模与慢盘档位（强制）

本套件**不得**在 lean demo 或仅 §1.2 UAT 规模档上主张 PASS。

| 项 | 要求 |
|---|---|
| 规模档 | [`scale-baseline.md` §1.3 Target-3m](../../scale-baseline.md#13-未来-3-个月目标生产规模档target-3m归属-req-0138) |
| 容器 | 隔离 compose，`2C` / `2Gi` |
| 目录水位 | ≥12 连接、≥40 Schema、≥3,200 **启用**表、≥200 RLS、≥200 Role、≥500 Agent |
| 追踪库 | `trace_events + evidence_events ≥ 550,000`；≥100 条保护行（`reviewer_override`／`promoted`／受保护 ID） |
| 慢盘 | blkio：读/写 30MB/s、读 300 / 写 100 IOPS（与 `cold-start-slow-disk` 同口径） |
| 造数／断言 | `REQ-0138` 落地后的 `target-3m` seed + `--profile target-3m`；未落地前手核，缺任一项＝**`BLOCKED`** |

可选测量档 `4C / 8Gi` 仅作容量对比，**不能**替代 `2C/2Gi` 门禁档 PASS。

## 2. Phase 夹具

| Phase | 夹具 | 用途 |
|---|---|---|
| A | 有效策略快照（原子写＋校验和） | CSCP-01 暖重启 ≤10s |
| A | 损坏／指纹失效快照 | fail-closed 回退 |
| A | 活跃 Agent 集合（前 20%＝100） | 冷启动 ≥40% 改善口径 |
| B | 宽权限／中等权限 Agent Token | `lucy_catalog` A/B |
| C | 超限追踪行 + 慢盘 | 分片清理压测 |
| C | 清理中途杀进程 | 幂等续跑 |

## 3. A/B 与证据纪律

- CSCP-01／02 须在同一隔离卷保留改前与改后原始计时，落盘 `inbox/uat-cscp-<date>/`。
- Phase 未落地的用例单独记 `BLOCKED`／`NOT RUN`，禁止用 A 的 `displayReady` 改善主张 B／C PASS。
- 凭据与管理员口令仅存仓库外 0600 文件，禁止写入本目录或跑次报告。

## 4. 禁止

- lean／§1.2 水位冒充 Target-3m
- 无慢盘／无 55 万行主张 CSCP-03／04 PASS
- 另起第三套目录／权限代次语义
