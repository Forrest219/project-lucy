# Fixtures — UAT-SUITE-ROW-POLICY-UX-BROWSER-SMOKE

| 项 | 要求 |
|---|---|
| 环境档位 | **lean**（`npm run demo:upgrade` 默认模板即可）；**禁止**把本套件跑次写成 scale／target-3m PASS |
| WebUI | `http://127.0.0.1:${LUCY_DEMO_WEBUI_HOST_PORT:-55176}`；管理员凭据按本机 UAT 登录规则读取桌面文件，跑次不落密码 |
| 视口 | 1920×1080 前台 Chrome |
| Phase 0 夹具 | ≥1 Role 对 ≥1 启用表配置了行条件（模板名或内联谓词）。缺则 `UAT-RP-BS-01`＝`BLOCKED` |
| 并集放宽臂（01 子条件） | 可选：同表另有「全部行」角色进入并集；不具备则跳过该子断言并在跑次注明 |
| 向导夹具 | 行权限视图可达；≥1 已存在 Agent id 可供选择或手填 |
| 不造第二套规模数 | 不引用／不复制 `scale-baseline` 数字冒充本套件规模 |

## 清理

跑次若误触写盘（仅可选 03 成交臂），恢复 Role／Agent 绑定至开跑快照；默认冒烟臂不应写盘。
