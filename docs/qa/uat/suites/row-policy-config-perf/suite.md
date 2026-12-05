# UAT-SUITE-ROW-POLICY-CONFIG-PERF — 行权限配置链路端到端性能提速

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-ROW-POLICY-CONFIG-PERF` |
| 总账 | REQ-0194 |
| 合同版本 | Spec／Plan v0.2（S1 草案） |
| 关联 | [Spec](../../../../specs/lucy-20261205-row-policy-config-perf-spec.md) · [Plan](../../../../plans/lucy-20261205-row-policy-config-perf-plan.md) · [正文](../../../../backlog/entries/REQ-0194-row-policy-config-perf.md) |
| 环境 | 本机 Docker demo（标准测试档 lean，同环境修前／修后配对计时；如含 scale 水位则分列记录）；真实前台 Chrome 1920×1080；浏览器耗时与 API 耗时分列记录；真实纯 MCP 问数 |
| 结果 | **NOT RUN**（S1｜v0.2 草案；终稿未确权；未获开发授权。套件已登记，尚未执行。登记≠执行。≠ 功能合同收口；≠ 可上线） |

## 必做用例

| 用例 | Spec | 判据 |
|---|---|---|
| RPPF-R0 | 前置 | 记录镜像身份、gitSha、档位（lean／scale 分列）及同环境修前／修后对照基线 |
| RPPF-01 | SC-01 | `POST /api/admin/row-policy/templates/batch`（1 表与 10 表）暖态 p95 ≤ 150ms、结果等价；配置／启用表／Manifest／策略世代任一变更自动失效且错误不进缓存 |
| RPPF-02 | SC-02 | 模板保存或角色创建（`runtimeAck: true`）后**立即** `GET /api/admin/row-policy/views/tables?restricted=true`，与当前权威（含 WAL 模式）一致且 ≤ 250ms；并发读取不重复编译 |
| RPPF-03 | SC-03 | `GET /api/admin/agents?view=picker` ≤ 80ms 且返回完整 `{ id, name, enabled, roles, role }`；无参、`view=roster` 与 `view=roster&projection=summary` 契约不变 |
| RPPF-04 | SC-04 | `GET /api/sources/:conn/:schema/:table` 服务端热态缓存命中 ≤ 50ms（Manifest 改动即时 miss）；抽屉直点／悬停预取／深链打开前端感知 ≤ 100ms，快速划过并发在途 ≤ 2，发布／上传／刷新／导入后正确失效 |
| RPPF-05 | SC-05 | 完整预览稳定签发 `previewProof` 并在保存链路复用（`proofUsed: true`、无重复目录全扫、标准档保存 ≤ 500ms 且相对无 proof 降幅 ≥ 30%）；篡改或版本失配严格拒绝 |
| RPPF-06 | SC-06 | 真实前台浏览器（1920×1080）完整配置旅程同环境修前／修后分列计时全部达标，零视觉／交互表面回归 |
| RPPF-07 | SC-07 | 提速前后纯 MCP 受限与全行问数结果一致且成交 |

## 跑次

尚无。
