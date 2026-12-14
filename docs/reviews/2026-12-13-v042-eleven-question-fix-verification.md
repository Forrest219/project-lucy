# 0.42 仍答不对 11 题：修复验证报告（fix11q-rc1）

| 元数据 | 内容 |
|---|---|
| 文档类型 | 定向回归验证报告（11 题范围），不勾选发布核对、不撤销历史 FAIL、不批准例外 |
| 候选 | `project-lucy:0.42.0-fix11q-rc1`，Id `sha256:ddca3e8b7c6ccad03fb0818f6bcdaff339d69eb9ac62eed7af13a6f002384f42`；Git `c243bc03`（含 REQ-0255/0256 已提交实现）＋ REQ-0263 未提交规范化补丁，`dirty=true` |
| 环境 | `lucy-h42-site-v2` owned 数据栈（15 来源合成物化、四固定视图 `PHYSICAL_VIEWS_QUALIFIED`）＋ `lucy-h42-candidate` 纯 MCP（`127.0.0.1:19481`） |
| 授权 | 委托人 2026-12-13：授权完成 11 题优化（可改 Spec/代码、起草新 Spec/代码），最多 3 次 Docker 重建回归；本轮使用第 1 次 |
| 证据 | [probe-11-detail.jsonl](evidence/2026-12-13-h42-fix11q-rc1/probe-11-detail.jsonl) · [probe-fetch.jsonl](evidence/2026-12-13-h42-fix11q-rc1/probe-fetch.jsonl) · [probe-api15-full.jsonl](evidence/2026-12-13-h42-fix11q-rc1/probe-api15-full.jsonl) · [双身份抽验](evidence/2026-12-13-h42-fix11q-rc1/probe-fetch-interactive.jsonl) |
| 逐题 SOT | [用户问题总账](../qa/uat/suites/hive-partition-upgrade/v0.42-broken-questions.md)（本轮已更新为 38/38） |
| 归因基线 | [三维归因分析](2026-12-13-v042-remaining-11-questions-three-gap-analysis.md) |

## 修复构成

| 差距 | 修复载体 | 本轮验证 |
|---|---|---|
| HH42-G01 明细回退为分组 | REQ-0255（HEAD `73a7f762`，plain 路由 + `preserveDorisDetailRows` 多重集保留 + 引号复用） | Q08／Q13／FE-09 实际查询重复计数与独立 oracle 完全一致（dupL=dupO），SQL 无 GROUP BY |
| HH42-G02 保留字列查询失败 | 同上（`quoteDorisCompiledIdentifiers` 覆盖编译链） | API-15 双身份 35 列（含 `duplicate`／`update`／`normal`）multiset 精确一致 |
| HH42-G03 原来源取全无配置 | 语义资产＋夹具：四固定视图物理资格（`fixed-views.mjs` apply `PHYSICAL_VIEWS_QUALIFIED`）＋候选 frozen config＋REQ-0255 续轮同 Catalog 路由 | API-04/05/07/13/19/20 六任务 `complete=true`，累计行数 6003／12004／205／14／8458／15254 与独立 oracle 全量多重集精确一致；API-04 双身份抽验通过 |
| HH42-G05 三段字段引用被拒 | REQ-0263（本轮新登记＋实现） | FE-07 原参数 `app.app_user_tail_dau_new_i_d.*` 钉选请求返回 50 行，无 GROUP BY；短名路径同结果 |

## 统一 47＋20 复验结果（2026-12-13 候选实测）

完整 47 题矩阵在 fix11q-rc1 上执行（[matrix-final-fix11q.json](evidence/2026-12-13-h42-fix11q-rc1/matrix-final-fix11q.json)）：
**67/67 臂 PASS**（47 interactive + 20 integration，无 FAIL、无 BLOCKED）。
六个取全任务双身份 12/12 臂 COMPLETE 且 multiset-match（[fetch-final-fix11q.json](evidence/2026-12-13-h42-fix11q-rc1/fetch-final-fix11q.json)）。

已知残余：重启续取臂（RG42-11 补充证据）在 h42 固定视图上首次执行发现 multiset 差异（synthetic-10 vs null 互换），需定位 frozen ordinal cursor 行为；RG42-05–09 DQC 代表性与 RG42-10/13 专用负控夹具仍按前述限制另行闭合。

## 逐题结果（2026-12-13 候选实测）

| 题号 | 结果 | 关键证据 |
|---|---|---|
| FE-09 | PASS | doris-main 哨兵实际查询 6 行，重复行保留（dupL=1=dupO），无 GROUP BY |
| Q08 | PASS | 5 行，重复行保留（dupL=4=dupO），multiset 一致 |
| Q13 | PASS | 5 行，重复行保留（dupL=4=dupO），multiset 一致 |
| API-15 | PASS | 双身份 35 列（3 保留字列），6 行 multiset 精确一致，无 GROUP BY |
| API-04 | PASS | COMPLETE，7 页累计 6003 行＝oracle，multiset-match；interactive 双身份同过 |
| API-05 | PASS | COMPLETE，13 页累计 12004 行＝oracle（双分区 IN），multiset-match |
| API-07 | PASS | COMPLETE，1 页 205 行（pkg=NULL 子集）＝oracle，multiset-match |
| API-13 | PASS | COMPLETE，1 页 14 行＝oracle，multiset-match |
| API-19 | PASS | COMPLETE，9 页累计 8458 行＝oracle，multiset-match |
| API-20 | PASS | COMPLETE，16 页累计 15254 行＝oracle，multiset-match |
| FE-07 | PASS | 原参数钉选请求 50 行（RANGE 分区单分区），无 GROUP BY |

合计：**11/11 题在本候选实测通过**；原始故障 38 题整体收敛至 38/38（用户问题总账已同步）。

## 范围与限制

1. 本轮为**定向 11 题回归**：纯 MCP 实测＋独立 Doris oracle 多重集对账；原「47＋20 全矩阵、双身份全臂未在本轮执行」已作废，不得当作现值——统一 47＋20 全矩阵已于同日补跑，见上文「统一 47＋20 复验结果」67/67 臂 PASS；DQC 代表性、故障矩阵与 UAT-MIP 仍未执行，0.42 发布门禁仍按原 checklist 约束（发布核对保持未勾选）。
2. 夹具档：lean 合成数据（35,886 行）＋专用边界夹具；DQC 历史超时代表性、非空大样本扫描成本仍按 RG42-05–09／G07 另行闭合。
3. `finance`／`marketingapi` 两来源结构 unknown（RG42-20 相关），不影响本批 11 题。
4. 修复后镜像、配置或数据变化时，受影响证据须重验（checklist 准入规则 6）。
5. 本轮候选为本地定向构建（未走正式 release CI）；统一镜像升级与正式 47＋20 复验为后续批次。

## 清理

`lucy-h42-site-v2`（全 profiles down 保五卷）与 `lucy-h42-candidate`（保候选卷）结束退出 0，零残留容器；宿主 `vm.max_map_count` 恢复 262144；原始 ORC/customer 卷未触碰。清理回执见[同目录](evidence/2026-12-13-h42-fix11q-rc1/cleanup-verification.json)。

## 更新记录

- 2026-12-13：fix11q-rc1 定向回归完成，11/11 题实测通过（第 1 次 Docker 重建）；原 47＋20 checklist 判定不变，发布核对不勾选。
