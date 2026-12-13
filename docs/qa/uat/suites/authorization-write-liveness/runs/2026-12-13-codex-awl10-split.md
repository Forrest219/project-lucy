# 2026-12-13 AWL-10 真假死分段（PASS WITH GAP / 部分 BLOCKED）

| 元数据 | 内容 |
|---|---|
| 跑次类型 | **AWL-10A PASS（复用 AWL-05）；10B BLOCKED；10C／10D NOT RUN** |
| 候选 | `project-lucy:s5-clean` @ `d185e3557fb28857ae36546e89cd6f0c2fa9d992`（`gitDirty=false`） |
| 环境 | `lucy-w1a-scale`；`target-3m`；split＋WAL；**2C／4Gi** |
| 复用证据 | [AWL-05 假死](2026-12-13-codex-awl05-fake-death.md) |

## 分臂判定

| 臂 | 场景 | 判定 | 证据 |
|---|---|---|---|
| **AWL-10A** | 主循环假死（`SIGSTOP` control-plane） | **PASS WITH GAP** | 父监管 10,000ms 检测 → `KILL` → 新 PID 1099 → `/health=200`；KTX PID 230 保持 |
| **AWL-10B** | 健康 200 但整站业务停滞 | **BLOCKED** | 缺「health 200 可调度 + 三通道无进展」的受控注入能力；不得用 `SIGSTOP` 冒充 |
| **AWL-10C** | 长写有实际进展（>3 采样间隔） | **BLOCKED** | 2026-12-14 复跑：进度通道只在 WAL 写路径推进，与业务采样不共栈（[跑次](2026-12-14-codex-awl10cd.md)） |
| **AWL-10D** | 正常等槽与空闲（反向对照） | **PASS WITH GAP** | 2026-12-14 复跑：重叠保存 200／零替换／空闲零 stall；GAP 为 `writeAdmitted` 未置位（[跑次](2026-12-14-codex-awl10cd.md)） |

## AWL-10A 实测（复用）

| 判据 | 实测 |
|---|---|
| 父监管独立检测 | `KILL lucy-control-plane pid=740 after 10000ms without exit` |
| TERM／KILL | SIGKILL |
| 旧进程退出 | PID 740 退出 |
| 新进程就绪 | PID 1099，`/health=200` |
| 健康 KTX 身份 | `ktx-daemon` PID 230 未变 |
| 恢复后合法请求 | 200 |

## GAP

- AWL-10B 的「health 200 + 三通道无进展」注入能力缺失，对应臂 BLOCKED。
- AWL-10C／10D 的长写进展与等槽／空闲反向对照未跑。
- 统一 T0、12 秒确认停滞、恢复后「原合法 MCP 事实行／关键页面／无重复提交／下一笔保存生效」未逐项取证。

## 备注

- 本跑次不改变 AWL-10B 的 BLOCKED 结论，也不以 AWL-10A 的代表性证据主张整个 AWL-10 通过。

## 2026-12-14 追加：业务进展采样链路修复与残余阻塞

AWL-10C／10D 需要父监管的「业务进展」采样；排查发现 split 运行时该链路有两处断点：

1. **`GET /api/internal/liveness-progress` 被只读门禁拦截**：split 读只读门禁把它当作未分类写面，返回 503 `ACCESS_GUARD_SYNC_UNAVAILABLE`；父监管因此拿不到任何样本。修复：把该路径加入 `SPLIT_TEST_READS`（快速路径仍只允许 loopback）。提交 `2169e790`。
2. **split 控制面从未标记 WebUI 就绪**：`startControlPlane` 只调用 `markControlPlaneReady()`，未调用 `markWebuiReadyForSupervisor()`，样本里 `startupReady` 恒为 `false`。修复：在控制面就绪时同时标记。提交 `c2d53e8a`。

修复后容器内实测 `GET /api/internal/liveness-progress` 返回 **200** 且 `startupReady:true`。

**残余阻塞（未修复）**：split 父监管（Go 二进制 `lucy-supervisor`）在控制面替换后未向子进程注入 `LUCY_WEBUI_PROCESS_GENERATION`，样本 `processGeneration` 恒为 `1`，与监管代次（≥141）不一致；tick 丢弃样本，`webui-replace-supervisor-state.json` 不再更新。该缺陷在编译二进制内，需重建镜像修复。

判定：AWL-10C／10D 仍 **NOT RUN**（阻塞条件已定位到具体二进制与代次字段，不再是「能力缺失」的泛化描述）。
