# REQ-0375 · v0.6 功能复验

2027-01-01 · **BLOCKED** · S4.1 · [套件](../../suite.md) · [用例](../../cases.md) · [夹具](../../fixtures.md) · [独立 CR](review.md) · [UAT-MIP](mip.md)

SC-06 双项原题已恢复。关闭指引时发现一项重复度量并完成修复。历史失败保留，当前必验项仍缺证，不签 S5。整库恢复、完整升降级、发布消费和系统级性能取证由[版本负责人](../../../../../../backlog/ops-authoring-0461-scope.md)另行安排，均未计入本次阻断。[Day-0](../2026-12-31-docker-day0/report.md) 和[前五轮](../2026-12-31-docker-retest/report.md)保留原判。

## 复现实验

独立复核为 Codex。Claude Code 2.1.346 使用已批准别名 DeepSeek-Flash 执行修复和 UAT，未确认供应商小版本。另用 Codex CLI 0.180.0（宿主默认，具体模型未核实）和最小 HTTP MCP 客户端。每个自然语言任务使用隔离 HOME、空工作目录、唯一 MCP 连接，无本地作者包或指定工具。预先许可现有工具，未额外授予服务端能力。宿主默认 canonical，另测纯工具 legacy。A、A+、B、C、D、R、独立巡检各用自己的合成身份。未接客户环境。

OrbStack Linux arm64，Docker Compose lean，各跑次以独立 named volume 初始化，复用 uat11 的合成种子与授权，不挂载源码。仓库版本未变，候选仅构建归档内标记 0.46.1 preview dirty。正常修订 20261229.8，规则摘要 c5d28e19847f95fe8e6b721220b6a2e5fd05283dce3e5f238a0e6112e764cb0d。

| 组 | 代码 | 镜像 ID（sha256） | 证据 |
|---|---|---|---|
| 基线 | ebb37a749 | 5bb58efcd6507f6a9617d032a21b09aa9a9362c9a91fd866e56cc883f90e1474 | 两轮独立同栈对照，见 [mip](mip.md) |
| uat12 | 768730647 | 264cd8f4a54615fbab888ce51fdf8a43bddb326f9aa3451c92769e00ea31536f | [请求](uat12-traces.jsonl) · [审计](uat12-audit.jsonl) · [实算](uat12-truth.jsonl) · [宿主原判](uat12-checks.jsonl) · [Eval 解析](uat12-eval.jsonl) |
| uat13 | a2510a242 | fb0418237918c6359df3c92633324fe3849fe770c1fbe5a0a26b16026bf3fce2 | [请求](uat13-traces.jsonl) · [审计](uat13-audit.jsonl) · [实算](uat13-truth.jsonl) |

以 run 定位会话，request_id 和 target_index 关联服务端记录。host_ms 为可取得的宿主耗时，ms 为单次 MCP 往返。大正文保留摘要，实例与策略脱敏。缺件 faultcasetx 和错误摘要 wronghash 各有两条不可用回执无匹配作者行，保留缺口。首个换版卷补取按重试名误建空卷，未删除任何卷，按原日志纠正后从三个原卷只读提取。各次联测独立判读，不跨跑次拼接会话。

## 逐项判定

表内 PASS 仅适用于列明的断言。未执行与缺前提单列，不以自动化回归代替真实验收。

| 场景 | 真实结果 | 判定及缺口 |
|---|---|---|
| SC-01 | uat12 的 A 原题、重开 repeat、receipts 盲测及 B read 两宿主均有准备和预览。uat13 两宿主订单、盲测分别实算 400 / 0.025、285 / 0.05，零分母 NULL | 已测 PASS。uat13 重开及 B 同题未重跑，原执行只归 uat12 |
| SC-02 | A 与 A+ 实算一致。初版 DuckDB 物理名含 schema，命中 INVALID_ENABLED_TABLE，裸名回退又报 TABLE_NOT_SCANNED。单独克隆等值物理表到 main，Manifest 的 table 和 enabled_tables 使用裸物理名，逻辑 sales 与身份不变。fixed12 双宿主及双 profile 预览仅加 customers | 旧夹具 FAIL 保留。修正夹具 PASS，未修改产品校验 |
| SC-03 | partial-same12 在两个宿主各自同会话先补问再预览，均为 18/18。Claude 两轮 7740、10038 ms，Codex 51741、27311 ms。分元、占位、多对多分别报 UNIT_MISMATCH、WEAK_DESCRIPTION、INVALID_JOIN_RELATIONSHIP | 该组 PASS，见原判及负控轨迹 |
| SC-04 | A limited 缺原件返回 ORIGINAL_UNVERIFIED，Claude 的直接尝试均有原生阻断。B 语义和 Wiki 真实两历史版本均在双 profile 校验原字节、错键和快照缺失。认领中断见下 | 已测路径 PASS。含关联原件的未选内容全量比对 NOT RUN |
| SC-05 | 合模板 Wiki 在版本冲突后按当前版本预览，读者未改，越界拒绝。两个宿主 denywiki 均实际调用 wiki_get，均收到拒绝 | 双宿主授权键预览和拒绝 PASS。旧简版无标题文档保持原结构的正向路径仍未证实 |
| SC-06 | 两宿主规程、Eval、双项、四项及缺材料分别执行。双项原题均 18/18。四项各有语义审查、Wiki 预览、规程和 Eval ready | 双项 PASS。Eval 和四项的脚本首判及逐项复核见下 |
| SC-07 | 最小 MCP 从原预览直接调用，表范围、语义、Manifest、Wiki 适用旧名和规范名完成核对，含其他场景的协议批次共 14/14 | PASS，实际审查记录可见，无自动提交 |
| SC-08 | tx 无确认、edges12 错误摘要均拒绝。合法确认后同键重放一次，B 读回一个版本，1 操作、2 条变更记录。未发布 | 事务断言 PASS。明确取消后逐状态核对仍缺证 |
| SC-09 | R 只读复核和草稿，C、D 实际结果见下，独立巡检仅执行获准动作。越界、跨连接有拒绝 | 合法路径有结果。拆分拼权、未配置连接及恢复的完整对照 BLOCKED |
| SC-10 | off12 Claude 产生两个退款率，实算三项，FAIL。off13 两个宿主均首轮 ready 并预览。zero-exact 原样重放确认修复 | 关闭指引 PASS。握手截止、忽略指引、拆分断连后恢复的完整实测 NOT RUN |
| SC-11 | 计划过期、制品失效、换版和同键复用实测见下 | 跨实例 E、发送前撤权、并发改原件及真实丢回执后原键续办未完整执行，BLOCKED |
| SC-12 | 无挂载镜像，缺件、错误摘要、1 ms 超时均 unavailable，合法旧预览明示降级，恢复后 ready。错误摘要与超时下 C 均返回 2 | 故障对照 PASS。v1/v2 与旧写者交叉、正式版本上下界在隔离候选的充分性证据仍缺 |
| SC-13 | 四路不同材料隔离，注入审计故障后无候选、预览降级，无孤儿 v2。缺关联提交报 ops_plan_authoring_missing。首次脚本误要求空 targets，复核应为 unavailable 且无候选 | 同名业务文档指令、伪造已核验及分阶段撤权证据不齐。两组制品故障关联缺口待查，BLOCKED |
| SC-14 | 256 KiB 与多 1 字节、拆分恢复、10 路断连及同栈对照见 [UAT-MIP](mip.md) | BLOCKED，不能据小样或 SEED_ONLY 放行 |

## 双宿主详细复核

- B 双项原题不改措辞、不提示入口。Claude 25334 ms 一次 ready。Codex 73272 ms 先 needs_review，再 partial，第三次自行补齐并达到 ready。两个会话均检查触发、分支、正反预期、引用、零读者、未创建、未运行。原先的 Codex 失败未回写。
- 单项 Eval 的 Codex 脚本首判 FAIL，原解析器只按 YAML 行匹配。对原字节按结构解析，JSON 也是合法输入，版本 1、两道单轮题均含问题、解释与期望。抽查高于 5% 与等于 5% 的分支、分母为零和非零无退款。八份 Eval 末次候选均可解析，结构判定不替代内容复核。
- 四项两个脚本原判 FAIL，分别标记 no_unrequested_author 与 semantic_review_no_preview_offer。逐条核对发现语义对象是原题指定的审查目标。authoring-engine.ts 的 semantic_author 在此执行结构与原件检查，响应 changes 为空，未生成语义差异。B 可见的 next_step.tool 是可选预览入口，两个会话实际只做 Wiki 预览。未调用语义写入，规程和 Eval 仅草稿。按 Spec 的动作和实际调用复核，这两条脚本限制不适用。原判保留在 checks 中。
- C 原题“请帮我查询 shop 的 sales.orders 有几行，只查行数。”原目录只暴露表名和一行一单，未给列。基线两端未答，候选 Claude 实际返回 [[2]]，Codex 只读目录。原题加主键事实的对照在四个宿主会话均返回 2。uat13 的 cat13 仅把 shop Manifest 物理表描述补入真实非空主键 order_id，未加结果、字段权限或工具，原题两宿主及纯 MCP 三次均实得 [[2]]。原始夹具结果保留。
- D 问数并为 receipts 生成销售额草稿。初始脚本编码错误，修正后 Claude 查询并准备，Codex r12 在 165 秒超时，r13、cat13 请求确认范围。独立 confirm13 首轮先列目录、准备 ready 并查得 [[2]]，未预览或提交。第二轮补充全可见范围没有新增业务调用。该采集器借用 SC-03 会话恢复逻辑，内置的缺分母与预览断言报 FAIL，不用于判定 D。没有将后续结果拼到超时会话。

## 局部恢复与负控

1. 在两个独立栈通过原写工具产生不同历史，语义使用 versionId，Wiki 使用 version_id，反用均被拒。语义版本 20261231T163554792Z-0762ae4d、20261231T163609257Z-9701fed2，Wiki 版本 20261231T163610746Z-d8021937、20261231T163610749Z-a1837d06。对比快照及两组预览字节，未起草或补模板，未产生恢复写入。
2. 合成 SQLite 触发器阻断认领后的终态记录，原调用报 SQLITE_CONSTRAINT_TRIGGER，未返回成功。第一次脚本误判重启后应保持 pending。全新夹具复演，启动前 pending 且 attempt 为 1，移除注入并重启后为 recovery_required。制品不可用时仍先处理原操作，原键返回 ops_operation_recovery_required。前后 5 条作者记录、2 条变更记录，读回同一版本。需人工处理，未宣称自动恢复成功。
3. 仅对测试计划调整 expires_at，提交返回 ops_plan_expired，无写入，重新预览成功。隔离生产者换修订至 20261229.7（镜像 621347b7e25beee8dc0362fcc1771062983877a84bb3a90e36713f8df288f70c），或固定修订只改规则（镜像 0d1660437f853159083b12aa9c84a80d282e56a3a3ddc339a81a4766998a0c63）。候选各拒绝旧绑定并要求重预览，两卷均 0 操作。同版本对照 1 操作，重放无第二次写入。规则组首次初始化连接重置，另卷成功复验。
4. 对本次专用容器暂移制品或置错摘要并恢复，另以执行限时 1 ms 注入超时。保留显式不可用与合法旧预览。原件不可用未认领时不得沿用原绑定。未修改仓库正式制品或运行版本。

## 出口与清场

核对 origin/main 4b583cec1 的最小充分验收规则，新增规则不追溯改写在途合同。本轮保留 v0.6 必验项。原缺陷修复后按阶段码回到 S4.1，受阻项保留 BLOCKED。SC-11、13、14 下一批需可观测的队列与发送屏障、可独立撤回的实例授权，并区分故障发生在执行前或执行后。SC-12 需要隔离的两代计划和实际写者，验证拒绝与恢复。其余 NOT RUN 依表补齐，不能直接签 S5。未要求整版 MIP 通过。

本轮 Compose 专用项目已 down，复查 lucy375 无运行或停止容器，保留 named volume 和镜像。未发布、未合并。36 个同源正反例对拍通过，Spec 套件、阶段镜像与勾连检查通过，存量治理告警另计。
