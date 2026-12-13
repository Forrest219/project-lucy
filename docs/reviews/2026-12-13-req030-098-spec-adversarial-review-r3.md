# REQ-030-098 v1.5-draft 定向复核（R3）

| 字段 | 值 |
|---|---|
| 日期 | 2026-12-13 |
| 评审宿主 | Kimi Code 2.8.1（`kimi-code/kimi-for-coding`） |
| 性质 | 第 3 次（定向复核，非完整对抗评审） |
| 结论 | R2 的 ②SC-02 可达性、③全文一致性已闭环；①判定优先级仍有旧逃逸条款，**暂不可提交** |

## 逐项复核

| 项 | 判定 | 证据 |
|---|---|---|
| ① 判定优先级 | **未闭环** | Spec §3.1 已加「必做结果永远 FAIL」，但 fixtures:57⑤、Spec:152/169/212、Plan:25、cases:159/178 仍保留「首尝试纪律／C6 记 BLOCKED／信息项」的相反条款 |
| ② SC-02 可达性 | 已闭环 | `seed-context-default.mjs` 新增 `effective_order_count`；fixtures 同步；SC-02 定为 05 模式，SC-03/04 降信息项并指向 REQ-030-113 |
| ③ 全文一致性 | 已闭环 | 收口 Plan 术语／验收表／依赖链／`plan.hosts`、cases 期望列、REQ-030-113／114 入池 |

## 残留 P0

1. **FAIL／BLOCKED 双轨冲突**：旧逃逸条款未清除。
2. **live 判定器默认期望与新合同相反**：`REQUIRED_CASES` 仍含 03/03E/04/04E；`BASE_SPECS` 仍把 02 的 Wiki、03/04 的 Skill／Wiki 正文设为必做依赖；合规作答仍会被判 `missing_body_read_receipt`。

## 处置

1. 统一判定口径：删除旧逃逸条款，明确「宿主信息项仅用于是否主动检索观察；必做项答错／C6 超限／超时／首尝试失败一律 FAIL」。
2. 按评审给出的二选一，选择**显式标注测程待对齐**（本轮不改 `context-default-adoption.mjs`）：Spec §3.1 与收口 Plan 已注明 live 判定器仍按旧依赖，复跑 UAT 前必须改为 `optionalDeps` 并补测试。

> 第 3 次评审后不再新增评审轮次；剩余为已授权范围内的定向修订。
