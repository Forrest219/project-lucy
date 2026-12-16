# REQ-0257 — 夹具、执行交接与元数据 oracle

关联：[suite](suite.md) · [cases](cases.md) · [Spec](../../../../specs/lucy-20261212-question-cost-capture-foundation-spec.md)。v1.0；精确必做R0＋01–13，保留原十项及四修。状态：**BLOCKED**；2026-12-16 已在隔离 Docker lean 执行，跑次见 [runs/2026-12-16-cursor-qcf-v043.md](runs/2026-12-16-cursor-qcf-v043.md)，必做臂未齐。

## 最低充分档与安全落点

默认 **lean**，小批量合成元数据足以证明边界、事务、重试与归属；不默认 seed 万表／百万审计行。档位唯一口径为 [scale-baseline §0](../../scale-baseline.md#0-环境档位选型leanscale)。优先复用本机 Docker named volume 的独立副本，不清共享卷。单实例／单进程，不扩成分布式一致性合同。

执行环境须显式 `docker compose -p <独立项目> -f deploy/compose/<文件>.yml`，核对独立 WebUI／MCP 端口、数据库／审计可写卷、实例标识与 owner；一次性命令用 `run --rm`。会话结束 `down` 保留卷，只有明确弃用专属数据才清卷。凭据由本机私有文件／环境注入；manifest 仅留标签或引用，不打印秘密。

## 三阶段清单，禁止循环依赖

1. **prepare 输入**：`prepare-manifest.json` 在 build／seed 前冻结，只含执行者已知的源码、授权、隔离目标、配置、基线来源、fixture／oracle 版本与计划用例集合；不要求未来镜像、seed、oracle或结果摘要。check prepare 只验证准备所需项。
2. **resolved 运行输入**：build／seed／独立 oracle 后生成 `run-manifest.resolved.json`，引用 prepare 的 SHA-256，加入实际镜像 digest、运行时环境指纹、fixture／expected 摘要及实际就绪工具版本。其后不可变；正式 runner 只接 resolved。
3. **执行输出**：追加 `evidence-index.jsonl`、每 case 元数据证据与最终 `result.json`，引用 resolved／expected 摘要；不把结果写回输入 manifest。重跑新建 runId，不能用候选输出反填 oracle。

| resolved 必填项 | 要求 |
|---|---|
| runId／profile／resultSlot | 唯一 runId；`v043`；`QCF-v043` |
| caseSet／caseSetDigest | QCF-R0、QCF-01–13精确全集，v1.0及规范化摘要；不以通配符略过子项 |
| candidate／baseline | 实际源码 SHA／dirty 状态／patch 摘要、镜像 digest、KTX 版本；局部开销基线须同机同资源同形，不用产品版本号代替镜像身份 |
| environment | compose 文件与解析摘要、项目、端口／URL、instance、实际卷／内容根、资源与时区；与运行时核对一致 |
| authorization／owner | 本次执行人与有效窗口、运行开发／测试基建的已有授权引用；缺失如实标注，不从套件登记推导授权 |
| fixture／oracle | 生成器与金样版本、metadata-only fixture 摘要、独立 expected 摘要、写入／清理 ID 清单；不含请求原文或结果值 |
| scopes／producers | 真实 verified scope 标签、未知项目身份、confirmed／candidate／unassigned 关联与白名单 producer；秘密只存私有引用 |
| tooling／faults | 已交付可执行路径／摘要、根测试登记、typed writer／受控时钟／事务及 end-close-safety 故障点、撤销与恢复方式；不存在的工具记未就绪 |

## 专属夹具与独立金样

| 组 | 最低输入与独立期望 | 覆盖 |
|---|---|---|
| B | 内存多字节向量、掩码前后差异、question／followUp、canonical／截断两侧、已接受／未接受请求包；三路观察点各自独立的长度期望 | 01／02 |
| F | 成功、拒绝、预算停止、early return、stream故障；原审计事务中断、成本元数据异常；每臂后普通合法查询恢复 | 02／09 |
| A | 动作账本预先列 operation／attempt／parent／retryOf；真正重试、重复投影重放、嵌套及0／1／16／17个attempt | 03／07 |
| C | 同进程可控单调钟，重叠100／40ms与嵌套父子，墙钟调整；同源originMono及firstEndMono／boundary first-wins三序列；真实handler_response_end_return／connection_close／safety_settle，end后observation／auditMeta／recordAudit及异步gate延迟，旧trace参照 | 04 |
| I | 两实例／项目／principal、同身份双会话／并发问询、未知项目、候选与无关联；tools_call／content_read（resources/read、prompts/get）／protocol／other／unknown；eval_mark与probe形态双条件正反组合、缺ingressKind的legacy、预算续档 | 05／07／10 |
| M | typed内部白名单producer，工厂qcfm1完整key／captureAnchorMs／ctx绑定；同key多revision重放／冲突／stale／replace／并发，六类nullable token、schema包含关系、非法值、无producer；live inquiry而access未落可confirmed，仅operation／candidate／无父规范为unassigned且不升级；anchor365天／PK已删expired、既有confirmed父失活expired_parent | 06／07／10 |
| G | 分source／派生cohortRef／可信问询的有效10／20／30＋missing、真实0与全missing；父／attempt分层；0／100／101组含NULL／BINARY近似键与前100组expected；Lucy access_log.ts／model finished_at对observed时间的反向入窗组合、revision后新snapshot；自由cohort／cursor拒绝、2秒超时；2／1025条MAX_SAFE同组溢出金样 | 07 |
| L | 旧schema副本、旧行NULL、ledger重建duration0的missing／reconstructed；工厂captureAnchorMs与key绑定的364／365／366天所有model及父问询清理，operation仅引用；超过1000行、迟到写／中断续跑，PK已删过期拒重生与保留窗内最多unassigned；保留卷重启 | 02／07／08 |
| P | baseline／candidate同形lean各300调用，冻结采样边界、资源、顺序、局部同步计时与≤8192B／16项上限 | 09 |
| N | 合成敏感canary、低权限与伪造context；既有权限／routes／tools／导航差集参照；只归档扫描metadata | 01／10 |
| E | 两稳定Agent／凭据轮换、多实例／项目同名、准入可得／未知generation；actor governed_identity与client_declared／header_observed正反来源，可信／缺失app／purpose映射及版本；事件A后改名／角色热更再B，历史快照与合法MCP成交expected | 11／13 |
| R | 八种typed资产kind、完整namespace正反例；真实metric／route／template解析与requested／source_map_reverse，requested仅安全ID及query／问句／SQL／URL负控；identity hash非内容版本、Skill fileVersion优先／producer fallback、Wiki key/version重排缺失；七action与固定stage／provenance；1call×3assets、重复source／roles乘积；0／1／16／17 refs与known／unknown分母、目录库存负控 | 12／13 |
| J | attempt＋refs共享8192B、128B namespace／512B key／128B version／1536B ref边界；独立优先级与保留／淘汰tuple、固定骨架失败降null；runtime／build／config可信版本与boot／cohortRef区分；admission v1→实际revalidation v2→auditMeta v3，固定五种groupBy／100共同复合组、model source invalid_group_source、asset成本null not_applicable、365天historyCoverage原因金样 | 12／13 |

UTF-8 primitive 金样：生成器只在内存按 `U+0041 U+4E2D U+1F642 U+000A` 构造，手算 `1+3+4+1=9` bytes。金样文件只保存 sampleId、码点类别／版本、expectedBytes=9，不保存文本值；不得拿这个9B直接冒充完整 JSON／请求包字节量。实际三路 JSON／包的 oracle 在进入 SUT 前按冻结编码／掩码边界独立计长，只保存长度与步骤摘要，不调用被测 cost collector、聚合器或从其返回复制期望。

数值溢出金样只使用合成元数据：MAX_SAFE=9007199254740991，2与1025为安全整数乘数；精确数学sum分别以十进制字符串 `18014398509481982`、`9232379236109515775` 保存，期望为numeric_overflow整读unavailable／数值全null。不能在生成器中先用JS浮点求sum，不能伪称真实传输了同样巨大的载荷；可用独立任意精度整数复核金样，不能复用被测SQL聚合函数作oracle。

元数据金样可保存人工构造的数字、稳定ID和分类，不保存业务原文、参数值、SQL、结果行／单元格、凭据或模型正文。实际返回一致性在内存比对后仅写 pass／差异计数。必要的样本摘要须只覆盖受控元数据，不能把低熵秘密的 hash 当作脱敏替身。

## 待交付执行器与已有入口

已有根入口 `npm run test:root-contracts` 由 `scripts/gates/root-test-registry.json` 决定执行集合。开发应先把确定性编码／聚合／revision／schema／迁移回归登记到实际适用入口；本次不新增测试代码、registry 项或宣称现有测试已覆盖 QCF。

若需独立真实进程编排，待交付 `scripts/uat/qcf-fixtures.mjs` 与 `scripts/uat/qcf-suite-runner.mjs`：前者提供 check／seed／oracle／cleanup，check 明确 `--phase prepare|resolved`；后者冻结以下接口。当前这些名称是交付要求，不表示文件已经存在或命令已经运行。

```text
node scripts/uat/qcf-suite-runner.mjs --profile v043 --manifest <run-manifest.resolved.json> --expected <expected.metadata.json> --case all --strict --out <run-dir>
```

`all`精确覆盖QCF-R0、QCF-01–13；未知／重复case、缺must、坏摘要、未就绪工具退出2。退出0仅表示所选必做全PASS；任一FAIL退出1；BLOCKED／SKIPPED／NOT RUN或证据不全退出2。子集命令须带selectedCaseSet并标partial，不能给QCF-v043全套PASS。输入／输出路径不可覆盖，清理仅操作manifest已核对的隔离前缀与清单，禁止默认共享demo为写目标。

## 最小输出与回收

每 case 保存环境／候选／expected引用、动作ID、source／cohort／关联置信分类、已观察／缺失字段及原因、时间边界、整数计数与独立算式、判定及恢复证明。`result.json` 必须有 profile、resultSlot、resolvedManifestSha256、expectedSha256、caseSetDigest、精确必做结果、NOT RUN／BLOCKED原因与证据索引；不输出价格／费用／p95／完整用户墙钟或虚构模型token。

故障臂结束先撤销故障并确认合法纯MCP成交，再按创建清单清理专属种子／临时身份，环境 `down` 保留卷；遗留项逐项登记owner。临时过程输出放仓库 `inbox/`，需要正式归档的metadata-only证据再放本套件 `runs/`。未执行就保持 NOT RUN，不生成空跑次占位或修改旧43文件交接快照。
