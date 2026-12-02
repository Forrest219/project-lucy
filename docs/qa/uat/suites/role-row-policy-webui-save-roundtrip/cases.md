# Cases — UAT-SUITE-ROLE-ROW-POLICY-WEBUI-SAVE

> 合同回链：REQ-0157 Spec SC-01–SC-06。**禁止** vitest／CR／纯 API 冒充本套件 WebUI PASS。

| ID | 标题 | 面 | 合同锚 | 期望摘要 |
|---|---|---|---|---|
| RPWS-R0 | 环境门禁 | 环境 | — | 规模档；`uat_role_wide_3k` 存在且同行策略组 ≥33 表；管理员可登录 |
| RPWS-01 | 宽 scoped Role WebUI 保存 | 浏览器 | SC-01／SC-06 | 勾选 lucy-ops（或等价脏草稿）→「保存权限配置」；不得因谓词放大得到 `final_rows_limit_exceeded` |
| RPWS-02 | 写回谓词条数／错误归因 | API＋浏览器旁证 | SC-02／SC-03 | 成功则 predicates 去重＝业务谓词数；失败则错误码为 `final_rows_limit_exceeded` 且归因写回放大 |
| RPWS-03 | 无 scoped 对照 | 浏览器 | SC-04 | 仅全部行小改保存不因本 bug 失败（夹具不足则 SKIPPED） |

---

## RPWS-R0 — 环境门禁

### 步骤

1. 档位 **scale**（`.lucy-scale-seed` 或 `uat:scale-baseline` 相关断言）。
2. `GET /api/health` → 记录 `gitSha`／dirty。
3. 确认 Role `uat_role_wide_3k`：某 `tableSelectors` 组 `row_access: scoped` 且 `names.length ≥ 33`。
4. 前台打开 WebUI，管理员登录成功。

### 期望

以上均满足；否则整套 `BLOCKED`。

---

## RPWS-01 — 宽 scoped Role WebUI 保存

### 步骤

1. 前台 1920×1080 打开 `/admin/roles/uat_role_wide_3k?tab=tables`。
2. 记录导航→「可访问的表」标题／lucy-ops 区可见的即时计时。
3. 对 `lucy-ops` 点「全选」（或勾至少 1 张未选表）使草稿变脏。
4. 点击「保存权限配置」；等待 dryRun／保存完成。
5. 分列记录：浏览器操作墙钟；`PATCH /api/admin/roles/uat_role_wide_3k` 状态码与 body；`preview-row-policy` 若触发则同记。

### 期望（产品目标／修后）

- 不因共享行策略谓词放大返回 `final_rows_limit_exceeded`。
- 其它独立校验（如失效授权）可另记，但不得掩盖本 SC。

### 期望（修前取证）

- 允许记 **FAIL**：捕获 `INVALID_ROLE`／`final_rows_limit_exceeded`，作为回归基线。

---

## RPWS-02 — 写回谓词条数／错误归因

### 步骤

1. 承接 RPWS-01 的 PATCH／预览响应。
2. 若 2xx：读回 Role YAML／GET detail，对 scoped 选择器统计 `predicates` 去重后长度，对照业务谓词数（夹具默认 1）。
3. 若 4xx：确认 `error.message` 或等价字段含 `final_rows_limit_exceeded`。

### 期望

- 成功路径：去重长度＝业务谓词数（SC-02）。
- 失败路径：错误码对齐错题本（写回放大，非「表太多」）。

---

## RPWS-03 — 无 scoped 对照（可选夹具）

### 步骤

1. 打开一个**无**大批量共享 scoped 的普通 Role（或临时仅全部行草稿）。
2. 做一次最小表授权变更并保存。

### 期望

不因 REQ-0157 写回放大失败。无合适对照 Role → `SKIPPED`。
