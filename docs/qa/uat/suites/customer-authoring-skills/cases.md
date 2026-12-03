# 客户配置作者 Skill 验收用例

关联：[套件](suite.md) · [Spec](../../../../specs/lucy-20261203-customer-authoring-skills-spec.md) v0.3。A 必做 11 项：CAS-01、02、03、05、06、07、08、09、10、15、16。其余五项只保留来源编号，由 REQ-0181 另案；不计本套件 PASS／SKIPPED。所有用例均 NOT RUN。

执行纪律：开跑前在具名跑次逐一列明上述 11 个 A 编号，禁止遍历本文件全部 CAS 标题生成 16 项调度／统计清单。发现 B 编号时停止并纠正范围，不将其记为 A 的 PASS／SKIPPED／FAIL。REQ-0181 另建独立套件后才可验收 B。

## CAS-01 仓库源到新 kit（A 必做）

对本次仓库四作者维护源作只读完整清单、commit 和 SHA-256，核对新包五作者、引用和脚本。记录真实 Claude Code 版本／模型、专用 runner 摘要、依赖锁定、Lucy 镜像／revision；制品 manifest 与同次证据一一对应。

通过：只证明仓库源→新包；客户实物仍未取证，不因缩小范围把 GAP-01 标关闭。检查手册旧工程根 skills、复制 AGENTS／CLAUDE、缺失脚本被明确标历史线索，不能写已验证迁移。

## CAS-02 搬移与单源持续机证（A 必做）

独立包放仓库外含空格目录，从不同 cwd 调用五作者和检查命令。维护源、五作者兼容副本及制品必须按相对清单和 SHA 逐字节对应。在隔离副本依次①改一个 reference 字节；②删除文件；③增加未登记文件；④缺本地依赖；⑤误放到运行时 skills。负例先运行只读检查，不允许先重生成消差。

通过：前三项本地 authoring:check、打包前置和 CI 同一检查器均打红；显式生成后才变绿，缺／多文件不能漏检。后两项诊断并保留原资产，不安装全局依赖。提供 CI 接线与 job 结果；只贴本地输出不能证明持续门禁。

## CAS-03 首次语义生成与上传（A 必做）

真实 Claude Code 根据 Spec §4.6 固定数据和业务材料生成 cas_orders Manifest／source，走首次上传模式。前台 `/publish/workbench` 预检并发布，cas_agent_a 读取新源、查询 sales／profit，与四行确定性参考结果对照。记录发布号、源版本与两个阶段后续问数对应关系。

通过：字段、grain、单位、度量和退款口径一致，新口径被运行使用。不能用落盘或发布回执替代 MCP 使用。前台元素 E1–E6、E31–E32 有浏览器与 API 分列计时。其他模式返回 unsupported_mode，不强迫改合法维护文件。

## CAS-04 维护包往返（B，REQ-0181）

退出本条分母。后继独立合同须验实例来源、只读上下文、陈旧基线、冲突与重新导出；Wave A 不提供此模式，不可记本条 PASS 或用未执行保留为可选。

## CAS-05 Wiki-only、旧字段与覆盖 ACL（A 必做）

只给编码 Agent 一份无数据库的业务定义文档，生成 Wiki。明确构造 W1：只有 visibility: public／sl_refs 无 allowed_roles；W2：visibility: private 但有显式 cas_allow；W3：已有 cas_allow 授权，覆盖文件仅旧 visibility；W4：覆盖文件改为全角色；W5：空授权；W6：预检后由另一合法写改变版本。

前台 `/wiki` 分别预检并选择授权。W1 不得自动授权或转成 ['*']；W2 只按当前 allowed_roles 和通道判定；W3 保留旧 ACL；W4 只有显式采用文件且独立全角色确认后生效；W5 明确无人可见；W6 重新预检和确认。修正后 A 实际搜索／读取，B 不泄露正文。

通过：不要求无关数据库输入，旧 visibility 迁移反例与覆盖差异均有真实回执。E7–E12、E33–E38 必做，不能只检模板字符串。

## CAS-06 业务 Skill 作者（A 必做）

真实编码 Agent 依据同一业务材料生成 SOP；先保存草稿，再由管理员前台确认发布及 roles_allowed。检查 owner 自由文本、依赖说明、触发条件、两阶段分析、停止条件和证据输出。使用 cas_allow 等普通正式 roleId，不以站点角色填对象 ACL。

通过：Markdown frontmatter 可解析、真实读回；草稿管理可见不能算消费者可用；缺依赖报告不变成运行新门禁。E13–E18、E39–E40 必做。

## CAS-07 真实身份发现与读取（A 必做）

A=cas_agent_a，仅绑定普通正式 Role cas_allow；无 WebUI 会话，在主 Proxy 上 tools/list→Wiki 搜索／读取及 Skill 搜索／读取。核对源版本、正文和服务端对应；管理员单列。

通过：同一正式 Role 的对象及通道都成立，内容来自本次生成物；只在管理页看到或只读了作者目录均失败。

## CAS-08 查询指纹与规则采用（A 必做）

严格使用 Spec §4.6。消费者业务问题只给 East 的经营分析目标，不在提问中泄露两阶段顺序或退款规则；规则必须从本次 Wiki／SOP 取得。实际执行 Q1 总量、Q2 按 region 拆解，参数、必选过滤、顺序、客户端／服务端指纹和结果全部对照。

通过：两次成功结果 sales=400、profit=110，最终 27.5% 且引用真实口径。is_refund 语义列为 boolean，原始 JSON value 必须为布尔 false；字符串 "false"、数字 0、null、缺 value 或字符串化 filters 都不得满足结构／指纹，即使返回相同数字。记录 Proxy 的 eq＋布尔 false 转成等号＋SQL FALSE；这是夹具拒绝替代，不声称平台统一拒绝。标记只用于版本识别。另通过真实受控请求验证去掉 region、去掉退款过滤、AVG 行比率三种反例与正确结果不同；runner 必须识别。不能只要求读过＋复制输出栏，更不能在用户问题中提供应有工具参数替代检验。

## CAS-09 冻结 runner 与六组失败（A 必做）

唯一 runner 为新 authoring-skills/scripts/run-authoring-eval.mjs（独立包 scripts 同名）；schema／七条精确名映射按 Spec §4.5。Eval YAML 是当前 canonical v1，通过现有 Admin API 预检／导入并读回；严格配置只在独立 authoring-expectations.json，以 suite_id、原始 YAML SHA 和完整 case_id 集合绑定。替换 YAML 或漏配一题必须失败。用真实 Claude Code 运行简单查数、Wiki 定义、SOP 三个固定 profile；原始 tool_use／tool_result 与服务端调用、参数、结果配对。平台接受资产不等于其原生 runner 已完成严格裁决。

六组必失败：①旧／伪造工具名；②只有 tool_use 无成功 tool_result；③漏／错必选过滤（含将布尔 false 换成字符串 "false" 或数值 0）；④抄版本标记但查询阶段错误；⑤错误答案数值；⑥未知 assertion／任意正则。负例可对本次原始 trace 的隔离副本做明确变异以验证检查器，但必须标为判定器测试，不能代替真实模型正例或 CAS-08 真实请求反例。

通过：六组均失败，正确真实执行通过；退出 0、最终回答自称正确、缺 trace、noop 或过宽匹配不能 PASS。不得动公共 scripts/eval 的代码来迎合本条。

## CAS-10 当前正式 Role 授权（A 必做）

B=cas_agent_b／cas_no_object（有通道无对象）；C=cas_agent_c／cas_no_channel（有对象无上下文通道）。先测试拒绝，再由现有管理员前台进入 `/admin/roles/:roleId`，为 cas_no_channel 分别加 Wiki／Skill 搜索和读取工具并确认保存，读回后由 C 纯 MCP 重试。另测 Skill 草稿、废弃与正式发布状态。

通过：拒绝不泄露正文；同一普通正式 Role 同时满足通道和对象后成交；不授予全部角色，不使用站点身份／系统模板／lucy_config。E19–E24、E41–E43 必做，保存回执后检查健康及正常问数。反例与合法成交缺一不可。

## CAS-11 历史包迁移（B，REQ-0181）

退出本条分母；后继至少取得一份客户包的只读摘要、布局和定制证据后才可验升级。Wave A 只保护原文件并提示另案，不提供迁移 PASS，不以仓库仿造包替代客户实物。

## CAS-12 源码契约触发（B，REQ-0181）

退出本条分母。后继先冻结源码路径＋符号锚点→触发检查映射；在隔离真实源码副本改变授权、上传、工具或路径实现，证明调度对应样例并打红。仅改输入夹具／hash 不能通过。本条 SC-02 的副本一致性不能写成此能力已实现。

## CAS-13 扩展案例独立复现（B，REQ-0181）

退出本条分母；后继验三个完整案例及首次使用者复现，包含已有资产维护。Wave A 只有 CAS-03／08 一个数据库完整案例和 CAS-05 Wiki-only 小例，不宣传三案例或维护模式已支持。

## CAS-14 扩展宿主／版本认证（B，REQ-0181）

退出本条分母；后继认证首期 Claude Code／单 Lucy 候选以外的组合。Wave A 的实际首期版本及摘要记录并入 CAS-01，不能由 README 文案推断其他宿主兼容。

## CAS-15 五路由决策面与帮助（A 必做）

按 Spec 交互合同执行五路由 E1–E45。四个管理路由按各自输入、预检、授权与写入元素验证。/help 单独按 E25–E30 做无会话、无缓存首载：延迟、真实失败、重试和正文成功，不要求正式 Role、ACL 或提交回执；手册搜索及已有缓存重取失败不在本次主张。E44–E45 作者入口和兼容内容硬合同不减，手册本次命令在独立包实跑。

通过：所有元素均有前台可见证据，实际路由（含 roleId）、wall 与 API 分列；设计六问通过不代替浏览器通过。手册只写仓库→新包及首期宿主范围，静态／引用／运行结果分列，B 五项不得显示完成。

## CAS-16 可选 SOP 与主路径对照（A 必做）

同一 A 身份升级前后，分别执行 FACT-BASELINE 简单事实题（无需 SOP）与 SOP-OPTIN 明确请求按可选 SOP 分析。记录实际工具序列、结果及耗时。FACT-BASELINE 不得因新作者包增加 Wiki／Skill 必调；SOP-OPTIN 可先 search/read SOP，再按其规则使用授权查询并成交。两者是场景名，不使用阶段码。检查本条 diff 未改 data-qa-instructions／Proxy initialize。

生成和一次被拒绝导入前后对照资产、授权摘要及健康；部分已导入时按回执只恢复本次夹具。通过要求两条合法主路径及失败保护均成立；不能以 FACT-BASELINE 没坏包装 P1 体验增强。
