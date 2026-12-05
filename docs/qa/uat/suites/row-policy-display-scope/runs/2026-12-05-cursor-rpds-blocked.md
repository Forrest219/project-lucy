# 2026-12-05 Cursor — 行策略显示范围（REQ-0189）夹具阻塞

| 元数据 | 内容 |
|---|---|
| Suite / REQ | `UAT-SUITE-ROW-POLICY-DISPLAY-SCOPE` / **REQ-0189** |
| 合同 | [suite](../suite.md) · [cases](../cases.md) · [fixtures](../fixtures.md) |
| 档位 | 本机 Docker demo（`55176`）；只做 R0／夹具探针，**未**开浏览器臂 |
| 总判定 | **BLOCKED**（必做前置不满足；按套件纪律整套不得 PASS／PASS WITH GAP）。开发台仍 S4。≠ 功能合同收口；≠ 可上线 |

## 阻塞原因

| 项 | 现状 | 影响 |
|---|---|---|
| RPDS-R0 镜像含修复 | 共享 demo 镜像 `00f42ecf…`／`gitSha=fbde2b25` **早于**修复提交 `f5954194`；`fixInDemoImage=false` | 在未 `demo:upgrade` 前不得主张功能臂 |
| RPDS-04 Hive | 连接列表 12 条均为 mysql／sqlite；**无 Hive**（`hivePresent=false`） | 必做 RPDS-04 → **BLOCKED**；套件规定任一必做 BLOCKED → 整套不得 PASS |

## 已具备（不足以开跑）

| 夹具 | 探针 |
|---|---|
| 宽角色 | `uat_role_wide_3k`＠`uat_t3m_scale`；显式表名 **2800**；行级策略 **0** |
| 小角色 | `uat_role_small` 存在 |
| 目录绑定 | `uat_role_catalog_bound` 存在 |

证据：[fixture-probe.json](evidence/fixture-probe.json)。

## 用例登记

| 用例 | 结果 |
|---|---|
| RPDS-R0 | **BLOCKED**（demo 镜像不含修复；且 Hive 缺口已判定整套阻塞） |
| RPDS-01／02／03／05／06 | **NOT RUN**（整套因必做夹具阻塞，未开浏览器／写路径／MCP） |
| RPDS-04 | **BLOCKED**（无 Hive 宽角色连接） |

## 下一步（不在本跑次）

1. `npm run demo:upgrade`（无 `--fresh`）使 Stack-L 含 `f5954194+` 修复，或挂已含修复的候选镜像到带宽角色数据的卷。  
2. 接入可用 Hive 连接并配置 ≥186 显式表、行策略为 0 的角色后，再开 RPDS-01–06。  
3. 未补 Hive 前保持 **BLOCKED**，不得用 MySQL 宽角色冒充 RPDS-04。
