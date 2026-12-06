# REQ-0143 UAT 跑次 2026-12-06-cursor-awl-r2（隔离 2C／4Gi 补矩阵）

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-AUTHORIZATION-WRITE-LIVENESS 跑次 awl-r2 |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-06（Asia/Shanghai；容器时钟 UTC 对应 2026-12-05 晚） |
| 撰写人 | Cursor Composer（W-0143iso Phase 3a） |
| Suite | `UAT-SUITE-AUTHORIZATION-WRITE-LIVENESS`／REQ-0143 |
| 环境 | 隔离 Compose 项目 **`lucy-awl-0143`**；WebUI `http://127.0.0.1:55193`；MCP `http://127.0.0.1:57893/mcp`；MySQL `53393`；`customer-stability` **2C／4Gi**（`Memory=4294967296`／`NanoCpus=2000000000`） |
| 镜像 | **冻结 digest D** `project-lucy:demo` @ `sha256:467d92300beabe4c219964238c2fc8309c83e3814a812a464116ebb8a5c1a48c`（`--no-build`，未换 digest） |
| 水位 | `uat:scale-baseline:ensure:target-3m` → check **PASS**（启用表 **3215**、角色 **223**、Agent **560**、宽 Role 2800 表、追踪 550000；Hive SKIPPED） |
| 浏览器／MCP | 计划真实前台 Chrome 1920×1080＋API 分列＋纯 MCP；因 WebUI 反复 `confirmed_stall` 摘流，**未能完成稳定前台／MCP 矩阵** |
| 结果 | **FAIL**（产品缺陷：target-3m＋2C／4Gi 下 WebUI 冷／温启后短时就绪即被父监管因 `confirmed_stall` 替换，断路器冷却后仍复现；主路径 AWL 矩阵无法取证。开发台仍 **S4**。≠ 功能合同收口；≠ 可上线） |

## 总判

隔离栈与 `target-3m` 水位已齐，资源与 digest 符合冻结要求。但在**尚未执行授权写矩阵**时，WebUI 多次在 `Lucy WebUI listening` 后因 `confirmed_stall` 被 TERM／KILL；3 次替换耗尽 `REPLACE_MAX_ATTEMPTS`（30 min 窗）后进入 `budget denied`／`waiting for safe replacement; KTX retained`，冷却结束以 `cooldown_elapsed` 再起，随后再次 stall。稳定性轮询 **10 分钟内未能取得连续 ≥45 s 的 `http=200`＋`ktx.ready`＋`status=ok`**（最长 ready 连胜约 10 s）。按「产品缺陷停条报障」记整套 **FAIL**，不得假绿。

相对 [2026-12-02 前跑](../2026-12-02-codex-review-fix.md) 的「完整矩阵待补齐」：**本跑次未能关闭前跑余项**；新增证据是现行 digest D 在 **2C／4Gi＋target-3m** 上主路径可用性崩溃。

## 环境与水位

| 项 | 实测 |
|---|---|
| Compose | `lucy-awl-0143`；override 仅注入 `LUCY_OPS_STEP_UAT=1`（[compose.override.yml](compose.override.yml)） |
| Digest | `sha256:467d92300beabe4c219964238c2fc8309c83e3814a812a464116ebb8a5c1a48c`（[image-id.txt](image-id.txt)／[container-resources.txt](container-resources.txt)） |
| ensure | [ensure-target-3m.log](ensure-target-3m.log)；终检 PASS |
| 共享角色夹具 | 拟将 500 个 `uat_agent_*` 绑到 `demo_readonly`（卷内 access 已写 501 处 `role: demo_readonly`）；因进程反复替换，**未能在稳定会话中复核 Agent 回读数** |
| 凭据 | 本机桌面凭据文件 bootstrap／登录（回复不复述） |

## 用例结果

| 用例 | 判定 | 证据／说明 |
|---|---|---|
| AWL-01 | **NOT RUN** | 无稳定前台／三类列表／加表加工具窗；曾短暂 login 200，随即 `SERVICE_DRAINING`／连接失败 |
| AWL-02 | **NOT RUN** | 无重叠写／409／batch_import 持槽窗 |
| AWL-03 | **NOT RUN** | 无稳定 MCP 问数窗（MCP 宿主随 WebUI 摘流） |
| AWL-04 | **NOT RUN** | 无宽角色保存／候选内存／切片校准窗 |
| AWL-05 | **FAIL** | 自然 `confirmed_stall` 路径：父监管 TERM／KILL、预算持久化、冷却内拒新启、`cooldown_elapsed` 再起均有日志；**恢复后不能维持双端就绪业务面**（再次 stall→摘流）。冷却对照有证，但合同要求的恢复后业务复验失败。见 [replace-timeline.txt](evidence/replace-timeline.txt)／[budget-thrash.json](evidence/budget-thrash.json)／[stability-poll.txt](evidence/stability-poll.txt) |
| AWL-06 | **FAIL** | 跑次为 **target-3m**（非 lean）；主路径不可用，整套失败（非「合同外 503 后重试成功」假绿） |
| AWL-07 | **NOT RUN** | 缺稳定撤权／行权限对照窗 |
| AWL-08 | **NOT RUN** | 缺真实前台超队反馈窗 |
| AWL-09 | **NOT RUN** | 缺回执／同 ID 补写窗；`role-save-hold` UAT 路由因进程不稳未用 |
| AWL-10 | **BLOCKED** | 冻结 digest **无**健康 200 业务停滞注入镜像／钩子（前跑专用 inject 镜像不可用且禁止 rebuild）。主循环假死可用 OS SIGSTOP，但本窗 WebUI 已在无注入下反复摘流，故意假死臂未另开。持续进展负对照 **NOT RUN** |

## AWL-05／冷却摘录（自然故障）

| 观察 | 说明 |
|---|---|
| 替换原因 | 多次 `reason=confirmed_stall`（非本跑次主动授权写） |
| 断路器 | `REPLACE_MAX_ATTEMPTS=3`／`REPLACE_WINDOW_MS=30min`；`budget denied`＋`nextAllowedAtMs` 持久于 `/data/lucy/.ktx-ui/webui-replace-budget.json` |
| 冷却行为 | 冷却内 TERM 旧 WebUI、**KTX retained**、等待；到点 `cooldown_elapsed` 再起 |
| 稳定性 | 冷却后再起仍短时 `status=ok` 后再次 stall；10 min 轮询无 45 s 稳态 |

日志摘录文件：[evidence/replace-timeline.txt](evidence/replace-timeline.txt)、[evidence/replace-lines-full.txt](evidence/replace-lines-full.txt)、[evidence/stall-cooldown-log-excerpt.txt](evidence/stall-cooldown-log-excerpt.txt)。

## 前跑余项对照

| 前跑余项 | 本跑次 |
|---|---|
| 更宽候选内存边界与 100 ms 分段 | **未取证**（NOT RUN） |
| 共享依赖等待期变化重算 | **未取证** |
| AWL-07 剩余撤权场景 | **未取证** |
| AWL-09 超期可取消／不可取消 | **未取证** |
| AWL-10 持续进展负对照 | **未取证**（注入能力 BLOCKED） |

## 阻塞项（给 fixer／产品）

1. **P0**：digest D 在隔离 **target-3m＋2C／4Gi** 上 WebUI `confirmed_stall` 替换风暴——展示快照／冷启路径与监管误杀或真死循环，导致主路径不可用。需在不换本跑次冻结主张的前提下另开缺陷修复与复测 digest。
2. AWL-10 健康 200 业务停滞臂：冻结镜像缺受控注入；需产品侧可开关的 UAT 注入（或批准的隔离 inject 制品）后再跑。
3. 500 Agent 共用被编辑角色：卷内夹具已写，须在**稳定进程**下 API／前台复核后再开写矩阵。

## 不可主张

- ≠ UAT PASS；≠ 功能合同收口；≠ Spec／Plan 升 S5；≠ 可上线
- lean／缩表／共享 demo（55176）结果不得替代本隔离 FAIL
- 未改产品运行代码；未 git commit；未启动 Phase 3b／3c

## 端口与 digest（交付）

| 项 | 值 |
|---|---|
| WebUI | `http://127.0.0.1:55193` |
| MCP | `http://127.0.0.1:57893/mcp` |
| MySQL | `127.0.0.1:53393` |
| digest | `sha256:467d92300beabe4c219964238c2fc8309c83e3814a812a464116ebb8a5c1a48c` |
| 项目 | `lucy-awl-0143` |

## Phase 3b∥3c

**可以错峰开启** 0170／0191（不同端口／项目；本宿主 Chrome／ensure 本 Phase 已收口汇报）。建议：若本机仍跑 `lucy-awl-0143` 冷却循环，注意 CPU／内存争用；需要时可 `docker compose -p lucy-awl-0143 stop` 释放 2C／4Gi，**勿** `down -v` 除非明确弃卷。
