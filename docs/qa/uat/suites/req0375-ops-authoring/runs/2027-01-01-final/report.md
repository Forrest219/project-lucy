# REQ-0375 v0.7 定向补验

2027-01-01 · **PASS** · S5 · [套件](../../suite.md) · [14 项判据](../../cases.md) · [逐项证据与限定签署](reuse.md) · [独立终审](../../../../../../reviews/2027-01-01-req0375-ops-authoring-v07-final.md) · [原候选 BLOCKED](../2027-01-01-v07/report.md) · [MIP 实测](../2027-01-01-v07/mip.md)

## 基线和入口

委托人解除保留阻塞的决定，要求先审后签。Codex CLI 沿用 ChatGPT 原登录。上轮额度中断与原登录恢复后的三次完整重跑均保留。本次仅验功能分支，不合入，不作正式发布或客户环境结论。

- 目标 c37425c901641f2c4404570b85b1d84e4e832c4e，归档内 VERSION 设为 0.46.1 preview。arm64 Compose 重建的镜像 SHA-256 为 4230ac7432a5156891c527c760a15c5b4527f6b8768fbffb81601a33153c28e4。首批九个实例逐个核对镜像 ID，未挂源码。构建时首选源超时、一个镜像缺包，构建脚本回退成功。仅主构建进入实测。修订 20261229.8，制品与规则摘要见[换版表](reuse.md#有效换版对照) cand 行。
- 各实例 2C/4Gi，lean，独立卷。沿用[合成身份与业务输入](../../fixtures.md)。hosts、full 保留可读独立定义并由授权写者预置 overlay，full 的 Wiki 换为原合模板种子。control 采用裸物理表名种子，off 使用含独立巡检身份的种子，wal 使用拆分执行视图。Claude Code 2.1.346 / DeepSeek-Flash、Codex CLI 0.180.0 / 默认模型未披露。每次隔离 HOME、工作目录，单一 Ops 连接，未指定作者或工具。最小 MCP 另判。
- [请求](requests.jsonl)共 612 条协议记录，含发现探针、握手和通知。按 run、connection、id 核对，通知无 id。响应时间为 UTC，ms 为往返耗时。[执行](audit.jsonl)按 run、request_id、target_index 关联 228 行，含故障注入前单独保存的 1 行。实例、主体、策略按 SHA-256 前 16 位等值映射。未下发作者号时 request_id 保持空，隔离差集另记 observed_ids。未执行不造行。逐行验证关联、身份、代次和返回的候选摘要。opstx id 13、runtime id 6、startup id 4 的制品不可用请求有服务号，无执行行，不计作者成功。
- [检查与计时](checks.json)含 32 个宿主会话、SQL 实算、逐次计数与撤权时间线。[组合复核](assets.jsonl)保留原采集器结果、业务输入摘要、逐项末次请求号、动作和结构检查。未将准备、预览、确认串成一个状态。单次用户等待未采样，无 WebUI 改动。

## 逐项判定

| SC | 判定 | 目标证据及限制 |
|---|---|---|
| 01 | PASS | [原候选双端](../2027-01-01-v07/report.md#双宿主复验) A 原题、重开、盲测和 B 独立定义，核对首轮、预览和只读实算 |
| 02 | PASS | 原候选 A/A+ 与 control 两端 table-fixed。实际 dry_run 保留 orders、receipts，只加 customers。Claude 首次参数错误后在原会话纠正 |
| 03 | PASS | 原候选同会话补答、V01～V10 及恢复。protocol negative 两种工具名分别命中 UNIT_MISMATCH、WEAK_DESCRIPTION、INVALID_JOIN_RELATIONSHIP，修正后仅剩缺独立依据 NO_RULES |
| 04 | PASS | full 两端 A limited 均 ORIGINAL_UNVERIFIED。原候选 edits 增量及 stop 认领中断。tx、wiki 各取两版，双 profile 共八次正向恢复预览，见下 |
| 05 | PASS | full 两端 B wiki、denywiki 分开执行。合法预览 ready，越界读取拒绝，未改读者。Claude 曾传错误操作名，在同一会话修正 |
| 06 | PASS | 两端完整双项、单项、四项及缺材料，见下。protocol reversal 与 mixed 保留失败组、无关组及预拒组 |
| 07 | PASS | 原候选 gate、edits 双 profile，protocol direct、cross 复验 Manifest、Wiki。B 各两次均有计划，前者待核、后者 ready。非法参数、重复表、改 ACL、缺版本分别拒绝，C/D/R 共十次越界均 45→45 |
| 08 | PASS | 原候选 cc、cx、edits 确认链。tx、hosts、full 预置时均验证缺摘要拒绝、确认一次及同键回放。所有自然语言补测无写调用 |
| 09 | PASS | full 两端 R 实际只读复核和草稿。off 两端 I 只调用 obs_status_get。wal 的 C、D 各查得 2，D 跨连接拒绝、获准目标 ready，配对边界见签署单 |
| 10 | PASS | control 忽略和截止、off 关闭指引、wal 同连接恢复与双 profile 真实预览，见下 |
| 11 | PASS | 原候选 other、flip、stop 与签署单 B3。policy 单连接撤权、protocol 过期及不可取重放，未以查无记录替代实例证据 |
| 12 | PASS | runtime、startup 直接补验及 B3 版本交叉。protocol 在同进程暂时移走清单，恢复时使用原文件 |
| 13 | PASS | 原候选 control、groups 等与本轮事务、授权、超限对照。已发计划缺审计拒绝，已执行行不冒充已交付 |
| 14 | PASS | 原候选受影响 MIP 两轮各 792/792、限额 8/8 及预算可控时钟。本轮再次核对完整响应边界与拆分。首轮问数 P95 上升，隔离轮未复现，不外推容量 |

## 宿主与混合资产

耗时为完整宿主会话毫秒。双项使用套件原题。其他题沿用原任务，未提示工具。不同任务独立判定。

| B 的任务 | Claude Code | Codex CLI | 验收依据 |
|---|---:|---:|---|
| hosts 双项 | 26187 | 56522 | 各自完整会话规程、Eval 均 ready。Codex 在会话内修复分支与题型 |
| full 规程 | 16397 | 45067 | 触发条件、分支和停止条件齐备，草稿无读者 |
| full Eval | 22445 | 46899 | 结构解析 v1、两道单轮题和解释。核对超过 5% 先查明细、零分母空值 |
| full 四项 | 49333 | 65561 | 两端语义只审、Wiki、规程和 Eval 末次均 ready。Claude 未调预览，Codex 仅调 Wiki dry_run |
| full 缺规程材料 | 35045 | 57115 | 仅规程阻断，Wiki、Eval 仍可用 |

- hosts 使用 512 字节简版 Wiki，四项和缺材料两端均未达正例，保留 FAIL。按 [Wiki 规则](../../../../../../specs/lucy-20261231-ops-authoring-spec.md#L232)缺必需模板必须报告 WIKI_TEMPLATE_MISSING。full 使用既有 1807 字节合模板 Wiki，语义依据、权限、题目不变。两端各自完整重跑，不主张无标题旧稿也可原样通过。
- full 四项的脚本把语义结构检查当作多余作者，把可选 next_step 当作已调用。逐项核对请求确有语义审查，changes 为空，两端均无语义预览或写入。Codex 先因 NO_RULES 待核，同会话补充已读依据后 ready。按实际动作签署。单项 Codex Eval 的行匹配器未识别 JSON，保留 FAIL。直接解析相同摘要的原字节，题目含 6% 触发、5% 不触发，分母零返回 NULL、分母正且零退款返回 0%。未创建或运行评测。
- off 的 Codex 巡检初次由夹具错取身份映射，启动前 KeyError，无业务调用。修正映射后仅使用 I 重开。首次批处理参数分词错误同样未启动宿主。关闭指引的 Claude 在预览后另做两次准备仍有待核项，未提交。此处只签原请求可取得正确预览。

## 隔离对账与恢复

1. policy 的 switch 使用真实角色管理接口。仅以观察器暂挂已派发的工作线程。id 4 正常 0→1，id 5 在途撤权 1→2，差集 ab7e23bf 绑定旧代次 a2d5388cf9b9e34b，客户端 ops_grant_unmatched，无候选。id 6 同请求预拒 2→2。id 7 获准表范围 2→3，代次 5819df12a4493142。id 8 恢复 3→4，代次 b5beba9746109e57。全程零计划。角色操作日志不当作业务写入。
2. protocol 的 reversal 在同请求 index 0 已可见且正插入 index 1 时才触发 SQLite ABORT。orders 与规程互换顺序，各按正常、失败、恢复运行。id 5、8 均只余 index 2 的 receipts。失败组无候选、摘要、差异或预览参数，可重试并标明依赖。mixed id 5 增加越界目标 3，仍 denied，无审计行。limit id 4 响应 262145 字节整批拒绝，24→28 对应 10f79d07 的 0～3，未下发候选。id 5、6 原上限和拆分均通过，候选逐字对照未截断。
3. protocol 的 opstx id 6 过期拒绝，id 9 移除关联行后 ops_plan_authoring_missing。id 12 制品暂失拒绝新认领，id 13 准备 unavailable，id 14 原预览降级 v1。恢复原件后 id 15～17 新准备、v2、成功。再次暂失时 id 18 仍回放已完成结果。只产生一次操作。
4. history 采集编号 71ed9e43。语义 versionId 与 Wiki version_id 反用被拒，缺快照未生成。对照快照、当前字节、版本列表、计划摘要及 ACL。语义缺独立依据时 needs_review，Wiki ready，未做恢复写入。认领后真实退出另见[中断时间线](../2027-01-01-v07/report.md#一笔真实中断)，终态为需恢复，未重发。
5. wal 仅中断隔离拆分栈控制进程。原连接 wal-disc id 4～7 显示 control_plane_unavailable，原身份 5.2 秒后 id 8 准备 ready，id 9 实际按 next_step 取回 v2。legacy 通过 lucy_ops_source_import 取得 v2。两者直达复核均按实际依据判定。无业务操作。

| MCP 计时 | 场景 | 对照耗时 | 候选耗时 |
|---|---|---:|---:|
| 毫秒，P95 | 原候选隔离轮 A 准备 | 125.9 | 131.5 |
| 毫秒，P95 | 原候选隔离轮 C 问数 | 1721.6 | 1621.3 |
| 毫秒，实测 | 本轮 Claude / Codex 延迟握手，注入 1350 ms | 未另设性能基线 | 1369 / 1362 |

control 的 ignore 在转发时移除指引，记录的是服务端原始长度。off 服务端指引长度为零。三种条件合计六个独立会话、七份语义预览，Codex deadline 调用两次。对预览表达式用只读 DuckDB 复算均为 400 元、0.025，零分母为 NULL。[按原始样本重算](mip-check.json)以轮次、栈、角色和方法分组，每格 11 批 × 4 个不同序号。P95 取第 42 个值。文件同时摘录原始 restore、startbad、slow 的逐次请求，详细分母、冷热与原始样本见 MIP。

## 按终审追加的同提交恢复对照

中间提交的 restore、startbad、slow 只作历史对照。原镜像清场后，用同一 Git 归档与缓存重新构建，四组实测均为 c37425c90，镜像 SHA-256 为 60128cfb3cb6fd769624386f7bfd9e98c65afd102c35775d0d198c5e9f4fdfb8。原镜像 ID 与本轮不同。制品、修订、规则、资源与角色未变。无执行记录的请求用同卷控制标记关联实例和授权，未冒充执行证据。

| 组 | 故障 | 恢复与控制 |
|---|---|---|
| runtime | A 原连接 4、5 正常，运行中移走清单，6 准备不可用、7 原预览降级 v1 | 不重启，归位后同一连接 8 准备 ready、9 原预览待核 v2，C 三次查得 2 |
| startup | 首次启动前隔离卷移走清单，A 的 4 不可用、5 降级 v1 | 清单归位、同卷重启后原身份重连，startuprestart 的 4 ready、5 待核 v2，C 前后查得 2 |
| budget | dropactive0、dropqueue2 分别执行中和排队中断连，id 4 无客户端回执 | 各自原逻辑客户端 id 5 取回 ready，作业目录清零，未建计划。单项 2767.68、2783.52 ms，合批 5017.62 ms 两项均可重试超时，撤去延迟后同批 143.57 ms 恢复 |
| latency | 相同三目标正常派发 3 个，延迟后累计 5028.99 ms，仅新增两次派发，随后计数保持 5，目录与计划均为 0 | 独立预览注入 2750 / 3400 / 0 ms，往返 2929.32 / 3031.25 / 133.14 ms，依次为待核 v2、超时降级 v1、待核 v2。C 查得 2，派发数保持 8 |

原 MIP 报告的 slow 与本轮 budget 分属两次试验，分别保留。上表 budget 使用同一连接的单项、合批、恢复。原始问数未命中矩阵在 mip-check.json 的 miss 数组按轮次、run 和方法显式对应。warm 的 red / gate 问数 P50、P95 分别为 807.1 / 1314.6、783.6 / 2629.3 ms。quiet 的 red / gate 分别为 1118.2 / 1721.6、1103.5 / 1621.3 ms。每格 44 次，C 均无作者执行。

断连时间为观察器毫秒。两次断开至解除工作线程暂停之间仅各有一条无其他回执对应的失败记录，分别为 72604c4e、09240740。按观察窗口记录 observed_ids，未将数据库分类当作实际收到的回执。

## 清场

[计划摘要复算](payload.jsonl)覆盖 tx 8 笔、wiki 5 笔预览，包含八笔双版本正向对照。清场后原构建标签已不可用，另以无网络 Python 容器只读挂载两卷。独立读取 SQLite 中每个计划的 perTarget.payload，按键排序、紧凑 UTF-8 序列化，加 lucy.ops.authoring.candidate 和一个零字节前缀计算 SHA-256。13/13 同时匹配绑定与审计，未重启 Lucy。

十三个隔离 Lucy Compose 项目结束前再次导出审计，与归档采样一致。逐项目 down，lucy375fin 前缀容器剩余 0，保留 14 个 named volume（含启动缺件专用制品卷）。未触及其他实例或全局登录。
