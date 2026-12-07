# 09-E 写后首读（demo 栈）— 诊断级 PASS

| 元数据 | 内容 |
|---|---|
| 日期 | 2026-12-08（Asia/Shanghai） |
| 席位 | Cursor Agent |
| 套件 | `UAT-SUITE-INTERACTIVE-READ-RESILIENCE` — 09-E |
| 候选 | `lucy-v0.40 @ aa368ae0`（`gitDirty=true`，demo 栈 `compose-lucy-1`） |
| 环境 | WebUI `http://127.0.0.1:55176`；无 `2C/4Gi` 硬限；多栈并发 |
| 判定 | **PASS（诊断级）**；≠ 正式 09-E 门禁证据；≠ 096 候选 A 封存 |
| 跑器 | `scripts/uat/uat-read-res-09e-write-read.mjs`（本次新增）＋单测 3/3 |

## 1. 样本对象

| 项 | 值 |
|---|---|
| 对象类型 | Agent（轻量可写对象） |
| Agent id | `uat-irre-85f47dbf`（`uat-irre-` 前缀＋nonce，测后已删除） |
| 绑定角色 | `demo_readonly`（取自 `demo_agent`） |
| 写入字段 | `name`＋`note`（同值写入标记；name 为名册页可见字段） |

## 2. 五轮写后首读

每轮：`PATCH /api/admin/agents/<id> {dryRun:false, patch:{name,note}}` → **新建冷 context** 加载 `/admin/agents` → 页面文本含标记 → `GET /api/admin/agents?view=roster&projection=summary` 含标记。

| 轮 | 标记 | 写 | 页面 | roster | ready |
|---|---|---|---|---|---|
| 1 | `UAT-IRRE-85f47dbf-1` | 200 | 可见 | 可见 | 837 ms |
| 2 | `UAT-IRRE-85f47dbf-2` | 200 | 可见 | 可见 | 838 ms |
| 3 | `UAT-IRRE-85f47dbf-3` | 200 | 可见 | 可见 | 842 ms |
| 4 | `UAT-IRRE-85f47dbf-4` | 200 | 可见 | 可见 | 848 ms |
| 5 | `UAT-IRRE-85f47dbf-5` | 200 | 可见 | 可见 | 850 ms |

判定：`5/5 PASS`。

## 3. 首跑修正（记录于 `inbox/uat-096-wave2-09e-2026-12-08/`）

首跑只写 `note`，roster API 立即可读但页面文本不可见：`AgentList.tsx` 的名册列表不渲染 `note`（note 仅出现在新建表单）。属**对象字段选择问题**，不是产品缺陷；r2 改为 `name＋note` 同写后页面可见。首跑结果作废。

## 4. 清理

`DELETE /api/admin/agents/uat-irre-85f47dbf` → **200**（`written:true`）。临时 Agent 已清理，无残留。首跑遗留的 `uat-irre-1f98be58` 亦已手动清理（DELETE 200）。

## 5. 边界

- demo 栈无 `2C/4Gi` 硬限、候选 `gitDirty=true`，只作**诊断级**，不得替代正式 09-E 门禁证据。
- 首跑的「页面不可见」是字段选择问题，不构成 SC-04／09-E 失败。
- ≠ SC-09 全绿；≠ G1／G2 封存；≠ 功能合同收口；≠ 可上线。
