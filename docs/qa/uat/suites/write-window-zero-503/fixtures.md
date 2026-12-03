# Fixtures — UAT-SUITE-WRITE-WINDOW-ZERO-503

## 规模档（强制）

本套件**不得**在 lean demo 或仅 §1.2 UAT 规模档上主张 PASS。

| 项 | 要求 |
|---|---|
| 规模档 | [`scale-baseline.md` §1.3 Target-3m](../../scale-baseline.md#13-未来-3-个月目标生产规模档target-3m归属-req-0138) |
| 容器 | 隔离 compose 栈，`2C` / `4Gi`（NanoCpus ≤ 2e9，Memory ≤ 4Gi） |
| 目录水位 | ≥12 连接、≥40 Schema、≥3,200 **启用**表、≥200 张 RLS 表、≥200 Role、≥500 Agent、≥1,500 Token |
| RLS 覆盖 | ≥200 张带行级策略的表，覆盖 ≥60 个 Role |
| 造数／断言 | `REQ-0138` 落地后的 `target-3m` seed + `check-uat-scale-baseline.mjs --profile target-3m`；未落地前手核 COUNT，缺任一项＝整套 **`BLOCKED`** |

## 账号与会话

| 角色 | 用途 |
|---|---|
| 治理管理员 | 发起大目录 Role／Agent 保存；打开列表／概览只读页与编辑页 |
| 问数方 Token（MCP） | WWZ-06：写窗内鉴权与展示分歧验证 |
| 10 个并发只读会话 | WWZ-01 并发展示读（可用同一管理员多 session／多 Token） |

## 写窗夹具

| 夹具 | 用途 |
|---|---|
| 大关联 Role／Agent | 关联 ≥2,000 表（或等价大写路径），使真实保存墙钟中位数落在 **5–12s** |
| 写锁挂死（仅隔离栈） | WWZ-02 `D_max=180s`／`X-Lucy-Display-Prolonged`；不可注入则子项 `BLOCKED` |
| 增量对账失败 | WWZ-02 fail-closed 全量回退；开发未落地＝`BLOCKED` |
| 编辑页／dryRun／权限预览 | WWZ-06 豁免路径负控 |

## 观测

| 工具 | 用途 |
|---|---|
| `stability-sentinel.mjs --mode=gate` | 全程伴随；结束核对 summary |
| 浏览器即时计时 | WWZ-06 导航→提示可见，与 API 分列 |
| 响应头 | `X-Lucy-Display-State` / `X-Lucy-Display-Reason` / 可选 Age-Ms、Generation、Prolonged、Server-Timing |
| I/O／`stat()` 计数 | WWZ-03／WWZ-04 降噪与双纪元 |

## 禁止

- 用 lean／§1.2 水位冒充 Target-3m PASS
- 用短写（≪5s）冒充写窗
- 断言已废弃的 `X-Lucy-Snapshot-State` 或 `snapshotState: "stale_write_pending"`
- 无浏览器臂却主张 WWZ-06／WebUI 面 PASS
