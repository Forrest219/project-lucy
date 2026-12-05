# 2026-12-05 Cursor — REQ-0170 W-B（同候选隔离栈）

| 元数据 | 内容 |
|---|---|
| Suite / REQ | `UAT-SUITE-ENTERPRISE-AOC-ROLES` / **REQ-0170** |
| 范围 | W-B：AOC-03–06、09–12、16–18；同候选 [R0](2026-12-05-cursor-aoc-isolate-r0.md)／[W-A](2026-12-05-cursor-aoc-wa.md) |
| 环境 | 隔离 `lucy-aoc-req0170`＠`http://127.0.0.1:55181`／MCP `57886`；镜像 `50d6901c…`／`gitSha=8214d4b9` |
| 证据 | [wb-api-probe.json](evidence/wb-api-probe.json) |
| 总判定 | **W-B NOT PASS**（多条 PASS；AOC-06／12／18 **BLOCKED**；AOC-17 **NOT RUN**）。整套仍 **NOT PASS**。开发台仍 S4。≠ 功能合同收口；≠ 可上线 |

## 用例矩阵

| 用例 | 结果 | 要点 |
|---|---|---|
| AOC-03 | **PASS** | Ops 创建／改账户 → `OWNER_REQUIRED`；Admin 创建并删除探测账户成功 |
| AOC-04 | **PASS** | 站点 Admin id 非 Agent：`GET/POST …/agents/aoc_owner` → `AGENT_NOT_FOUND`；无站点 Admin 专用 MCP Token 通道 |
| AOC-05 | **PASS WITH GAP** | Ops 创建／签发全启用表 Agent／Token → `OWNER_REQUIRED`；`aoc_pe_1` 双连接问数成交。**SC-15 启停表破坏性臂 NOT RUN** |
| AOC-06 | **BLOCKED** | Ops 签发 `demo_config` Token → `OWNER_REQUIRED`（门禁臂有证）。同候选 LCR AC4／5／8／9／10 与助手写入主路径**缺独立结果**；INDEX 上 LCR 整套 BLOCKED／LCR-07C NOT RUN → 按套件记依赖阻塞，不推导通过 |
| AOC-09 | **PASS** | 窄 Explorer：合法问数成交；tools 无 `lucy_ops_*`；直接调 `lucy_ops_connection_tables` → `ops_not_granted` |
| AOC-10 | **PASS WITH GAP** | `aoc_cap_a`／`aoc_cap_b`：A 可问 orders、拒 returns；B 可问 returns、拒 orders；PE+窄绑仍可问。**个人行限制臂 NOT RUN** |
| AOC-11 | **PASS** | 吊销 Token 后 initialize → HTTP 401；同候选其他 PE Token 仍可问数 |
| AOC-12 | **BLOCKED** | 无正式 MIP 接受基线／指纹 |
| AOC-16 | **PASS WITH GAP** | 单钥 Agent（`demo_readonly`+`lucy_config`）同 Token：问数成交＋`lucy_ops_connection_tables` dry_run 预览返回 `plan_id`。**提交写入挂 LCR** |
| AOC-17 | **NOT RUN** | 缺站点 Explorer 人档＋显式控制面转换夹具 |
| AOC-18 | **BLOCKED** | 依赖同候选 LCR-07A／07B／07C 与概念写独立结果 |

## LCR 依赖指针

- 历史集成跑次（**非本候选**）：[2026-12-03-codex-v040-docker-integration](../../lucy-config-control-plane-role/runs/2026-12-03-codex-v040-docker-integration.md) — 测试台 **BLOCKED**
- 本候选未跑通 LCR-07C／AC4／5／8／9／10 → AOC-06／18 不得 PASS

## 未执行／缺口

- W-C 全部  
- AOC-05 SC-15 启停表；AOC-10 个人行限制；AOC-16／06 配置提交写入  
- AOC-14／15 远期；AOC-19–24 架构后续波  

## 判定

W-B 因必做项存在 **BLOCKED／NOT RUN** → 本波 **NOT PASS**；不得汇总整套 PASS。下一步：补同候选 LCR（解锁 06／18）或先跑可独立的 W-C 子项并保持阻塞诚实登记。
