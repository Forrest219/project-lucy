# UAT-SUITE-LIVE-TABLES-COLD-READ-PERF 连接概览「查看表清单」冷读性能

| 元数据 | 内容 |
|---|---|
| 文档名称 | UAT-SUITE-LIVE-TABLES-COLD-READ-PERF |
| 文档类型 | Test Report |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-02 |
| 撰写人 | Cursor Composer |
| Suite ID | `UAT-SUITE-LIVE-TABLES-COLD-READ-PERF` |
| 总账 | REQ-0166 |
| 关联 | [Spec](../../../../specs/lucy-20261202-live-tables-cold-read-perf-spec.md) v1.0 · [Plan](../../../../plans/lucy-20261202-live-tables-cold-read-perf-plan.md) v1.0 |
| 环境 | 本机 Docker demo **lean**（`demo:upgrade` healthy），≥1 普通 MySQL 连接与 Schema。真实前台 Chrome 1920×1080。浏览器耗时与接口耗时分列。LTP-08 含一次已授权 MCP 问数。远程公网库／删 Schema 冒充暖路径 → 不得主张通过 |
| 测试台 | [INDEX](../../INDEX.md) |
| 结果 | **FAIL**（[2026-12-02-codex-ltp-r3](runs/2026-12-02-codex-ltp-r3.md)） |

## 判定

- 只验 API、不在前台确认 listReady → 不得通过。
- LTP-01／02 未证明「未连库」（无探针计数／日志／Network 旁证）→ 失败。
- LTP-03 在 channel 可用时仍走 `ktx sql` → 失败；本机冷 API p50＞2000ms → 失败。
- LTP-04 有快照仍被 `refresh=1` 当成 snapshot → 失败。
- error 快照被当成 ok 清单 → 失败（LTP-05）。
- 后台 worker 走手动 metadata channel 或用已有缓存代替当轮实际读库 → 失败（LTP-05）。
- 本套件独立判定。使用合并前或合并后的入口均可。需要开启后台感知时，用既有配置 API 或夹具操作，入口与计数 UI 由 REQ-0167 的 DWS-12 验收。
- 登记不等于执行。

## listReady

沿用 [REQ-0167 共同 listReady](../../../../specs/lucy-20261202-continuous-discovery-webui-switch-spec.md#listready-共同判定)。从激活入口计时，待展开区完成加载并可辨认出表名、空清单或失败才停止。LTP-01～03 每个性能样本须有对应的手动 API 请求、成功结果和读取来源证据。采样间清理目标 Schema 的浏览器查询缓存，服务端缓存按用例控制，记录前台和 API 分列耗时。LTP-07 的失败耗时单列。

## 强制 miss（LTP-03／04）

- LTP-03 在持续感知关闭时验普通 MySQL 手动冷读。确认人工内存缓存和合格快照均未命中，或向对应手动请求传 `refresh=1`。
- LTP-04 保证有合格快照，再给浏览器的真实手动请求附加 `refresh=1`，核对返回来源和表集合。可由测试对请求附加参数后继续发送，响应由应用服务端实际返回。

## 必做用例

| 用例 | 对应 | 所需证据 |
|---|---|---|
| LTP-01 | SC-01 | 合格成功快照，人工内存缓存绕过或清空，前台展开 ≥5 个快照来源成功样本。API p50≤300ms，listReady p50≤500ms，探针证明未连库 |
| LTP-02 | SC-02 | 一次 live 后 TTL 内再展开 ≥5 个内存缓存来源成功样本。API p50≤300ms，listReady p50≤500ms，探针证明无新 live 探测 |
| LTP-03 | SC-03 | 感知关闭，普通 MySQL 手动冷读中 channel 优先（0×ktx）。本机冷 API p50≤2000ms（≥5 个成功样本）。记录浏览器 listReady，另证通道不可用时的 KTX 回退 |
| LTP-04 | SC-04 | 有快照时 `refresh=1` 为 live；非 snapshot；与金样本表名集合一致 |
| LTP-05 | SC-05 | 满页、失败词表、缓存和队列分键、拒用失败快照。同一普通 MySQL Schema 先证手动冷读走 metadata channel，再用既有 API 或夹具启用后台感知，证明 worker 沿用自动通道（0×metadata channel），有人工缓存／有效快照时仍实际读库，表清单无变化也推进成功快照。跑次附探针、单测或集成证据 |
| LTP-06 | SC-06 | 两 Schema 同时 live miss：串行／排队可观察；随后 health×3＝200 |
| LTP-07 | SC-07 | 连库失败时展开区诚实失败文案；「读取中...」结束 |
| LTP-08 | SC-08 | 一次已授权问数成功；连接概览入口可达 |

## 跑次

| 跑次 | 判定 | 说明 |
|---|---|---|
| [2026-12-02-codex-ltp-r3](runs/2026-12-02-codex-ltp-r3.md) | **FAIL** | 同隔离栈首屏强制冷读，基线 5/5，候选 3/5，两个 KTX 回退查询失败 |
| [2026-12-02-codex-ltp-r2](runs/2026-12-02-codex-ltp-r2.md) | **BLOCKED** | 首次可展开时的前台性能对照未完成，待隔离 lean demo 复核 |
| [2026-12-02-cursor-ltp-r1](runs/2026-12-02-cursor-ltp-r1.md) | **PASS** | lean；真实前台 Chrome；LTP-01～08；主样本 `slow-mysql` |
| — | NOT RUN | 历史登记行 |
