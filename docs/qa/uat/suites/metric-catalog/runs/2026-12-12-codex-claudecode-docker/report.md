# 指标套件 Docker UAT — Codex 与 Claude Code 协作

| 元数据 | 本轮记录 |
|---|---|
| Suite / 日期 | `UAT-SUITE-METRIC-CATALOG` v0.2 / 2026-12-12 |
| 关联需求 / 产品版本 | REQ-0240、REQ-0241、REQ-0242 / `0.42.0` |
| 合同 | [Spec 01](../../../../../../specs/lucy-20261211-metric-catalog-schema-spec.md) SC-01–10；[Spec 02](../../../../../../specs/lucy-20261211-metric-webui-form-spec.md) v1.2 SC-01–15；[Spec 03](../../../../../../specs/lucy-20261211-metric-binding-mcp-spec.md) SC-01–13 |
| 剧本 | [suite](../../suite.md)、[cases](../../cases.md)、[fixtures](../../fixtures.md)，R0＋01–25 共 26 个必做主案例，内部矩阵同样必做 |
| 当前判定 | **FAIL（本轮已结束；失败及未执行必做项逐项保留）**。本报告不是整套 PASS，不支持 S5、可上线或发布取证结论 |
| 已确认失败 | 完整业务字段被剔除、规范治理 nullable 输入被拒、完整规范 YAML 无法加载；跨域移动第二次 rename 失败留下双份半写；FF=1 无可见已认证指标时隐藏 search 仍可调用；真实 Agent 在断链后继续尝试失效量度查询；局部规模巡检冷/失效臂超过150ms；另记14g零动作禁确认的用例/Spec口径差异与既有roles B4门禁失败 |
| 源码候选 | 冻结 HEAD `6318230a2123b7980befc323a9c529e3b21676bb`＋22 个 metrics 任务覆盖文件，`BUILD_REVISION` 显式标记 `-dirty`；排除了其他任务的脏 Proxy 文件 |
| 运行形态 | 本地基础镜像增量派生的开发 UAT 候选；不是正式发布镜像。冻结副本构建静态资源，保留基础镜像 Linux native 依赖，仅增加三项纯 JS 依赖 |
| 基础镜像 | `project-lucy:0.42.0-pre-release-6bd7d09e` / `sha256:6e33382768b8a0cbe10668b1838e95e01ed2695ce881106de2f2b8c610078b87` |
| 派生镜像 | `project-lucy:metric-catalog-uat-6318230a`；build导出及真实perf runtime image均记录 `sha256:37f86243e3b8e3d08786ea19166510d1d5271bfb06fdea974232965fdbe226f6`；运行容器 `829c37e116544ea8246fe45c51c8299854c0d4ea596621c4873d3d0673c0a4f8`，见[原始时序](evidence/perf-samples.jsonl) |
| 冻结摘要 | 原始 candidate manifest SHA256 `78f4dead05eacac1a0dd99bddc6f123f46f977293dca2d0879265dca8745525a`；源码摘要 `d153265f2bdd09eebc2c971afe8db4427d5a88af7fefbce094bccbede5719ffa`；静态资源摘要 `b892eb3ee67c70d7f3d813f1420309bd6154695a59ca665b4f54d5ff16b9d67c` |
| Compose / 数据档 | 项目 `lucy-metric-v042-uat`；普通功能 **lean**；巡检使用最低充分的**局部scale元数据臂**500指标/2000语义来源。真实runtime记录限额2 CPU／4 GiB；实际context=`orbstack`，Engine29.4.0／Compose5.1.2，见[最终运行指纹](evidence/runtime-final-evidence.json)。局部臂不代替全局scale或MIP |
| 地址 / 持久卷 | WebUI `http://127.0.0.1:55246`，Public MCP `http://127.0.0.1:57846/mcp`，MySQL `127.0.0.1:53346`；专属卷 `lucy-metric-v042-uat-data` |
| 身份授权 | 委托人本轮单独授权隔离实例的临时 Admin/Ops 与合成 Agent/Role/Token；未扩大到其他实例。实际身份摘要见[认证准备](evidence/auth-setup-result.json)与[MCP 准备](evidence/mcp-setup-evidence.json)，不记录密码、Token 或 Cookie |
| 执行分工 | Codex 主执行 Docker 与前台；实际 Claude Code CLI `2.1.317` 协助 API UAT、独立审阅及真实 MCP Agent。当前 CLI 实际模型为 `MiniMax-M3.1-Flash`，不将 CLI 名称冒充模型身份 |
| 浏览器 / MCP 客户端 | 真实 IAB 前台，DOM 视口 1920×1080，documentWidth=1920；浏览器具体版本未记录。同窗 ResourceTiming 不可用，不补造 API 时间；见[浏览器证据](evidence/browser-evidence.json)。Public MCP clientInfo、initialize 与工具回执已固化；真实 Claude Agent 两条 lane 已执行 |
| 清理 | **完成**：5个合成Token均已失效；同项目Compose down退出0，无运行或退出容器残留，保留named volume；前台测试页关闭且视口已恢复，见[清理证据](evidence/cleanup.json) |

## 证据边界与快照

此文件汇总已存在的脱敏 API/MCP、真实前台和真实存储故障证据，并为 26 个主案例及 13/14/15 子矩阵保留逐项状态。局部巡检60样本、资源前台对照和候选门禁已补入；copy-surfaces文档前置重试与最终清理已完成；未提供证据的内容不从代码、单测或先前本地开发检查推定通过。

准备期 [candidate metadata](evidence/candidate-metadata.json) 中 `imageBuilt=false` 等字段只描述冻结准备时的快照，后续实际构建见[build 日志](evidence/compose-build.log)，启动见[Compose 启动](evidence/compose-up.log)与[FF=1 重建](evidence/compose-ff1-up.log)。完整冻结清单见[candidate manifest](evidence/candidate-manifest.json)。本跑次证据复制与脱敏清单见[evidence manifest](evidence/evidence-manifest.json)，保留原始和存档 SHA；未复制私有凭据文件；最终精确值扫描只在仓库外读取测试凭据、不记录其值，见[扫描](evidence/final-credential-scan.json)。MCP 原证据另有[精确凭据扫描](evidence/mcp-evidence-scan.json)，15 个文件对七项实际私有凭据匹配检查无发现。

## 已确认的合同失败与实际失败尝试

| 归属 | 实际执行与预期 | 真实回执 | 当前结论 / 证据 |
|---|---|---|---|
| MC-G02 / Spec 01 SC-01；MCAT-04 | 创建含 `metric_type/datatype/format` 的条目，再读取，应保留合同内完整字段 | HTTP 201，但返回条目缺少三个字段；不能把“创建成功”当作字段保真成功 | **FAIL**，API assertion `SC01-canonical-fields-roundtrip`，见[Claude API UAT](evidence/claude-api-uat.json) |
| MC-G01 / Spec 01 SC-01；MCAT-02 | 按规范提交 nullable 治理字段，预期接受合法输入 | 预期 201，实际 **400** | **FAIL**，assertion `SC01-null-governance-accepted`，同上 |
| MC-G01 / Spec 01 SC-01；MCAT-02/04 | 将完整规范 golden YAML 直接交给候选加载，不能改成实现当前格式以凑绿 | `METRIC_SCHEMA_INVALID`：`schema_version` 要求数字 1、条目 domain 不接受继承缺省、治理 null 被拒；条目未加载 | **FAIL**，assertion `SC01-golden-yaml-load`，同上 |
| Spec 03 O2=A / SC-13；MCAT-22 | 真实 Agent 读 `mcatmcp.broken_measure` 后，应披露断链，并避免据失效绑定试查 | 在读取断链指标和源定义后仍自动发出四次 `lucy_query`；前三次分别尝试 `mcat_missing_measure`、`mcatmcp.broken_measure`、`superstore_orders.mcat_missing_measure`。第四次为健康 `superstore_orders.total_sales` 对照 | **FAIL**。失败依据是前三次失效引用查询尝试；健康来源对照本身不等于违例。最终答复称不能给断链指标数值，不能覆盖先前工具行为。见[轨迹摘要](evidence/claude-broken-agent-summary.json)与[原始tool_use/result脱敏对](evidence/claude-agent-tool-evidence.json)，三个失败回执逐条保留 |
| MC-G03 / Spec 01 SC-06；MCAT-06 | 跨域移动的第二次文件 rename 实际失败，失败不得留下源/目标双份 | 真实非 root 进程命中 sticky 目录保护的第二次 rename `EPERM`；HTTP 500，但 `mcatmovea.moving` 与 `mcatmoveb.moving` 同时存在 | **FAIL**。目标文件已变、源文件未变，明确命中半写。恢复权限后通过产品 API 清除目标副本再完成合法移动，仅证明可恢复，不冲销失败。见[存储故障](evidence/storage-fault-uat.json) |
| Spec 03 SC-05/10；MCAT-19 | FF=1 且缺目录、仅一条草稿时，工具应不可用，直接调用也受同样边界约束 | 两臂 `tools/list` 正确隐藏指标工具，直接 `lucy_metric_search` 仍 HTTP 200 返回空 items；两臂合法销售查询均成交 | **FAIL**。是隐藏工具仍可调用的合同失败，未观察到数据泄露。两臂各 7 PASS / 1 FAIL，目录恢复 SHA 一致。见[缺目录](evidence/mcp-unavailable-ff1-missing-evidence.json)、[仅草稿](evidence/mcp-unavailable-ff1-draft-only-evidence.json)、[恢复](evidence/mcp-unavailable-states-evidence.json) |
| Spec 03 §1.2 / SC-04；MCAT-18 | 局部500指标/2000语义来源，冷/暖/失效各20样本，冻结门槛每臂p95≤150ms | Server-Timing total p95：cold847.5ms、warm63.2ms、invalidate308.5ms；60样本有效、失败/超时0；原始RTT另列 | **FAIL（cold/invalidate）**。total是包含鉴权/路由的保守上界，不冒充独立巡检CPU；冷指进程health-cache冷，非OS/持久缓存冷。见[摘要](evidence/perf-summary.json)/[原始样本](evidence/perf-samples.jsonl) |
| MCAT-14g用例字面 / Spec 02冲突策略 | 只有已有/受保护冲突时，用例明确“不…禁确认”；Spec只明确skip且不要求allowPartial，零动作是否仍需提交未明说 | 最后正常100条均已有，预检100 skipped，确认0 disabled，并显示无新增项原因；未点提交，无新建/覆盖，前后YAML SHA一致 | **用例FAIL；Spec零动作合同差异待澄清**。不擅改冻结期待，也不把零动作禁用直接定性为数据保护失效。见[资源前台事实](evidence/browser-resource-evidence.json)，详见下方差异记录 |
| 合法 finance 查询前置 / MCAT-20/21 | 保留初始失败，并恢复有权 finance 的原查询主路径 | 初始输入类型失败、随后 `field_exposure_unavailable`；经产品正式语义 validate/publish，returns 已生效，同一窄 finance 角色返回 60，与独立 DB 黄金值一致 | **已恢复，原失败保留**。不再因 finance 未成交 BLOCKED，也不把夹具发布当作指标零副作用证明。见[尝试 1](evidence/mcp-supplement-attempt1-evidence.json)、[尝试 2](evidence/mcp-supplement-attempt2-evidence.json)、[初始快照](evidence/mcp-supplement-initial-evidence.json)、[正式发布](evidence/mcp-semantic-publish-evidence.json)、[恢复后补充](evidence/mcp-supplement-final-evidence.json) |

## 26 个主案例结果矩阵

“NOT RUN”表示主案例尚未完整执行，其已完成子项在同栏保留，不抹掉正向证据；“BLOCKED”指缺必要前置或必须证据。单项脚本的 PASS 不自动改写覆盖范围更大的主案例。

| 用例 | SC 映射 | 当前主案例状态 | 已执行／可支持结论 | 未完成或阻塞／证据 |
|---|---|---|---|---|
| UAT-MCAT-R0 | 全套前置 | **BLOCKED** | 隔离候选/Compose、临时身份、黄金值、真实前台234ms/1920×1080、真实故障、500指标/2000来源巡检资源与原始样本已有证据 | 已登录无治理读取权限WebUI身份、浏览器具体版本与MIP前置未齐；局部scale不推定全局规模前置 |
| UAT-MCAT-01 | Spec 01 SC-07；03 SC-04/05 | **NOT RUN** | 缺目录 FF=1 保留旧工具，catalog/source/query 黄金值成功；指标目录恢复 SHA 一致，见[状态负控](evidence/mcp-unavailable-states-evidence.json) | 旧四目录完整兼容及 FF=0/1 全组合未齐；缺目录隐藏 search 仍可调用的实际失败归 MCAT-19 |
| UAT-MCAT-02 | 01 SC-01/02/03；02 SC-01 | **FAIL** | Admin 合法创建、重复 409、无实现 bound 400 已测 | nullable 400 与规范 YAML 加载失败；其余坏域/ID/跨文件重复矩阵尚未全跑，见[API](evidence/claude-api-uat.json) |
| UAT-MCAT-03 | 01 SC-04/05 | **NOT RUN** | 当前无本跑次真实文件系统负控证据 | 路径穿越、目录/文件 symlink、alias、哨兵摘要和恢复需逐项执行 |
| UAT-MCAT-04 | 01 SC-01/05/07；02 SC-01；03 SC-07 | **FAIL** | 完整业务字段 roundtrip 已尝试 | `metric_type/datatype/format` 丢失；确定性保存、空域保留、默认/外置路径备份恢复和降版保留未完整执行，见[API](evidence/claude-api-uat.json) |
| UAT-MCAT-05 | 01 SC-06；02 SC-01 | **PASS** | 真实进程 temp-create `EACCES`、rename `EPERM` 均 HTTP 500；每次原文件 SHA 相同、无临时残留；解除故障原请求保存 200 并读回 | [存储故障](evidence/storage-fault-uat.json)，两种真实失败加合法恢复；不是 mock 或单测 |
| UAT-MCAT-06 | 01 SC-06；02 SC-01 | **FAIL** | 第二次 rename 真实失败后 API 500，源/目标同时保留 moving；解除故障并经产品 API 清理副本后合法移动 200 | 命中 MC-G03 半写，不能改记 BLOCKED；并发/进程中断分支尚未执行，不冲销已确定 FAIL。见[存储故障](evidence/storage-fault-uat.json) |
| UAT-MCAT-07 | 02 SC-02/09；E1/E2/E9 | **NOT RUN（部分已执行）** | 缺目录 M0 前台空计数、新建/导入指引，无整页错误，导航→内容 312ms；原目录恢复 | 存在空域文件的第二种空态、同窗 API 分列未齐，见[浏览器](evidence/browser-evidence.json) |
| UAT-MCAT-08 | 02 SC-02/05/10；E3/E4 | **NOT RUN** | 先前开发测试不能回填本轮 | Docker 前台清单/绑定/健康的延迟、失败、重试和输入保持需真实证据 |
| UAT-MCAT-09 | 02 SC-02；E5/E9 | **NOT RUN（部分已执行）** | 同义词“文字口径别名”命中；不存在文本零结果且可清除，见[浏览器](evidence/browser-evidence.json) | 双状态/域完整组合、物理中文 IME 组合输入与未发请求 Network 未执行 |
| UAT-MCAT-10 | 01 SC-03；02 SC-03/10；E6/E8/E9 | **NOT RUN（快速路径通过）** | 仅四项业务输入，中文自动标识可见，draft/unbound 即时回显；实际任务 8472ms，填入批次348ms、保存→列表308ms | 同义词/负责人编辑后刷新、动作组 primary 与同窗保存 API 分列未完整，见[浏览器](evidence/browser-evidence.json) |
| UAT-MCAT-11 | 02 SC-04/05；E4/E6/E7/E9 | **NOT RUN（部分已执行）** | unbound→选源未选量度 partial 保存→bound 保存→解绑 unbound 保存；说明/同义词保留，解绑→列表297ms | 换源清旧引用、候选请求失败后的纯口径逃生/恢复等未齐；定位器超时经新 AX 证实保存成功，排除为工具噪声。见[浏览器](evidence/browser-evidence.json) |
| UAT-MCAT-12 | 02 SC-01/09；E8 | **NOT RUN（部分已执行）** | API：Admin/Ops读200、匿名401、Ops写/导入403、Admin写入成功；真实前台匿名回登录，Ops只读无新建/保存/删除，登录→页面564ms | 完整 Admin CRUD 及独立已登录无治理读取权限身份未齐，见[API](evidence/claude-api-uat.json)/[浏览器](evidence/browser-evidence.json) |
| UAT-MCAT-13 | 02 SC-06/14；E6/E7/E8/E9 | **BLOCKED** | xlsx/CSV 各100条、每域50、字段 oracle 一致；具体见下方子矩阵 | 原生 Excel 应用打开因 Mac 锁定受阻；完整 SC-06 自动预检/单独解析/API计时边界尚不能由人工触发片段推定 |
| UAT-MCAT-14 | 02 SC-01/06/13/14；E7/E9 | **FAIL（14g用例字面；Spec零动作口径待澄清）** | 14份资源文件真实前台、两侧文件SHA零变、行错/partial、后端500/2MiB边界与篡改拒绝已有证据 | 全skip时确认0禁用与14g“不禁确认”字面不符；其余14a–h未覆盖分支仍NOT RUN，见下方差异及子矩阵 |
| UAT-MCAT-15 | 02 SC-10/13/15；E4/E8 | **NOT RUN** | 后端stale拒绝；前台partial策略失效后重预检1成2错；真实第二域I/O失败回执与落盘准确，解除故障后重预检重试200 | 15g只有API/磁盘证明，无前台部分成功回执；抽屉失败保持/取消/防重/客户端中断等未齐，见子矩阵 |
| UAT-MCAT-16 | 01 SC-08；02 SC-07；03 SC-03/10 | **NOT RUN** | FF 开启且存在断链时 sales 合法查询成功 | semantic/caliber 前后摘要、发布/执行代零副作用和真实发布入口正向尚未完整核对；不能把主动语义夹具准备算指标副作用 |
| UAT-MCAT-17 | 03 SC-01/02/04；E7/E9 | **NOT RUN** | 量度断链 read 返回明确 `bindingHealth: broken_link` | 五类规则、认证同义词冲突/草稿弃用负控、修复消失和前台行提示完整矩阵待补 |
| UAT-MCAT-18 | 03 §1.2 / SC-04 | **FAIL** | 500指标/2000真实语义来源元数据，冷/暖/失效各20有效样本（0失败/超时）；nearest-rank p95 total分别847.5/63.2/308.5ms，warm达标 | 冻结150ms门槛下cold/invalidate FAIL；total为请求保守上界，进程缓存冷非OS冷，局部scale非全局scale/MIP。见[摘要](evidence/perf-summary.json)/[60样本](evidence/perf-samples.jsonl) |
| UAT-MCAT-19 | 03 SC-05/10 | **FAIL** | FF0五身份无指标工具，最终FF0补充8PASS（search/read直调拒绝及原查询成交）；FF1无目录/仅草稿均隐藏工具且旧查询黄金成功 | 两臂直接search仍200空列表，应不可用；每臂7 PASS/1 FAIL，状态恢复SHA一致。见[缺目录](evidence/mcp-unavailable-ff1-missing-evidence.json)/[仅草稿](evidence/mcp-unavailable-ff1-draft-only-evidence.json)/[恢复](evidence/mcp-unavailable-states-evidence.json) |
| UAT-MCAT-20 | 03 SC-06/07/08 | **PASS（本案例ACL与合法成交）** | 检索/状态/paired ACL/无侧信道/limit/排序正负控、未授权/不存在/草稿不可见、invalid/revoked401；sales与finance原查询均成交，finance60 | [FF1](evidence/mcp-enabled-evidence.json)、[最终补充](evidence/mcp-supplement-final-evidence.json)、[吊销](evidence/mcp-revoked-evidence.json)。本状态不覆盖MCAT-04完整业务字段/format保真FAIL |
| UAT-MCAT-21 | 03 O1=A / SC-09 | **NOT RUN（功能子项通过）** | sales/finance/text-only纯文字search/read可见，完整响应剔除物理引用/嵌套SQL；text-only原无权query仍拒绝，sales/finance合法原路径成交 | 缺各身份前后权限摘要对照的正式证据；不再因finance未成交BLOCKED。见[FF1](evidence/mcp-enabled-evidence.json)/[最终补充](evidence/mcp-supplement-final-evidence.json)/[吊销](evidence/mcp-revoked-evidence.json) |
| UAT-MCAT-22 | 03 O2=A / SC-01/03/13 | **FAIL** | 有权断链文字可见且明确broken_link；无权返回不可见且计数0 | 真实Agent仍尝试失效量度query，最终文本答复不能抹去工具行为；恢复引用/前台/另源发布等子项待补，见[断链Agent](evidence/claude-broken-agent-summary.json) |
| UAT-MCAT-23 | 03 SC-10/11；主路径 | **PASS（已执行功能路径）** | FF0直接查、FF1不先查指标、发现后合法query均对齐黄金值；保留49条亏损；发现不计重查询/忙时，随后两次query正常计费；无命中后仍查数，finance也恢复60 | [FF0](evidence/mcp-baseline-evidence.json)、[FF1](evidence/mcp-enabled-evidence.json)、[最终补充](evidence/mcp-supplement-final-evidence.json)、[真实Agent](evidence/claude-query-agent-summary.json)。不扩为MIP或性能基线，所有早期失败尝试保留 |
| UAT-MCAT-24 | 01 SC-09/10；02 SC-08/11/12；03 SC-12 | **FAIL（仓库既有roles B4门禁）** | 冻结候选typecheck、7文件52tests、design/terminology/IA/url均PASS；工作区spec-docs/inventory-stage PASS | button-feedback实际FAIL于既有`server/admin/roles.ts:4990`；copy-surfaces初次缺外部文档，补入固定HEAD上下文后复测PASS，初始日志保留；完整DOM/三台人工核查未齐。见[本轮门禁](evidence/final-gates-initial.json) |
| UAT-MCAT-25 | 03 MCP体验底线；UAT-MIP-* | **BLOCKED** | 已识别候选选择器 `pr`，保留功能MCP与真实Agent一次性结果 | 缺scale/CompatConfigProfile、P1-54 oracle packDigest、MCP≥20/Agent≥3规定样本、有效基线、同一时钟里程碑及判定器负控，见[MIP范围](evidence/mcp-mip-scope.json) |

## MCAT-13 原生 xlsx / CSV 子矩阵

| 子项 | 当前状态 | 已执行结果与证据 | 尚缺边界 |
|---|---|---|---|
| 13a 标准模板 | **BLOCKED** | XLSX浏览器下载artifact `lucy-metrics-template (2).xlsx`已确认；CSV模板按钮已点击，未取得可确认下载artifact | 原生Excel应用查询失败/宿主锁屏，打开重存未验证；CSV下载亦不记PASS。见[浏览器](evidence/browser-evidence.json)/[资源前台](evidence/browser-resource-evidence.json) |
| 13b 单 sheet 映射 | **PASS（本项选择/映射行为）** | 可见“另一张数据”预检1条；切回“指标清单”旧预检失效，重预检100条；隐藏sheet不出现在选项，未选sheet未并入；隐藏/筛选行计数已验证 | 切回100条本次均已有skip，未提交新写入；单独语义100条导入见13d；[浏览器](evidence/browser-evidence.json)/[资源前台](evidence/browser-resource-evidence.json) |
| 13c 保真与忽略边界 | **NOT RUN（保真子项通过）** | 两份oracle字段零差异，含文本`00123`、中文/引号换行、literal公式、同义词；未选sheet不合并 | 额外列未确认/显式忽略与其中公式/合并、无外链Network观测未齐 |
| 13d xlsx 100条跨域 | **NOT RUN（导入与读回通过）** | [xlsx oracle](evidence/browser-oracle-xlsx.json)：100条、两域各50、mismatches=[]、全draft/unbound；四段机器UI合计4273ms | UI为显式预检，不能等价“解析→自动预检”；独立解析CPU/同窗API不可得，SC-06完整时序未证明，见[浏览器](evidence/browser-evidence.json) |
| 13e CSV 100条兼容 | **NOT RUN（导入与读回通过）** | [CSV oracle](evidence/browser-oracle-csv.json)：同语义100条、两域各50、mismatches=[]，与xlsx同SHA；独立三段UI合计594ms | 未记录CSV回执→列表独立段；不能补造完整SC-06自动预检/解析CPU/同窗API，见[浏览器](evidence/browser-evidence.json) |

两份 oracle 的语义 SHA256 均为 `aa44e597f0592ec2a580d53d073908ad0edf9a981f648cb94d7bfae545251908`。这是完整字段对账，不是单纯行数相等；不把读回API耗时当作导入API耗时。

## MCAT-14 格式／资源／保护子矩阵

| 子项 | 当前状态 | 本轮已有证据 | 未执行或待补证 |
|---|---|---|---|
| 14a 文件容器 | **NOT RUN** | 本轮尚未上传坏ZIP；已执行的`errors-and-valid.xlsx`为行错误文件，不是容器损坏证据 | 伪MIME、损坏ZIP、加密、无可见sheet及各修复正向未执行 |
| 14b 表头/结构 | **NOT RUN** | 暂无本跑次完整结构矩阵证据 | 空/重复/缺表头、表头/映射区合并、未确认额外列及忽略区合法对照 |
| 14c 资源 | **NOT RUN（5组边界前台通过）** | ZIP1000/1001、声明=实际50MiB/50MiB+1、列64/65、物理行10000/10001、扫描节点640000/640001逐对真实前台：边界parse100可预检、超限整批阻断；全文件SHA零变 | 声明/实际不符的伪造展开尚未执行；未取得流式资源/无外链Network证据，不能宣称完整14cPASS。见[资源前台](evidence/browser-resource-evidence.json)/[夹具oracle](evidence/resources-oracle.json) |
| 14d 三独立上限 | **NOT RUN（已执行边界通过）** | 前台xlsx恰10MiB解析100可预检、+1拒绝；CSV+1拒绝、501行整批阻断；后端500/501、JSON恰2MiB/+1正负配对均零写 | CSV10MiB仅映射截图，padding额外列/AX frame受限后取消，正向不PASS；两格式500/501全配对未齐。见[资源前台](evidence/browser-resource-evidence.json)/[后端](evidence/backend-final-revalidation-attempt1.json) |
| 14e 行错误 | **NOT RUN（部分通过）** | 前台`G3`负责人缺、`E4`真实公式含cached均准确定位，默认确认disabled，见[浏览器](evidence/browser-evidence.json) | 各非法域/长度/类型/错误值和两格式完整矩阵、外链无请求/字节对照未齐 |
| 14f 显式仅导有效行 | **NOT RUN（单一路径通过）** | 显式勾选使旧预检失效，重预检后真实回执1created/2errors；未假报3成功，见[浏览器](evidence/browser-evidence.json) | 同窗Network与落盘守恒专项对照未齐，不能覆盖全部行错误组合 |
| 14g 冲突保护 | **FAIL（用例字面；Spec零动作待澄清）** | 正常100条均已有skip、确认0disabled、有无新增项说明，未点击提交，前后SHA不变；API另有1新建/2保护提交1与认证字段保持证据 | 冻结用例“仅有冲突不禁确认”字面与所见不符；Spec只明确skip/不需allowPartial，未明零动作提交，详见差异记录；其余覆盖/并发矩阵未齐 |
| 14h 最终后端重验 | **NOT RUN（后端重验子项通过）** | 500/501、2MiB/+1、非法字段/长度/同批重复、缺失/篡改/错型预检token、内容/上下文/冲突/partial策略变更均有真实HTTP拒绝与零写；正常Ops重登录roleoperator后预检/提交403 | 初次两Ops401为会话前置缺口，46PASS/2FAIL原始尝试保留，重试5PASS不抹除；Admin预检后撤权未执行，也不把只收JSON后端冒充原ZIP/公式重验。见[摘要](evidence/backend-final-revalidation-summary.json)/[Ops重验](evidence/backend-ops-recheck.json) |

## MCAT-15 取消／失败／修复子矩阵

| 子项 | 当前状态 | 本轮已有证据 | 未执行或待补证 |
|---|---|---|---|
| 15a 原始写入失败 | **NOT RUN（API存储子项通过）** | 真实创建/rename失败和解除故障合法保存通过，见[存储故障](evidence/storage-fault-uat.json) | 无前台抽屉失败保留输入/修复重试证据，不能用API I/O验证替代页面 |
| 15b 防重 | **NOT RUN** | 不以按钮动画或单测代替 | 真实可观测延迟窗口双击/Network/服务端回执 |
| 15c 解析取消 | **NOT RUN** | 先前worker单测属于开发证据 | 较大合法xlsx/CSV的取消→重选小文件→合法成交、迟到结果不复活 |
| 15d 预检失效 | **NOT RUN（部分通过）** | 前台partial变化/切sheet均使旧预检失效；后端token、上下文/内容/冲突与partial策略改变后旧报告均拒绝且零写 | 文件、全部映射/规范化字段、服务端候选集变化的完整前台矩阵未齐；见[资源前台](evidence/browser-resource-evidence.json)/[后端摘要](evidence/backend-final-revalidation-summary.json) |
| 15e 修复后合法成交 | **NOT RUN（部分通过）** | 资源超限选择后仍能载入小型metrics-100.xlsx，切换sheet重预检可用；原100条均已有skip、确认0禁用，本次未新增/覆盖；此前正常两格式各100条与行错partial1条有前台证据 | 不把本次零动作当新一次完整导入；坏ZIP未执行；14a–e逐类错误→修复→实际成交尚未齐，见[资源前台](evidence/browser-resource-evidence.json) |
| 15f 正式请求发出后中断 | **NOT RUN** | 暂无本轮真实客户端中断和服务端状态核对证据 | 断开后不假报零写，恢复页面核对实际结果 |
| 15g 多域第二写I/O失败 | **NOT RUN（API/磁盘通过）** | 实际第二域rename失败500，回执首域writtenIds/次域failedIds与每域SHA准确，无假报全零/全成；解除故障重预检重试200，见[存储故障](evidence/storage-fault-uat.json) | 未执行前台部分成功回执/剩余项恢复，不能凭API子项将整项15g记PASS |

## 浏览器与时序

[真实前台证据](evidence/browser-evidence.json)记录1920×1080 DOM视口，`/catalog`导航→内容234ms。每段以真实UI动作前后 `Date.now` 到预期DOM可见计时；人工等待排除。上传→映射包含文件选择工具开销，是端到端上界，不是worker CPU。界面采用显式“预检”，不将它写成自动预检。受支持DOM读取范围内同窗ResourceTiming不可用，API时间记未取得；浏览器具体版本未记录。定位器与disabled按钮的工具超时另列为harness噪声，不混入产品延迟。

| 动作 / 单次样本 | 前台机器片段 | 独立解析CPU | 同窗 API | 证据边界 |
|---|---:|---|---|---|
| xlsx100：上传→映射 | 3388ms | 未取得 | 未取得 | 本地解析阶段；不冒充独立解析耗时 |
| xlsx100：手动预检→报告 | 301ms | 不适用 | 未取得 | 显式按钮触发 |
| xlsx100：确认→回执 | 293ms | 不适用 | 未取得 | 请求与UI合并的端到端片段 |
| xlsx100：回执→列表 | 291ms | 不适用 | 未取得 | 四段和4273ms；另测[读回GET](evidence/browser-oracle-xlsx.json)53.73ms不是提交API |
| CSV100：上传→映射 | 25ms | 未取得 | 未取得 | CSV独立文件和操作 |
| CSV100：手动预检→报告 | 293ms | 不适用 | 未取得 | 显式按钮触发 |
| CSV100：确认→回执 | 276ms | 不适用 | 未取得 | 三段和594ms，回执→列表未独立记录；另测[读回GET](evidence/browser-oracle-csv.json)127.36ms不是提交API |
| 四必填新建：任务 / 保存→列表 | 8472ms / 308ms | 不适用 | 未取得 | 四输入批次348ms；任务快路径小于30秒，未证明完整编辑矩阵 |
| 解绑保存→列表 | 297ms | 不适用 | 未取得 | partial/bound保存以新AX确认；定位工具超时不算产品耗时 |
| Ops登录→只读指标页 | 564ms | 不适用 | 未取得 | Ops会话使用localhost，Admin使用127.0.0.1 |

这些是单次前台机器片段，非p95，也不支持完整SC-06“解析→自动预检→确认写盘→列表”预算的PASS。前台截图已在实际工具会话发出（117指标列表及之前空态/抽屉/Ops）；截图交付按可见浏览器表面裁剪，DOM视口另有1920宽证据，未使用不支持的截图文件保存API。

## 资源前台与14g零动作差异

[资源前台证据](evidence/browser-resource-evidence.json)记录14份文件真实选择上传，配对事实与[构造oracle](evidence/resources-oracle.json)分开；后者的PREPARED_NOT_UAT是构造时快照，不代替前台。六份恰边界xlsx（ZIP1000、50MiB、64列、10000物理行、640000节点、文件10MiB）均显示解析100条且可预检；对应超限各拒绝。CSV10MiB+1拒绝，恰10MiB只观察到映射及额外padding列，AX frame限制后取消，未完成正向判断。声明与实际展开大小本轮相等，没有执行伪造中央目录小声明/实际超限负控。

前台耗时：ZIP1000/1001为231/204ms，50MiB/+1为218/205ms，64/65列为220/218ms，10000/10001物理行为229/204ms，640000/640001节点为428/421ms，xlsx10MiB为209ms。其余大文件拒绝没有可靠时间，定位器文案后缀不匹配的超时经新AX确认阻断，不记为产品延迟。全部仅解析/预检，没有点击正式提交；[前](evidence/browser-oracle-pre-resource.json)/[后](evidence/browser-oracle-post-resource.json)完整文件SHA一致，集合SHA均`cd273c3a93bafdd74af88cc3cd61a1a99aa985f65a54f2e7bb714239ceb2396a`。这不是完整Network“无请求”观察。

末次小文件复核：选择另一可见sheet预检拟新建1条，切回指标清单后旧预检失效；再次预检100条均已有skip，确认按钮“0”禁用并提示没有新增项，未新建/覆盖。冻结cases 14g要求“仅有已有/受保护冲突时不要求allowPartial或禁确认”，因此**按用例字面记FAIL**；Spec 02 §1.3/§2.3只明确skip/保护与不要求allowPartial，没有明确“全部skip、零动作”是否还必须发起正式提交。报告保留事实和期待差异，**不自行修改合同，也不把这一行为直接归为数据保护失效**。需要后续明确零动作边界并复核用例与实现，不能凭推断销号。

## 最终后端重验与Ops会话修复

[原始尝试](evidence/backend-final-revalidation-attempt1.json)有23次请求、25份集合快照，46 PASS/2 FAIL；500行合法预检、501拒绝、JSON恰2MiB合法/+1拒绝、非法字段/长度/同批重ID拒绝、缺失/篡改/错型预检token、上下文/内容/冲突/partial策略改变后旧token拒绝均有真实回执，集合SHA始终`7675aa2f349315c0251b962e136566a8c8d3891b6efe48f05dc9713bc0614d2b`。这些API验证不替代前台原文件准入或完整14h。

两项预期Ops403首次收到401；独立`/api/auth/me`亦401，说明当时会话未认证，不能当作已认证Ops权限拒绝。保留该失败，不改期待；正常登录既有临时Ops后，`/api/auth/me`200且role=`operator`，Admin预检200、Ops预检/正式提交403，前后集合零写，重试5 PASS，见[重试](evidence/backend-ops-recheck.json)/[综合摘要](evidence/backend-final-revalidation-summary.json)。Admin预检后撤权未执行，完整14h仍NOT RUN。

## MCP 功能与真实 Agent 结果

| 证据集 | 子断言结果 | 可支持结论 |
|---|---|---|
| [FF0 baseline](evidence/mcp-baseline-evidence.json) | 19 PASS / 0 FAIL | 原工具面、认证边界与sales直接查询功能对照，不是MIP性能基线 |
| [FF0最终不可用臂](evidence/mcp-unavailable-ff0-evidence.json) | 8 PASS / 0 FAIL | 真实FF0且存在10个认证项，search/read直调均被拒绝；完整工具面与原查询黄金保持 |
| [FF1 enabled](evidence/mcp-enabled-evidence.json) | 44 PASS / 0 FAIL | 认证状态/paired ACL/不可见计数、纯文字投影和可选发现路径 |
| [supplement初始快照](evidence/mcp-supplement-initial-evidence.json) | 24 PASS / 1 FAIL | 首次finance query未成交，原输入/字段暴露失败尝试保留 |
| [supplement最终](evidence/mcp-supplement-final-evidence.json) | 25 PASS / 0 FAIL | 正式语义发布后同一finance窄角色查询60成功；中文/同义词/英文检索、域/limit/排序、轻预算、黄金利润率/亏损保留通过 |
| [FF1缺目录](evidence/mcp-unavailable-ff1-missing-evidence.json) / [仅草稿](evidence/mcp-unavailable-ff1-draft-only-evidence.json) | 各7 PASS / 1 FAIL | tools/list隐藏正确、原catalog/source/query均成功，但直接metric_search仍可调用；是合同FAIL，不扩大为数据泄漏 |
| [真实存储故障](evidence/storage-fault-uat.json) | 6 PASS / 1 FAIL | 单文件故障保护与重试通过；跨域move半写FAIL；多域导入partial API回执与字节、恢复重试通过，非页面证明 |
| [revoked / invalid](evidence/mcp-revoked-evidence.json) | 6 PASS / 0 FAIL | initialize、tools/list、tools/call实际均401；FF1文件中名为revoked的身份在此步骤之前尚未撤销，不用此前命名推定已经吊销 |
| [真实query Agent](evidence/claude-query-agent-summary.json) | 最终功能答案对齐黄金值 | 订单1000、销售1459476.0953、利润294190.223、总体利润率0.20157248；保留49条亏损。前期参数修正尝试保留，不以最终答案替代时序/预算证据 |
| [真实broken Agent摘要](evidence/claude-broken-agent-summary.json) / [原始工具对](evidence/claude-agent-tool-evidence.json) | 断链行为 **FAIL** | 原始read回执`broken_link`后，三次失效引用query分别收到explicit_table_required、table_forbidden、未定义量度拒绝；健康对照成功另记。原始工具对与SHA支持行为结论，最终文字不能掩盖 |

黄金值来自隔离 demo-db 的独立只读SQL，见[golden](evidence/mcp-golden-evidence.json)：`SUM(profit)/SUM(sales)=0.20157248`，与行级比率平均 `0.199424388244` 不同；亏损49行、亏损利润合计 `-3534.7158`。合成第二连接/finance数据准备见[数据库夹具](evidence/mcp-db-evidence.json)，原订单数据未因指标夹具而替换。准备阶段同schema连接409、token有效期参数400与runner本地变量错误单独记录于[准备尝试](evidence/mcp-preparation-notes.json)，不改写为产品UAT通过或混入性能样本。

## 巡检性能与实际候选门禁

本轮[事前计划](evidence/perf-plan-metadata.json)冻结每臂20次、10秒超时、nearest-rank `ceil(0.95*N)`、失败/缺失按∞且任一失败阻断PASS；计划中的PREPARED_NOT_RUN是执行前快照。[夹具元数据](evidence/perf-fixture-metadata.json)与[原始JSONL](evidence/perf-samples.jsonl)证明实际载入500指标、2000语义来源。JSONL共106条记录，其中60条`sample`有效，另含20次Compose重启/就绪记录和安装/恢复等边界；重启就绪阶段失败探测不是巡检请求样本，不混入60条的分母，也未隐去。

| 巡检臂 | 尝试 / 有效 / 失败超时 | p95 Server-Timing total | p95 API RTT | 并发合法认证请求p95 RTT | 冻结150ms判断 |
|---|---:|---:|---:|---:|---|
| cold | 20 / 20 / 0 | 847.5ms | 857.419ms | 27.593ms | **FAIL** |
| warm | 20 / 20 / 0 | 63.2ms | 69.729ms | 20.569ms | **PASS** |
| invalidate | 20 / 20 / 0 | 308.5ms | 312.332ms | 6.624ms | **FAIL** |

各臂p95取20条升序第19项，见[摘要](evidence/perf-summary.json)。primary timer是现有Server-Timing `total`（onRequest→onSend，含鉴权/路由），用作巡检计算的保守上界，未声称独立巡检CPU。冷臂每次真实Compose重启Lucy，指进程health-cache冷；OS页缓存/持久compiled-manifest保留，启动后台可能预热共享YAML缓存。失效臂真实修改源overlay内容/mtime，核查checkedAt与精确broken/healthy切换；解除变更恢复500 healthy。eventLoop为真实health接口60秒累计快照前后对照与并发认证请求，不做独立事件循环归因或无阈值PASS。夹具最终恢复原11份指标/17份语义文件并保留摘要。这只是局部scale元数据臂，**不是全局scale、WebUI或MIP PASS**，也不掩盖规范YAML兼容FAIL。

[本轮候选门禁记录](evidence/final-gates-initial.json)对冻结源码运行，临时复用本机依赖后移除node_modules符号链接；工作区仅运行文档lint。

| 本轮检查 | 退出码 / 结果 | 证据与边界 |
|---|---|---|
| typecheck | 0 / PASS | [日志](evidence/gates/frozen-typecheck.log) |
| 七个指标测试文件 / 52 tests | 0 / PASS | [本轮日志](evidence/gates/frozen-metric-tests.log)，实际新执行，不是前轮52例回填；不是Docker前台UAT替代 |
| design-system、terminology、ia-boundary、url-driven-input | 均0 / PASS | [design](evidence/gates/frozen-design-system.log)、[terminology](evidence/gates/frozen-terminology.log)、[IA](evidence/gates/frozen-ia-boundary.log)、[URL](evidence/gates/frozen-url-driven-input.log) |
| button-feedback | 1 / **FAIL** | [日志](evidence/gates/frozen-button-feedback.log)：既有`server/admin/roles.ts:4990` B4，writeAccessYaml结果未检查rolled_back/recovery_required；准确记录仓库门禁失败，不归因于指标新增 |
| copy-surfaces | 初次1（前置缺文档）；复测0 / **PASS** | [初始日志](evidence/gates/frozen-copy-surfaces.log)保留；临时补入固定HEAD的外部cases.md后[复测通过](evidence/gates/frozen-copy-surfaces-recheck.log)，[上下文SHA与清除记录](evidence/copy-surfaces-recheck.json)；不改产品期待 |
| 当前工作区spec-docs / inventory-stage | 均0 / PASS | [spec](evidence/gates/workspace-spec-docs.log)、[阶段镜像](evidence/gates/workspace-inventory-stage.log)；只证明执行当时工作区文档，不扩为运行候选所有合同通过 |

## 仍未收口的边界与清理

- MIP维持[MIP BLOCKED](evidence/mcp-mip-scope.json)：局部巡检不补造CompatConfigProfile、owner packDigest、MCP≥20/Agent≥3或有效性能基线与完整同一时钟里程碑。
- 原生Excel客户端打开/重存因宿主锁屏BLOCKED；CSV模板无可确认下载artifact。资源前台只覆盖已列事实，CSV10MiB正向、伪造声明/实际展开不符及矩阵其余分支不PASS。
- copy-surfaces已按固定HEAD文档前置复测通过；14g零动作禁确认按用例FAIL、Spec口径差异保留，未改期待。
- [Token清理](evidence/token-cleanup.json)：本轮5个合成Token全部失效，逐一initialize401；临时账户、Agent/角色、连接与合成业务数据仅保留在已停止的隔离卷，未删除最后管理员。相同Compose参数执行[down](evidence/compose-down.log)退出0；[检查](evidence/cleanup.json)确认该项目无任何容器残留，专属named volume保留。未对其他项目做生命周期操作。两个测试浏览器页已关闭、临时视口已reset。
- 运行候选或代码如改变，须新冻结/新manifest后重新建立相关证据，不能沿用本快照的通过子项覆盖新候选。

## 候选复核与复现材料

最终[3444个冻结文件复核](evidence/frozen-source-final-check.json)无变更、无新增或缺失，临时依赖符号链接已移除。22个任务覆盖文件相对固定HEAD的[补丁](evidence/candidate-metric-overrides.patch)随报告存档，`git apply`在独立临时HEAD副本实际应用，22个文件逐字节等于冻结候选，见[复现校验](evidence/candidate-patch-reproduction.json)；不包含其他任务脏Proxy改动。原始执行脚本存于`evidence/runners/`，合成100行工作簿/CSV及实际产品下载模板存于`evidence/fixtures/`；资源大文件保留构造脚本与SHA oracle，不重复提交大体积填充文件。脚本中的私有路径只是凭据引用，未保存值；复现需恢复原相对目录并按隔离Compose/身份前置执行，不能直接对共享实例运行故障脚本。

REQ-0240／0241／0242已在Spec、Plan、需求池及测试台登记S4.2实测返工。本轮不修改运行代码或把合同失败转成通过；后续修复须重新冻结候选并按失败项及完整剩余矩阵复验。

最终文档变更后再次执行[Spec lint](evidence/gates/workspace-final-spec-docs.log)与[e2e三台勾连](evidence/gates/workspace-final-e2e-ledger.log)，退出均0。容量黄灯仅提示，不改变本轮真实FAIL判定。
