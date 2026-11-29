# Cases — UAT-SUITE-QUERY-DETAIL-ESCAPE

> 口径：P1-89 SC-11–14（不得强制业务 measures）＋ **REQ-0124** 真明细终态（SC-TD）。  
> 2026-11-27 lean PASS 仍有效为「过渡适配曾成交」史实；**现行默认**须验 grain 行语义，不得把按用户维聚合当 PASS。  
> 推荐顺序：R0 → 01 → 02 → 03 → 04 → 05（改 env 后须还原）。

| ID | 标题 | 必做 | SC | 期望摘要 |
|---|---|---|---|---|
| UAT-QDE-R0 | 环境／可见源／默认门禁 | 是 | — | demo healthy；MCP 可达；默认未开 `REQUIRE_BUSINESS_MEASURES`／`DETAIL_TECHNICAL_PROJECTION` |
| UAT-QDE-01 | 成形拉数无业务 measures＝真行成交 | 是 | SC-11／SC-TD-01 | dims-only 不得 `measures_required`；成交行须含 grain 键；**不得**仅 4 行区域聚合冒充 |
| UAT-QDE-02 | 显式业务 measures 分析回归 | 是 | SC-12／SC-TD-03 | 合法 measures 查询成交；与 01 同窗互不破坏 |
| UAT-QDE-03 | detailMode＝grain_row_projection | 是 | SC-13／SC-TD-04 | `mode=grain_row_projection`；注入 `_lucy_detail_count`；非业务叙事 |
| UAT-QDE-04 | 回退强制 measures 旧门禁 | 是 | SC-14 | `LUCY_QUERY_REQUIRE_BUSINESS_MEASURES=1` 时 dims-only 硬拒；还原后 01 再成立 |
| UAT-QDE-05 | 兼容开关恢复旧 technical_projection | 否 | SC-TD-06 | `LUCY_QUERY_DETAIL_TECHNICAL_PROJECTION=1` 时允许按用户维聚合；须披露 `technical_projection`；还原 |

---

## UAT-QDE-R0 — 环境门禁

### 步骤

1. `curl -sS http://127.0.0.1:55176/api/health` → 记录 `gitSha`／`lucyVersion`／`ktxRuntime`；确认 healthy。
2. 确认容器／进程**未**设置 `LUCY_QUERY_REQUIRE_BUSINESS_MEASURES=1` 且**未**设置 `LUCY_QUERY_DETAIL_TECHNICAL_PROJECTION=1`。
3. 纯 MCP `initialize` → `tools/list`：可见 `lucy_query`；选定有 **overlay grain** 的可见 source（如 `superstore_orders`／`row_id`）及 source-qualified 维度字段。

### 期望

- 任一项失败 → 后续 `BLOCKED`，不得假绿。

---

## UAT-QDE-01 — 成形拉数＝真行成交（SC-11／SC-TD-01）

### 步骤

1. `lucy_query`：`connectionId`＋`dimensions:[{field:"<source>.region"}]`＋合理 `limit`（如 20），**省略** `measures`。
2. 同形再发：`measures:[]`＋同上 dimensions。
3. 负例对照：仅 `connectionId`（无 dims／filters／segments）→ 仍应 `measures_required`。

### 期望

- 步骤 1–2：不得 `measures_required`；`rows.length` 可达 limit（或接近），headers／行须含 **grain 键**（如 `row_id`）＋请求维；**FAIL** 若仅按 region 聚合出 1～4 行且无 grain 列。
- 步骤 3：硬拒成立。
- 用 vitest 冒充 → **FAIL**。
---

## UAT-QDE-02 — 显式业务 measures 分析回归（SC-12）

### 步骤

1. 与 01 同会话（或同身份新会话）：`lucy_query` 带非空业务 `measures`（字符串或 `{expr,name}`）＋可选 dimensions。
2. 再发一次 01 形 dims-only，确认仍成交。

### 期望

- 分析路径成交；与拉数路径同窗互不破坏。

---

## UAT-QDE-03 — detailMode＝grain_row_projection（SC-13／SC-TD-04）

### 步骤

1. 对 01 成功的 dims-only 响应检查 `_meta.lucy.detailMode`（或合同等价路径）。
2. 核对：`adapted=true`、`mode=grain_row_projection`、`injectedMeasure.name=_lucy_detail_count`、`grainFields`／`anchorField` 指向 grain、`note` 标明非业务度量。
3. 抽查：不得把 `_lucy_detail_count` 当业务口径；默认成功路径**不得**出现 `mode=technical_projection`。

### 期望

- 缺披露、mode 仍为默认 `technical_projection`、或把技术 count 当业务口径 → **FAIL**。

---

## UAT-QDE-04 — 回退强制 measures（SC-14）

### 步骤

1. 将运行中 Lucy 设 `LUCY_QUERY_REQUIRE_BUSINESS_MEASURES=1` 并确保 Proxy 进程生效（重建／重启容器按当次运维约定；跑次写明手段）。
2. 重放 01 的 dims-only → 须 `measures_required`（或等价），且**不**转发上游成交。
3. **还原** env（删除或置非真），确认 01 形再次成交（真行）。

### 期望

- 开＝旧门禁；关＝SC-11／SC-TD-01 成立。未还原 env → 污染，不得 PASS。

---

## UAT-QDE-05 — 兼容旧 technical_projection（SC-TD-06，可选）

### 步骤

1. 设 `LUCY_QUERY_DETAIL_TECHNICAL_PROJECTION=1` 并生效。
2. 重放 dims-only → 可成交，但允许按用户维聚合；披露 `mode=technical_projection`。
3. **还原** env，确认默认重回 grain 行投影。

### 期望

- 开关语义成立且还原；未还原 → 污染。
