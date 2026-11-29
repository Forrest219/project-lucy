# UAT-SUITE-WRITE-WINDOW-ZERO-503 — 大目录配置写期间 WebUI 零 503 与目录 I/O 降噪

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-WRITE-WINDOW-ZERO-503` |
| 文档版本 | **v0.3**（2026-11-30 对齐 Spec v0.3-draft） |
| 总账／需求 | **REQ-0132**（P0；续 `REQ-0117` 与 `P1-75`） |
| 关联 Spec | [Spec v0.3-draft](../../../../specs/lucy-20261130-write-window-zero-503-and-io-relief-spec.md)（SC-01–SC-06） |
| 授权与状态 | Spec 处于 `S1｜v0.3-draft`（未获开发授权）；INDEX＝**NOT RUN**。开发未落地、或缺 `target-3m` 断言／造数（`REQ-0138`）时跑次记 `BLOCKED`，不得记 PASS |
| 必做环境 | 本机隔离 Docker（**强制 `target-3m` + `CPU ≤ 2 核 / RAM ≤ 2Gi`**）＋真实管理 API 并发读写＋**真实前台 Chrome 1920×1080**（展示页轻提示）＋Public MCP 对照＋`scripts/uat/stability-sentinel.mjs --mode=gate` |
| 剧本 | [cases.md](cases.md) · [fixtures.md](fixtures.md) · [runs/](runs/README.md) |

## 必做用例

| ID | 对应 Spec | 要点 |
|---|---|---|
| `UAT-WWZ-R0` | 环境门禁 | 隔离栈 healthy、`target-3m` 水位（≥3,200 启用表 / ≥200 RLS / ≥200 Role / ≥500 Agent）、容器 `2C/2Gi`、哨兵启动；无 `--profile target-3m` 时手核计数，缺水位＝`BLOCKED` |
| `UAT-WWZ-01` | SC-01 | 写期间并发展示读零 `DISPLAY_SNAPSHOT_BUSY`；响应头为 **`X-Lucy-Display-State: stale` + `X-Lucy-Display-Reason: write_pending`**（禁止断言已作废的 `X-Lucy-Snapshot-State`）；写请求墙钟中位数落在 **5–12s** |
| `UAT-WWZ-02` | SC-02 | 写后快照收敛；增量对账失败→全量回退；写锁超 `D_max=180s` 须见 `X-Lucy-Display-Prolonged: 1`（可用受控挂死夹具） |
| `UAT-WWZ-03` | SC-03 | 后台全目录扫描降噪 A/B：5 分钟空闲 `stat()`/`readFile()` 较改前 ≥95% 下降 |
| `UAT-WWZ-04` | SC-04 | 同 `catalogEpoch` 命中时 `_schema` 串行 `stat()`=0；仅改 `access.yaml` 递增 `permissionGeneration` **不**清 `_schema` 缓存；目录事件递增 `catalogEpoch` 后准确失效 |
| `UAT-WWZ-05` | SC-05 | 伴随哨兵全程退出码 0 |
| `UAT-WWZ-06` | SC-06 | **前台浏览器**展示页见陈旧轻提示；编辑写前首读／`dryRun`／权限预览走 fresh；MCP 鉴权不被展示陈旧带偏 |

## 边界

- 禁止在 lean 档或 <3,000 启用表／<200 RLS 夹具上主张本套件 PASS。
- 禁止用 sleep／空操作伪造写窗口；须真实 `access.yaml` 写入且记录 duration。
- `PUBLISH_COORDINATOR_BUSY` 不在本套件消灭范围（归 `REQ-0134`）。
- 改前／改后须同一 `target-3m` 卷与 `2C/2Gi` 限额做 A/B。
