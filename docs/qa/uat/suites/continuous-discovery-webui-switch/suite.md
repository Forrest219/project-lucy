# UAT-SUITE-DISCOVERY-WEBUI-SWITCH 持续感知 WebUI 开关

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-DISCOVERY-WEBUI-SWITCH |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Composer |
| Suite ID | `UAT-SUITE-DISCOVERY-WEBUI-SWITCH` |
| 总账 | REQ-0167 |
| 关联 | [Spec](../../../../specs/lucy-20261202-continuous-discovery-webui-switch-spec.md) v1.0 · [Plan](../../../../plans/lucy-20261202-continuous-discovery-webui-switch-plan.md) v1.0 |
| 环境 | 本机 Docker demo **lean**；**WebUI 鉴权 required（非 `LUCY_WEBUI_AUTH=off`）**。≥1 个 mysql／postgres 家族连接且 **≥1 Schema**。真实前台 Chrome 1920×1080。owner 为主；DWS-03 非 owner。浏览器与接口耗时分列。DWS-08 含已授权 MCP。只调 API／open 模式主张 SC-01 → 不得 PASS |
| 测试台 | [INDEX](../../INDEX.md) |
| 结果 | **PASS**（[2026-12-07-kscc-dws-r4](runs/2026-12-07-kscc-dws-r4.md) 补齐 DWS-12 显式 0 计数，合 r1–r3 全必做闭环） |

## 判定

- 只验 PUT、不点独立配置条控件 → 不得通过。
- Schema「持续感知」列出现可写开关 → 失败。
- 控件塞进 `.pl-connection-card-meta` 而无独立 `discovery-config-*` → 失败（落位）。
- 非 owner 或 open 发出 PUT → 失败。
- 关闭态改间隔出现 PUT → 失败（DWS-02）。
- DWS-05 须跨过至少一个实际 worker tick 和原定探测时刻，观察至少 35 秒。缺失到期证据或旧轮次覆盖关闭状态均判失败。
- PUT 后瞬间列仍为「感知失败」在约定过渡窗内 → **不得**单独判 DWS-01／07 失败（须写明观察窗与后续 tick）。
- 登记不等于执行。
- 本套件独立用现有手动接口及后台轮询验收。DWS-12 按 [共同 listReady](../../../../specs/lucy-20261202-continuous-discovery-webui-switch-spec.md#listready-共同判定) 记录前台结果和实际 API 耗时，性能门槛及 MySQL 通道隔离由 REQ-0166 套件判定。

## 必做用例

| 用例 | 对应 | 所需证据 |
|---|---|---|
| DWS-01 | SC-01 | required＋owner，在合格连接（≥1 Schema）打开 `discovery-enable-*`。记录 PUT 200、GET enabled=true、成功后行内上次感知时间及观察窗 |
| DWS-02 | SC-02 | 开启态改间隔 → PUT 新 intervalMs。关闭态：`discovery-interval-*` disabled；尝试交互 **0×PUT** |
| DWS-03 | SC-03 | 非 owner：disabled；文案含「仅所有者可调整持续感知配置」；0×PUT |
| DWS-04 | SC-04 | PUT 失败注入：可见错误；UI＝缓存／GET；无乐观「已开」 |
| DWS-05 | SC-05 | 关闭后 enabled=false，卡内关闭且行内 `—` 有可访问说明。对原本到期的连接观察 ≥35s，跨过实际 worker tick 和原定探测时刻，用探针／日志证实无新 automatic 探测。另附多 Schema 在途夹具证据，已发出的读取结束后无新 Schema 探测，重新读取仍关闭 |
| DWS-06 | SC-06 | 只开 A，B 的开关和间隔保持原值。附受控并发证据，两卡修改均保留，旧轮次结束后仍使用新间隔，暂停重置不会被恢复 |
| DWS-07 | SC-07 | 存在暂停行并显示原因。PUT 后计数重置（可附单测／sidecar 证据），UI 允许短暂「感知失败」，后续成功 tick 后显示上次感知时间 |
| DWS-08 | SC-08 | 已授权问数成功；概览可达；无新导航 |
| DWS-09 | SC-09 | `ops_evidence` 无 `discovery-config-*`；不支持协议连接隐藏或 disabled＋原因且 0×PUT |
| DWS-10 | SC-10 | 真实前台 Chrome 1920×1080，多 Schema 卡含长 Schema 名、长暂停原因、非零差异。清单收起和展开均无跨列覆盖，原因完整可读。鼠标与键盘分别打开「更多」和「维护启用表范围」，后者核对连接与 Schema。附截图与操作记录 |
| DWS-11 | SC-11 | 多 Schema 卡仅一组开关和间隔，改间隔后与 GET 一致。夹具含不同成功时间、尚未感知和暂停／失败，核对时间、原因、零及非零差异。快照落盘失败仍显示原成功时间。注入 discovery GET 失败，验证重试、相关行状态及其他连接和可用行操作 |
| DWS-12 | SC-12 | 库内表数是唯一入口，计数来自 `live-schemas`，覆盖三类计数不全相等、0、无可用计数、感知关闭仍可读及不支持协议。用不同数量的清单确认展开后按钮计数保持。键盘展开／收起，记录有表（表名与可用列数）、空清单及读取失败各自的 `listReady`，失败可重试。记录首屏无手动 `live-tables`、绕过浏览器缓存后展开按需发出手动请求、清单交互无写请求，以及浏览器和实际 API 分列耗时 |

## 跑次

| 跑次 | 判定 | 说明 |
|---|---|---|
| [2026-12-07-kscc-dws-r4](runs/2026-12-07-kscc-dws-r4.md) | **PASS** | 隔离 lean＋required 栈，空 SQLite 真实目录显式返回 0 计数，前台 Chrome 1920×1080＋分列计时全过 |
| [2026-12-02-codex-dws-r3](runs/2026-12-02-codex-dws-r3.md) | **BLOCKED** | 双卡、暂停恢复、布局、写入失败及重试已实测，当前目录夹具不提供显式 0 计数 |
| [2026-12-02-codex-dws-r2](runs/2026-12-02-codex-dws-r2.md) | **BLOCKED** | 停扫已复核，空态和重试已修复，待隔离 lean demo 补前台及异常矩阵 |
| [2026-12-02-cursor-dws-r1](runs/2026-12-02-cursor-dws-r1.md) | **PASS** | lean＋required；真实前台 Chrome；DWS-01～12 |
| — | NOT RUN | 历史登记行 |
