# 客户 Lucy 更新后只读探查摘要

**FAIL（当前 hezhou 身份及访问路径的 20 道明细 API 目标）**。2026-12-11 北京时间 13:31 起，已复测冻结的 20 道场景：18 道无度量明细均报 `field_exposure_unavailable`，两道聚合绕行成功但均仅返回 1,000×9。独立新 MCP 会话的首笔 1 行九列同样失败。

## 已确认的更新与剩余差距

| 项 | 本次实测 |
|---|---|
| 管理入口版本 | `/api/version`：Lucy 0.41.0，Git SHA `7ac49f8afc90381a61e4646ebb56d41ec56d22d1` |
| 健康 | `/api/health`：status=ok，KTX runtime ready；execution.status=unknown，不等于明细可用 |
| 新会话 | KTX 0.16.0；tools/list 18 个工具；未发现 lucy_fetch_detail；query schema 单次上限 1000 |
| 明细规划 | explain allowed=true、wouldDeny=false；detailPlanning.available=false、definition_or_generation_unavailable |
| 行上限披露 | **本次确认改善**：rowCap 正确披露 requestedLimit=2000/4000、effectiveLimit=maxLimit=1000、interactive、clamped=true、mayHaveMore=true |
| 实际交付 | 单分区 1000×9；双分区 1000×9 且全部来自 11-02 |
| 同窗 Doris 黄金 | 单分区 1706×9；双分区 3411×9（11-02=1705、11-03=1706）；多重集 SHA256 与旧黄金相同 |

两道成功结果来源为 `hive-jd.app.app_user_tail_dau_new_i_d`，六维 GROUP BY + MAX 值列，仍是聚合绕行，不能冒充原始明细。两次数据截止期均为 `not_checked`。18 道失败题没有结果，不记作 0 行或成功空集。其余黄金沿用旧基线，未全量刷新；主测两组黄金本次重新直查。

## 范围与证据边界

- 此次只读：没有配置修改、发布、重建索引、重启或业务写入；未运行本机 Docker，也不主张 WebUI 通过。
- 管理域 Git SHA 与 MCP 数据平面构建/生效配置没有独立证明一致；本地 HEAD 为 `640bf8f52893f293c6dcef72255123067310edf6`，本地对象库没有该客户 SHA，无法核对差异。
- 新会话工具缺失只说明当前身份不可发现取全工具。具体构建、固定视图配置或授权中的原因未确认；不得据此断言代码未实现或只需设置某项配置。
- 下一步按 [FDE 工作指南](../../../../../../runbooks/v0.41-hezhou-fde-guide.md)核对候选、发布权威、已生效定义和执行代；恢复操作须由授权管理员按既有流程评估。当前不把恢复建议当作已完成动作。
- 本批是当前客户路径探查，未执行原 hezhou DQC 四样本三次稳定性门禁，不改写该门禁的 NOT RUN，也不替代本地 Docker scoped 功能合同结果。主测明细已有直接红证。
- `mip exempt`：现网故障取证，不是合入性能验收或吞吐收益声明。

## 外部完整证据

按委托人确立的存放方式，完整题集与证据只追加在 WIP；Git 仓库保留本摘要及校验引用。

[完整报告](</Users/forrest/Nutstore Files/WIP@坚果云/lucy 升级相关/20-现场故障与取证/20261210-zhangxingchen-hezhou用户LUCY017复现/明细API黄金题集/复测/20261211-1331-0.41升级后探查/report.md>) · [逐题结果](</Users/forrest/Nutstore Files/WIP@坚果云/lucy 升级相关/20-现场故障与取证/20261210-zhangxingchen-hezhou用户LUCY017复现/明细API黄金题集/复测/20261211-1331-0.41升级后探查/results.json>)

```text
/Users/forrest/Nutstore Files/WIP@坚果云/lucy 升级相关/20-现场故障与取证/20261210-zhangxingchen-hezhou用户LUCY017复现/明细API黄金题集/复测/20261211-1331-0.41升级后探查
```

[外部证据清单](external-evidence.json)记录路径、文件名与 SHA256。GitHub 网页不能直接打开本机 WIP 路径；只取得仓库者没有完整外部证据，不得宣称独立复验通过。原始归档与升级前基线保持不变。
