# 2026-12-05 Cursor — REQ-0170 W-A 起步（未完）

| 元数据 | 内容 |
|---|---|
| Suite / REQ | `UAT-SUITE-ENTERPRISE-AOC-ROLES` / **REQ-0170** |
| 范围 | **仅 W-A 术语／账户页起步**；非整套收口 |
| 环境 | 本机共享 demo lean `http://127.0.0.1:55176`（镜像 `00f42ecf…`，含实现提交 `2d958c32`）。**非**套件要求的隔离 lean；写路径臂不得在本跑次主张 |
| 浏览器 | 真实前台 Chrome；已登录本机管理员 |
| 总判定 | **NOT PASS**（AOC-01 有前台证据；AOC-R0 隔离栈／多身份基线未齐；AOC-02+ 未跑）。开发台仍 S4。≠ 功能合同收口；≠ 可上线 |

## 用例

| 用例 | 结果 | 证据 |
|---|---|---|
| AOC-R0 | **NOT PASS** | 共享 demo healthy／可登录；**缺**隔离 Docker 项目／卷指纹、Ops 登录、窄 Explorer initialize／基线问数、存量混合快照 |
| AOC-01 | **PASS（本臂）** | `/admin/accounts` 可见站点角色 vs 授权角色对照表；文案含 Admin／Ops；Explorer 说明「通常无登录账户」；「全启用表」出现在授权角色说明；注明旧称 Consumer 已弃用；当前登录账户站点角色显示 **Admin（所有者）**。[截图](evidence/aoc01-accounts.png) |
| AOC-02+／W-B／W-C | **NOT RUN** | 本跑次未开 |

## 计时（AOC-01）

| 证据项 | 模式 | 浏览器耗时 | API 耗时 |
|---|---|---|---|
| 打开登录账户页至对照表可见 | 前台 | 观察窗内已可见（SPA；未做冷导航 p95） | 未单独采样（本臂为术语可见性） |

## 后续

1. 起 **隔离 lean** 栈（勿在共享 demo 上跑写路径／迁移）。  
2. 补齐 AOC-R0 多身份与快照后，按 Plan 串行 W-A → W-B → W-C。  
3. 整套绿之前 INDEX 不得 PASS。
