# REQ-0247 KTX `__probe__` 泄漏现场取证 Runbook

> **取证已完成・定性已纠正（2026-12-16）**：生产只读取证已证实 `Column '__probe__' does not exist` 为调用方传入哨兵字段触发的 KTX 源校验回显，**非 KTX 内部探测列泄漏**；原代理层 `ktx_internal_probe_leak` 方案已撤销，本 Runbook 保留作历史取证操作记录。最新结论见 [取证报告](../reviews/2026-12-16-req0247-ktx-probe-leak-forensics.md) 与 [REQ-0247 正文](../backlog/entries/REQ-0247-ktx-probe-column-compiler-leak-fix.md)。

| 元数据 | 内容 |
|---|---|
| 文档名称 | REQ-0247 KTX 内部探测列 `__probe__` 泄漏现场取证 Runbook |
| 文档类型 | Runbook（现场取证，不是功能 Spec，不构成开发授权） |
| 版本 | v1.0 |
| 日期 | 2026-12-11 |
| 撰写人 | KSXC CLI |
| 委托人 | xingchen |
| 稳定 ID | `REQ-0247`（P0 轻量事故修复，不占独立 Spec 槽位） |
| 适用范围 | 生产／同构环境的 `lucy_query` 上游错误 `Column '__probe__' does not exist`（工单 P1-1） |
| 输出位置 | `docs/runbooks/req-0247-ktx-probe-leak-forensics.md`；证据落 `inbox/req-0247-forensics/<YYYYMMDD-HHMM>/`（tmp，可删） |

## 1. 目标与非目标

**目标**：从生产审计与 KTX 日志中抽取 **3–5 条完整触发样本**，每条同时具备：

1. `lucy_query` 原始入参（`source`、`measures`、`dimensions`、`filters`、`segments`、`limit` 等）；
2. 同一 `request_id` 对应的 KTX 编译 SQL 与上游错误；
3. 触发条件分类（无度量查数／空投影／特定过滤组合／其它）；
4. 至少 1 条可离线复现的最小用例。

**非目标**：

- 不在取证阶段修改 Lucy 或 KTX 代码；
- 不把“已定位”写成“已修复”；
- 不以取证替代 UAT 或发布取证；
- 不读取、导出或粘贴任何 Token、密码、连接串、客户业务明细。

## 2. 环境与前置

| 项 | 要求 |
|---|---|
| 环境 | 客户生产或同构环境（只读）；记录集群／命名空间／Pod 版本 |
| KTX 版本 | 记录实际版本（工单记录为 `0.16.0`，以现场为准） |
| 时间窗 | 工单口径：**2026-11-14 至 2026-12-07**；优先抽取高频时段 |
| 工具 | `kubectl`、`sqlite3`、`jq`、`rg`；只读权限 |
| 脱敏 | 输出前用占位符替换 Token、密码、连接串、用户 ID、业务主键 |

> 所有命令中的 `<...>` 均为占位符；执行前先确认目标，不要把生产写操作带入取证。

## 3. 证据源

### 3.1 Lucy 调用审计（首选）

审计库：`<projectRoot>/.ktx-ui/audit.sqlite`，主表 `access_log`。关键列：

`request_id`、`ts`、`user_id`、`tool`、`args_summary`、`args_exec`、`generated_sql`、`sql_text`、`outcome`、`error_detail`、`decision_reason`、`duration_ms`、`response_bytes`。

只读查询（先按时间与错误特征缩小）：

```bash
sqlite3 -readonly "<projectRoot>/.ktx-ui/audit.sqlite" <<'SQL'
.headers on
.mode json
SELECT request_id, ts, user_id, tool, args_summary, generated_sql,
       outcome, error_detail, decision_reason, duration_ms
FROM access_log
WHERE ts >= '2026-11-14T00:00:00'
  AND ts <  '2026-12-08T00:00:00'
  AND (
    error_detail LIKE '%__probe__%'
    OR error_detail LIKE '%does not exist%'
    OR generated_sql LIKE '%__probe__%'
  )
ORDER BY ts
LIMIT 50;
SQL
```

如果 `args_summary` 被截断，用 `request_id` 回查 `args_exec`／`generated_sql`；仍不完整时，按 `request_id` 关联容器日志。

### 3.2 Lucy 容器日志

```bash
kubectl -n <namespace> logs deploy/<lucy-webui-deployment> \
  --since='2026-11-14T00:00:00Z' --until='2026-12-08T00:00:00Z' \
  | rg -n "__probe__|does not exist|request_id=<id>"
```

Compose 环境：

```bash
docker compose -f deploy/compose/<file>.yml logs --since 2026-11-14T00:00:00Z \
  | rg -n "__probe__|does not exist"
```

### 3.3 KTX 上游日志／SQL 编译记录

```bash
kubectl -n <namespace> logs deploy/<ktx-deployment> \
  --since='2026-11-14T00:00:00Z' --until='2026-12-08T00:00:00Z' \
  | rg -n "__probe__|does not exist|compile|sql" | head -200
```

需要同时保留：错误前后各 20 行、编译入口、最终 SQL、上游返回码。若 KTX 未打印 SQL，改用审计库的 `generated_sql`／`sql_text` 作为编译结果。

### 3.4 配置快照（只读）

- `ktx.yaml` 的连接 id 列表（不导出凭据）；
- `semantic-layer/<connection>/` 下相关源文件路径与文件摘要（`shasum -a 256`）；
- Lucy 与 KTX 镜像版本／`gitSha`；
- 当前 `question_budget` 与容量相关环境变量名（不导出值）。

## 4. 抽样与关联

1. 从 3.1 取前 50 条命中，按 `request_id` 去重。
2. 按“错误时间 + 工具 + 源表”分层，优先选择：
   - 不同业务表（≥3 张）；
   - 不同 `measures`／`dimensions` 形态（有度量、无度量、空投影、带 filters/segments）；
   - 可稳定复现的时段。
3. 每条样本建立一行索引：`request_id`、`ts`、`source`、`tool`、错误原文、编译 SQL 位置、是否可复现。
4. 至少保留 1 条“最小入参”样本：删除非必要字段后仍触发同一错误。

## 5. 触发条件分类（先假设、后证伪）

| 代号 | 假设 | 证伪方式 |
|---|---|---|
| T1 | 无度量、仅 dimensions 的明细查数 | 同源补 `measures` 后是否仍触发 |
| T2 | 空投影／空 `measures`＋空 `dimensions` | 补任一字段后是否恢复 |
| T3 | 特定 filters／segments 组合触发编译探测列 | 二分删除 filters／segments |
| T4 | 源表列名与 KTX 探测列冲突 | 换同构表是否复现 |
| T5 | 版本／配置相关（仅 `0.16.0`） | 同配置升级版本后是否消失 |

分类结论必须附样本编号；未复现的假设标 `unproven`，不得写成根因。

## 6. 证据包结构

```text
inbox/req-0247-forensics/<YYYYMMDD-HHMM>/
├── manifest.md          # 环境、版本、时间窗、样本索引、结论与未证项
├── samples.jsonl        # 每条一行：request_id、ts、source、args（脱敏）、error、sql_ref
├── sql/                 # 编译 SQL（脱敏；按 request_id 命名）
├── logs/                # 容器日志摘录（脱敏；保留前后文）
├── redaction.md         # 脱敏规则与已替换字段
└── repro.md             # 最小复现步骤（不含凭据）
```

`manifest.md` 模板：

```markdown
# REQ-0247 现场取证 — <环境> — <日期>

| 项 | 值 |
|---|---|
| 环境 / 命名空间 | |
| Lucy 镜像 / gitSha | |
| KTX 版本 | |
| 时间窗 | |
| 样本数 | |
| 可复现样本 | |

## 样本索引
| # | request_id | ts | source | 形态 | 错误 | 可复现 | 分类 |
|---|---|---|---|---|---|---|---|

## 结论
- 已证实：
- 未证实：
- 建议的 KTX 上游复现用例：

## 脱敏声明
- 已替换：
- 未导出：
```

## 7. 验收标准

- [ ] 3–5 条完整样本，每条含原始入参（脱敏）＋编译 SQL＋错误原文；
- [ ] 至少 1 条最小复现，步骤可离线执行；
- [ ] 触发条件分类有样本支撑，未证项明确标 `unproven`；
- [ ] 证据包不含 Token／密码／连接串／客户业务明细；
- [ ] 产出可提交 KTX 上游的复现用例与版本对照结论。

## 8. 与其它台账的关系

- 本 Runbook 不登记独立 UAT 套件；`REQ-0247` 在测试台为 `not_registered`。
- 取证结论回写 [REQ-0247 正文](../backlog/entries/REQ-0247-ktx-probe-column-compiler-leak-fix.md) 与 [e2e-ledger](../governance/e2e-ledger.md)。
- 若取证后需要在 Lucy 侧改查询协议或编译前重写策略，再升级独立 Spec／Plan；当前不占 `v0.42.0` 独立 Spec 槽位。
- 本取证与 `REQ-0149`／`REQ-0208` 并行，不阻塞其确权与开发授权。

## 9. 声明

现场取证 ≠ 根因已定位 ≠ 已修复 ≠ 可上线。未获开发授权前，不得以取证为由修改运行代码。
