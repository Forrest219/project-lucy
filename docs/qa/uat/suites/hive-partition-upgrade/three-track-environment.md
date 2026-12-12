# 0.42 三线优化：UAT 环境工程交付

本页承接[已提交基线](runs/2026-12-12-v042-three-batch/report.md)及[三层失败分析](../../../../reviews/2026-12-12-v042-failure-causes-and-actions.md)。本阶段是准备资产和工程验证，不是新增运行 UAT PASS，不修改原47题／20检查的技术结论或发布处分。

本轮现值：17 目标中 **15 项有准确结构依据（13 当前只读＋2 历史客户 DDL），2 项 unknown**；独立 owned lean Docker 栈已实际物化 **35,892 行＝ORC 11 来源／35,850 行＋native 3 来源／36 行＋text 1 来源／6 行**。四来源固定视图已物理 qualified，尚未应用／发布到 Lucy／MCP。统一镜像升级、原 47＋20、新 SC 和真实 Skill 消费没有新运行通过，原发布门禁仍 FAIL，无例外审批。最终结构只读重验、版本摘要和清理状态见[本轮报告](../../../../reviews/2026-12-12-h42-optimization-round2.md)。

首轮历史不抹除：当时只完成 14 项结构依据／3 unknown、离线 35,880 行，未启栈，结构 collector 尚未实现，固定视图未物化。以下按本轮进展更新现值，早期回执、初败和恢复过程仍独立保留。

## 已交付

持久入口：[scripts/uat/hezhou-042](../../../../../scripts/uat/hezhou-042/README.md)。

| 交付 | 作用 | 本阶段状态 |
|---|---|---|
| prepare.mjs | 17 来源身份／原默认库／日期／结构合同；按来源优先级合并当前与历史证据 | 15 项有结构依据，finance／marketingapi 两项 unknown；prepared-v3 另纠正 native RANGE 键，不覆盖旧计划 |
| generate-fixtures.py | 原日期非空／重复／NULL、限额和宽列的纯合成文件；真实 PK 不因原过滤值循环而重复 | 已生成 15 来源／35,892 行；没有客户业务行，未知结构不猜测 |
| materialize-plan.mjs | 离线 ownership／哈希／路径与受控步骤检查 | 该入口仍 DRY_RUN_ONLY；实际 apply 已分工具实现，不把旧 dry-run 当写入 |
| materialize-local.mjs | 独立 project-scoped 卷／owner、默认库实际存在、ORC 上传／分区注册、有界全行真值 | 11 ORC 来源／35,850 行实际 VERIFIED；原 hive.dw／hive_jd.app 不改为源 schema |
| materialize-native.mjs | 私有准确 DDL／键／分区专项复核、独立端点与空或 owned 目标、幂等读回 | 三 native 来源共 36 行实际读回；Doris DUPLICATE KEY 不当 PK，历史 MySQL 依据仍标历史 |
| materialize-text.mjs | 当前 LazySimpleSerDe／SOH／LF、6 行绑定文件、同文件独立 STRING-id 诊断表 | LOCAL_READER_QUALIFIED；两表完整多重集／NULL／位置／字节／运行身份实测。未补 NULL 属性，诊断表不进入启用源 |
| fixed-views.mjs | 四来源 snapshot／export／HMS 位置／reader 权限／完整多重集及实际产品 helper probe | PHYSICAL_VIEWS_QUALIFIED：四来源／八分区／35,730 行；Lucy 配置候选未应用／发布，六任务 MCP 仍未验 |
| local-structure.mjs | 当前容器／镜像／启动代／挂载与实际端口绑定，SHOW CREATE／DESCRIBE 只读列／类型／NULL／分区键对账 | 已实现并接入前检；最终 15 来源只读结果见本轮报告，2 unknown 不变 verified |
| preflight.mjs | 候选真实端口与 image ID、Doris/HDFS、发布执行代、fresh 逐源结构和 MCP canary | 必填 --structure-bindings；新镜像完整前检未跑。输入合同与实际证明分列，不能靠手填或历史 JSON 放行 |
| protocol.mjs | unsupported/中文拒绝/DATE/精确numeric/可选carrier/完整多重集/取全终态累计 | 确定性回归通过，不把驱动措辞当产品根因 |

固定读取四来源分别是主DAU（单日／双日／NULL三任务）、词云、内页库存和视频库存。新profile主表是6001＋6003行；原ORC控制的1706／3411／205／14／8458／15254及其旧跑次不覆写，新数据需先用旧候选／原语义重建可比C0。

15 个有物理依据的目标中，13 个来自当前只读结构，admin_vip 和 tblu 是明确披露的历史客户 DDL。finance／marketingapi 不因已有推断列就算精确类型通过。本轮没有将语义草稿改写为真实物理事实，也没有代业务 Owner 确认七份语义候选。

受控入口参数和 review／apply 分工见[工具 README](../../../../../scripts/uat/hezhou-042/README.md)。ORC、native、text、fixed-view 各自新 review／ledger，先核代码／配置／资产摘要再执行；代码或拓扑恢复只能受限 rebind 到新 ledger，记录 prior SHA／原因、清空运行结论并重新读取，不覆写旧初败。

## 现场一手结构素材

复用已有合法凭据获取方法，只在内存使用；没有调用旧全题脚本或写入分支。9030一次8秒TCP超时，8030当前可达。当前13个Doris/Hive目标SHOW CREATE成功，取得列数9／8／15／11／15／35／36／16／35／16／16／8／19及分区键／ORC或text格式；仅保存高层结构和DDL哈希，不保存原DDL、客户行或凭据。

客户 SELECT VERSION() 返回 5.7.99 是兼容接口字符串，不当作真实 Doris 引擎版本。四个原 MySQL 目标没有借 Doris 的其他对象作为证明；新增 admin_vip 历史 DDL 后，仅 finance／marketingapi 仍缺准确结构。

当前 text DDL 的 line.delim 是 LF，历史材料为空串；本轮只按当前值加载。6 行文件覆盖一个 NULL token、一个重复行、48 个非 NULL 字符串单元格，STRING-id 探针排除了无效 BIGINT 转换歧义；没有空串或字面 NULL 的运行数据，客户 effective 默认 NULL／客户文件同构仍未证。

generic 结构采集已实现受限 MySQL 8.4 整数显示宽度等价与本批 doris-main/internal 简单 RANGE 键识别；保留原始类型，并不抹掉 signedness／精度差异。**generic 不证明 411 个分区声明／边界、存储键或快照资格**；这些必须看 native 专项材料，不能从 partitionKeys=['dt'] 外推。

初版采集器对错误响应data为字符串的解析问题保留，随后修正并补齐结构；它不是产品查询失败。统一现场素材由根整合者保存在本次三线一手证据目录；原始暂存见 `inbox/20261212-v042-three-track-preparation/remote-structure*.json`。

## 统一镜像与完整 UAT 前仍要做什么

1. 补 finance／marketingapi 两项准确物理依据及其本地夹具；unknown 仍 BLOCKED，不能改 verified 或减少 17 目标分母。发布例外只能由委托人逐项审批。
2. 冻结统一候选的代码、镜像、配置、角色、数据及 Skill 摘要；用 `local-structure.mjs --manifest --bindings --project --out` 取得 fresh 结构回执，`preflight.mjs --structure-bindings` 重做当代核验。保存 JSON／历史版本对象不能伪造当前进程内证明。
3. 四个固定视图虽物理 qualified，canonical config 与 metadata connection 候选仍要正式导入／发布读回，再以原身份完成 API-04／05／07／13／19／20；不能把物理 helper probe 改记为六任务 MCP PASS。
4. 语义 Owner 的业务 grain／NULL／可加性／权限确认独立进行；不把全列 grain 当 PK，不把生成文件、lint 或物理资格当客户已确认。
5. 先 Day-0 四失败族，再原 47＋20 与新增 SC／Skill 消费；列权限、隐藏排序列、类型、响应丢失、文件／发布变化和权限收窄仍需运行验收。两级分区合法预览与暂不支持取全分别判断。
6. DQC 另核扫描字节、文件／分区数、冷暖缓存、并发和资源窗口。35,892 行 lean 功能夹具不证明历史 Timeout 修复；先固定新数据建立 C0，再分别比较规范语义、Skill 和新镜像。

## Compose 生命周期与恢复

本轮采用独立 `lucy-h42-site-v2` 项目及 hyphen 网络名，五个 named volume 均 project-scoped；旧 ORC／用户基线不作可写挂载。首次 HMS 反向 DNS 含自动网络名 underscore 的 URI 失败、HDFS 启动 255、text 指纹因 Docker Mounts 无序枚举误判等初败独立留证。HDFS 单服务诊断未重格式化，恢复原块且 healthy；原 255 确因因旧日志未保留仍 unknown，不能以此重灌。Mounts 排序修正保留全部实质身份字段，重读后才获本地 text 资格。

本轮实际发现，普通 down 即使退出 0 仍会留下 native-mysql profile 服务。结束须启用所有 profiles，并另按 project label 确认零容器：

```sh
docker compose -p lucy-h42-site-v2 \
  -f deploy/compose/docker-compose.hezhou-042-site-v2.yml \
  --profile '*' down --remove-orphans
docker ps -aq --filter label=com.docker.compose.project=lucy-h42-site-v2
```

保留 hdfs-data／metastore／fe-meta／be-data／mysql-data 五卷，不默认 down -v。若使用 host-tune，恢复保存的原始内核值，再核零容器；专属 probe 亦按其独立项目清理。本轮最终已核两个 owned 项目零容器、五卷保留、内核恢复 262144，原 demo 两容器健康及 API 200，见[清理回执](../../../../reviews/evidence/2026-12-12-h42-optimization-round2/cleanup-verification.json)；不表示页面或新候选 UAT 通过。仅资源失败不重灌。未满足项仍为 BLOCKED／FAIL，不由本准备阶段自动豁免。

## 交叉CR修正

首轮 UCR01–07 已补安全关闭，20/20 是当时的确定性工程结果，不作本轮总数。新增 collector／ORC／native／text／fixed-view 定向工程与实际物理证据见本轮报告。即使工程和物理资格通过，仍不取消两项未知结构、正式发布／执行代、Owner 确认、六取全任务、原 47＋20 和代表性 DQC 的独立验收。
