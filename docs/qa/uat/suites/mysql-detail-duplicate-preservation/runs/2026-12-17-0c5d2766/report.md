# REQ-0267 S4.1 专项复验（2026-12-17 · 候选 0c5d2766）

**PARTIAL · 未达 S5。** 本轮补齐了可复用夹具与 harness，并在冻结候选 `0c5d2766`（镜像 `sha256:47c9b43e…`）上跑通 MD-01–04 与 MD-08 的审计／预算一致性；MD-05 的发送前发布切代窗口、MD-06 的单名额物理销毁因果、MD-07 的完整兼容矩阵仍未闭合，按纪律记 **BLOCKED**，不得以部分通过拼接 S5。

[专项套件](../../suite.md) · [用例](../../cases.md) · [夹具](../../fixtures.md) · [UAT-MIP](../../../mcp-inquiry-performance/suite.md)

## 环境与夹具

- 候选 `0c5d27669bdd844e9822dfb566e870b9c1586493`，镜像 `sha256:47c9b43eaac6e68241e2965ff94c75803f7938a35b467e174dd5b75ae0b20192`，`linux/arm64`，产品 0.43.0，KTX 0.16.0。
- 独立 Compose 栈 `lucy-req0267-suite`，webui 55290／proxy 57990／MySQL 8.4 54390；真实 Public MCP，双身份 `md267_interactive`（interactive）、`md267_integration`（integration），负控 `md267_denied`。
- F0 原资产（12 行、1 个完全重复副本，`synthetic-insert.sql` SHA-256 `87c96316…`）；F1 `f1_detail` 8 行（精确 DECIMAL(30,8)、NULL、空串、保留字 `order`、两条 NULL 粒度行）；`f1_quota` 两租户各 10,001 行；`f1_boundary` 用于 8 MiB 边界。
- 语义层经真实 `/api/semantic-assets/validate` + `/publish` 发布（release `rel_20261217_055627_110_16f5d4a0`，`sl/tblu` 4 源 reindex 成功）。
- Harness：`scripts/uat/req0267/{setup,client,run-suite,run-windows}.mjs` 与 `fixtures/`，可重复执行。

## 判定

| 用例 | 判定 | 实测 |
|---|---|---|
| MD-01 | **PASS** | 双身份原两列各 12 行、1 个额外副本；列头严格 `start_time, app_name`；显式五列 12 行且与独立 SQL 多重集逐格一致；解释仅规划、零业务派发。 |
| MD-02 | **PASS** | F1 投影掉 `seq` 后 8 行，与独立真值多重集一致；精确小数、NULL 粒度、空串、保留字列、空结果列头均正确。 |
| MD-03 | **PASS** | A 升／降序与独立真值一致；interactive L=1000、integration L=10000 的 L−1／L／L+1 返回量与 `mayHaveMore` 均符合合同；9×1 MB 载荷触发受控失败且零行。 |
| MD-04 | **PASS** | 隐藏列投影／排序／筛选均拒绝且零行；越表负控拒绝；合法租户范围 8 行。 |
| MD-05 | **BLOCKED** | 发送前发布切代窗口未稳定触发：首次在窗口内发布后旧结果仍送达；恢复重发后 12 行。缺可信的「旧结果零字节 + 唯一终态」窗口证据。 |
| MD-06 | **BLOCKED** | 未执行单名额（agent=1/connection=2/global=2）下的断连—销毁—释放—迟到回调因果序。 |
| MD-07 | **BLOCKED** | 仅完成 MySQL 8.4；未跑 5.7.44／8.0.x 显式与仅 driver 六组、兼容代理、升级前端点清单及 Doris/Hive 回归。 |
| MD-08 | **PASS（审计/预算）** | 5 次真实明细每次 1 条访问审计（id 194–198）、`execution_status=succeeded`、`response_row_count=12`、预算 `current_concurrency=0`／`peak=1`；UAT-MIP pr 17 组 × 20 次两侧 340/340、无 D8 回退、哨兵 PASS。工程故障矩阵由 9 套件 187 项单测覆盖。 |

## 结论

- 普通 MySQL 明细保留重复行的主路径在 MD-01–04 已成立，性能配对无新增回退。
- **S4.1 未收口**：MD-05／06／07 缺证，S5 不得登记；`mip linked` 维持。
- 隔离栈已 `down` 保卷；未合入、未推送、未发布。

## 复现

```sh
node scripts/uat/req0267/setup.mjs
node scripts/uat/req0267/run-suite.mjs
```
