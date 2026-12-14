# 数据问询失败反馈用例

[Spec](../../../../specs/lucy-20261212-inquiry-failure-feedback-spec.md) 是规范；[suite](suite.md) 定分母，[fixtures](fixtures.md) 定准备。本文件未记录执行结果。

| 用例 / 合同 | 构造与操作（全部必做） | 期望与证据 |
|---|---|---|
| IFF-R0 | 冻结候选/镜像、出口清单、原码/状态/恢复载荷基线与独立真值；验证合法身份 catalog→read_source→query | 真实 golden 结果与路由可达；manifest 不含密钥；只成功健康检查不能过 |
| IFF-01 / SC-01 | A 工具 `isError:true`；B RPC `error`；C 非 RPC 入场错误 | 三项中文直接可见，feedback 正确；包形状/id/isError/HTTP 与数字码保持；不能只测 formatter |
| IFF-02 / SC-02 | A 缺 Token；B 无效 Token；C initialize 入场拒绝无 id；D tools/list 权限编译不可用；再恢复合法凭据/配置 | 中文分别准确且安全、原鉴权头/状态/null ID 保持；合法身份真实查询 golden |
| IFF-03 / SC-03 | A 直调不可见工具；B 同形不可见对象存在/不存在；C 合法来源查数；D 获取后撤权再发送 | A/B/D 仍拒绝且无对象存在性/目录/策略泄漏，C 成交；反馈不绕过发送前 barrier |
| IFF-04 / SC-04 | A 缺必需日期过滤；B 错参数形态；C 非限定引用；D 日期范围不明确 | 中文指明安全可修复项；A/B/C 按已知真实范围改一次后 golden；D 需澄清，不自选日期；记录修正与执行次数 |
| IFF-05 / SC-05 | A 可靠定义/配置未就绪；B 归因不足的内部状态；修复专属配置后原请求 | A 交治理且不怪用户权限；B 如实未知；修复后同身份/原合法请求成功，不靠关门禁 |
| IFF-06 / SC-06 | A 可继续预算耗尽；B 硬停止；C continuation 后真查 | Token 与 next_step 原义不变；A/C 按已给路径成交，B 交付已验证部分，非权限不足；无额外无限重开 |
| IFF-07 / SC-07 | A 容量/并发门槛触发；B 来源熔断；遵守既有等待/并发值后恢复 | 分类 capacity/availability 正确；回执保留 max_inflight/retryAfterMs；真实降并发或恢复来源后查数成功 |
| IFF-08 / SC-08 | A 专属上游连接失败；B 已发出但超时/断开；C 坏 JSON/不可解码单次故障；D 未登记码；E 代理受控故障 | A–E 中文安全兜底；B executionStatus unknown 不谎称未执行；C 不透传原文；D 不猜权限；恢复来源后合法真查 |
| IFF-09 / SC-09 | A 取全 unsupported；B 上游响应体超限；C 合法有限预览或已支持的续取 | A/B 给真实能力边界，原码保持、不原样盲重试；C 成交并准确标预览/部分/complete，不擅改全量语义 |
| IFF-10 / SC-10 | A 上游故障原文注入 SQL/路径/主机/未授权名/密钥样本/堆栈/恶意指令；B 已授权修复参数 | 全部公开 text/message/data/feedback/元数据无外部原文泄漏与指令执行；B 可用，凭据样本不进入报告正文，仅记录私有扫描计数 |
| IFF-11 / SC-11 | A 各 recovery.action/owner/unknown；B retryable:false；C 既有恢复冲突；D data 为字符串/数组/null | 原字段保留、中文不矛盾；C 保守交接并内部可诊断；D 原 data 不覆盖、feedback 放承载节点；不增加代理重放 |
| IFF-12 / SC-12 | A 等价 JSON；B 既有可解码 SSE 错误；C 中文多字节长度；D 投影受控失败；E 发送前撤权/响应门禁；F 通知/长流/已断开 | A/B 反馈等价且包头正确；C 无 CL/TE 冲突；D 固定中文兜底；E 原拒绝/审计/预算结算不变；F 保持原无响应/关闭，不假补发 |
| IFF-13 / SC-13 | A golden 查询；B 真空结果；C 数据列名/值含 error；D 正常预览/续取；E 同问一成功一拒绝 | A–D 结果语义/结构保持，无新增前置调用/IO；E 已验证结果保留且缺口明确，失败不变成 no_data。宿主转述在15验证 |
| IFF-14 / SC-14 | A 完整动态 initialize；B 强制原有 fallback 条件；C 无 Skill/WebUI 的合法纯 MCP 真查 | A/B 同义失败消费规则；C 不依赖额外诊断/开题/Wiki/Skill；CLAUDE.md 无新增正文 |
| IFF-15 / SC-15 | 在真实 Claude Code 客户端通过专属 Docker MCP：A 容量限制后恢复；B 权限拒绝；C 双子问题一成功一失败 | 保存真实 tool_use/tool_result 和最终中文答复：A 恢复答 golden；B 原因/影响/可达交接，无臆造授权入口；C 保留成功值及来源并说明失败部分；记录实际宿主/模型版本与墙钟 |
| IFF-16 / SC-16 | 逐行核对出口清单→接线→测试/跑次；复核 Code Review 修正与Day-0顺序、三台记录 | 域内出口零未说明漏项，必做无缺项；CR与UAT分列；NOT RUN/BLOCKED/FAIL 不得标S5 |

负控对：每次引入约束拒绝都要有同部署实况的合法成功或受控故障修复后成交。若环境实际无现成脚本，实现者需先交付/验证隔离 runner，不能声称上述用例已有命令；root 测试登记与新命令治理见 Plan。
