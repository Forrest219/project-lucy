# UAT 跑次 — ROLE-ROW-POLICY-WEBUI-SAVE（rpws-r1）

| 元数据 | 内容 |
|---|---|
| 文档名称 | RPWS r1 跑次（修前回归基线） |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Auto |
| Suite | `UAT-SUITE-ROLE-ROW-POLICY-WEBUI-SAVE` v0.1 |
| 总账 | **REQ-0157** |
| 委托人 | xingchen |
| 适用范围 | 测试台本套件结果（修前 FAIL 基线）；本分支**不开发**；≠ 功能合同收口；≠ 可上线 |
| 输出位置 | `docs/qa/uat/suites/role-row-policy-webui-save-roundtrip/runs/2026-12-02-cursor-rpws-r1.md` |

## 环境

| 项 | 值 |
|---|---|
| 档位 | **scale**（`uat:scale-baseline:ensure` → PASS；`.lucy-scale-seed` 存在） |
| WebUI | http://127.0.0.1:55176 |
| MCP Proxy | http://127.0.0.1:57881 |
| 容器 | `compose-lucy-1` **healthy**（health `status=degraded`：policy／execution 诊断；管理 UI 可用） |
| `gitSha` | `367827b86aa8b39adcf6c6629e4204f99371879c`（`gitDirty=true`） |
| 夹具 | `uat_role_wide_3k`：`tableSelectors` 含 `row_access: scoped` 组 names＝**200**（≥33）＋共享谓词 `c0 eq 1`；YAML 总 names≈2800 |
| 登录 | 前台管理员 `xingchen`（真实会话；密码不入库） |
| 视口 | 真实前台 Chrome **1920×1080**（cursor-ide-browser＋CDP Emulation） |
| 方法 | 真实导航／点击；fetch hook 旁证 PATCH／preview；禁止 vitest／CR／纯 API 冒充 WebUI PASS |
| 截图 | [2026-12-02-cursor-rpws-r1-tables.png](2026-12-02-cursor-rpws-r1-tables.png)（lucy-ops 已全选、脏条「保存权限配置」可见） |

## 计时（浏览器与接口分列）

| 步骤 | 浏览器墙钟 | API | 备注 |
|---|---|---|---|
| 进页 `/admin/roles/uat_role_wide_3k?tab=tables` | 标题「可访问的表」／lucy-ops 区可见（秒～十秒级） | `GET .../uat_role_wide_3k` ≈12–35s（426 KiB）；各连接 `/tables` 百～六百 ms | 规模档宽 Role |
| lucy-ops「全选」 | 点击后即时脏条；已选 2800→**2812** | 无额外写 API | 草稿变脏成立 |
| 「保存权限配置」 | 按钮「检查中…」约 **45–60s** 后恢复可点；**未**打开确认 Drawer | `POST /api/admin/roles/preview-row-policy` **400** ≈43s；`PATCH /api/admin/roles/uat_role_wide_3k` **400** ≈45s | 同窗抓到错误体 |

## 结果总表

| ID | 结果 | 证据要点 |
|---|---|---|
| RPWS-R0 | **PASS** | scale PASS；`uat_role_wide_3k` scoped 组 200 表；`xingchen` 登录；`gitSha=367827b8…`／dirty |
| RPWS-01 | **FAIL** | 前台勾选 lucy-ops 全选 → 保存；产品目标不得因谓词放大得到 `final_rows_limit_exceeded`；实测 preview＋PATCH 均 **400** `INVALID_ROLE`／`final_rows_limit_exceeded`（修前基线，符合 cases「修前取证允许 FAIL」） |
| RPWS-02 | **PASS**（失败路径归因） | 错误码＝`final_rows_limit_exceeded`；与错题本「写回放大」一致，非「表太多」单独叙事。成功路径谓词去重 **未测**（保存未成功） |
| RPWS-03 | **SKIPPED** | 本跑未另开无大批量共享 scoped 的对照 Role；按 cases 可 SKIPPED |

**套件判定：FAIL**（必做 RPWS-01 对产品目标 FAIL；R0 PASS；RPWS-02 失败归因成立；RPWS-03 SKIPPED）。

## 关键响应摘录（旁证，非秘密）

```json
{"ok":false,"error":{"code":"INVALID_ROLE","message":"final_rows_limit_exceeded"}}
```

- `POST /api/admin/roles/preview-row-policy` → 上式  
- `PATCH /api/admin/roles/uat_role_wide_3k`（dryRun 检查）→ 上式  

页面另有「失效授权 2300 条」提示；本窗仍发出 preview／PATCH 并返回本错误码，故失效授权**未掩盖** REQ-0157 写回放大症状。

## 边界

- 本分支**无开发授权／不修代码**；本跑仅为 UAT 回归取证。  
- ≠ Spec 终稿确权；≠ 功能合同收口；≠ 可上线。  
- health `degraded` 不阻断本套件治理写回取证。
