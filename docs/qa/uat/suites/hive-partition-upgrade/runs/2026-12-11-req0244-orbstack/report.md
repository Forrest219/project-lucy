# REQ-0244｜OrbStack ORC 明细与取全验收

**PASS（本机功能合同 SC-01–08）**。委托人批准的步骤1–4已完成，可进入正式镜像产出流程。此结论覆盖本次合成夹具、纯MCP与下述候选；正式amd64制品门禁、全局UAT-MIP和客户升级不在本跑次的通过声明内。

| 项目 | 实测 |
|---|---|
| 套件 | UAT-SUITE-HIVE-PARTITION-UPGRADE；REQ-0244；2026-12-11 |
| 环境 | OrbStack Docker lean，原生linux/arm64；Doris FE/BE实际2.0.14，Hive4 HMS/HS2，HDFS真实ORC |
| 基线 | Git 640bf8f52893f293c6dcef72255123067310edf6；旧镜像 project-lucy:0.41.0-pre-release-640bf8f5 |
| 候选 | project-lucy:uat-hezhou-orc-v3；sha256:63b5f064ea16084741731edaab9c0fd9272c4e498ffcbc9dd9a904d15ebc2192 |
| 构建 | 仓库Dockerfile原生构建；dirty源码以逐文件摘要绑定；非/app绑定或容器内热补丁；7个运行代码文件与宿主逐字节一致 |
| 数据来源 | lucy-scale-init/targets/orbstack-hezhou-orc-detail；11张ORC合成表＋Parquet正控；20题映射七张历史来源，另补两级分区历史形态 |
| 黄金依据 | 独立Doris SELECT实际行数组；对比行数、列数/顺序、分区、NULL、重复次数与完整多重集 |
| 身份 | 专用interactive/integration/denied/scoped；不借clientName改变服务端身份 |
| 验收面 | 真实纯MCP；授权/语义发布用真实受保护API；没有WebUI页面变更或浏览器通过声明 |
| 版本及指纹 | [实际候选绑定](evidence/candidate-binding-v3.json) · [源码摘要](evidence/source-fingerprint.json) · [构建元数据](evidence/build-metadata-v3.json) |

## 三类差距及本次修正

**产品能力**：旧Lucy在正确发布、数据源健康后仍用GROUP BY适配明细，实测Doris1706×9、Lucy1705×9，完全重复行被合并。新增严格验证的普通单物理源原始行执行路径；复杂语义保持完整规划器。ORC固定只读视图增加行值序号分页，不伪造业务唯一键。相同整行允许交换序号，但重复次数不变。[旧产品红证](evidence/old-raw-duplicate-red.json)

**语义与生效配置**：旧克隆的全局发布状态虽为proven，新来源未被覆盖，原请求1×9报definition_or_generation_unavailable。用正式重索引恢复后该来源具备规划证明；不能把“全局proven”当每张新表已发布。真实4/3字段粒度、0/1/29个未请求度量及描述性物理列覆盖均保留。授权与字段变更分别通过正式角色/语义发布API验证运行态。[发布红证](evidence/old-state-probe-01.json) · [来源覆盖](evidence/old-source-authority.json) · [恢复](evidence/old-recover-02.json)

**数据源与夹具**：原有Parquet唯一键健康夹具不足以证伪ORC、重复键、NULL、两级分区和超过万行交付。新增持久初始化/检查/升级/边界驱动；HMS、ORC文件、只读导出及Doris实际数据均校验。合成数据匹配目标结构和分布，不宣称恢复客户真实行或精确客户DDL类型。[22个活动/固定表检查](evidence/fixture-check-final-v3.json)

本机1×9红证属于同族发布覆盖缺失复现，不能唯一归因客户此前FE的内部触发原因。现场旧候选FAIL保持独立，未被此本机PASS覆盖。

## 行列数黄金

| 场景 | Doris完整范围（行×列） | Lucy预览（行×列） | 取全 | 结果 |
|---|---|---|---|---|
| API-01 | 1706×9 | 1×9 | — | PASS |
| API-02 | 1706×9 | 100×9 | — | PASS |
| API-03 | 1706×9 | 1000×9 | — | PASS |
| API-04 | 1706×9 | 1706×9 | 1706×9 / complete | PASS |
| API-05 | 3411×9 | 3411×9 | 3411×9 / complete | PASS |
| API-06 | 1706×3 | 10×3 | — | PASS |
| API-07 | 205×9 | 205×9 | 205×9 / complete | PASS |
| API-08 | 0×9 | 0×9 | — | PASS |
| API-09 | 8458×16 | 100×16 | — | PASS |
| API-10 | 8458×16 | 2000×16 | — | PASS |
| API-11 | 15254×16 | 100×16 | — | PASS |
| API-12 | 15254×16 | 2000×16 | — | PASS |
| API-13 | 14×8 | 14×8 | 14×8 / complete | PASS |
| API-14 | 240×4 | 100×4 | — | PASS |
| API-15 | 240×35 | 10×35 | — | PASS |
| API-16 | 240×36 | 10×36 | — | PASS |
| API-17（聚合对照） | 1705×9 | 1705×9 | — | PASS |
| API-18（聚合对照） | 3409×9 | 3409×9 | — | PASS |
| API-19 | 8458×16 | 8458×16 | 8458×16 / complete | PASS |
| API-20 | 15254×16 | 10000×16 | 15254×16 / complete | PASS |

API-17/18仅显式聚合对照，不计明细成功。API-20预览10000×16受integration围栏约束，只有续取15254×16并complete才算取完。预览无指定排序时按行多重集子集及真实限额检查，不虚构与Doris任意前N行相同。

[最终20题＋六类取全回执](evidence/new-golden-final-v3.json) · [逐题执行日志](evidence/new-golden-final-v3.log)

| Spec验收 | 本次实际观察 | 证据 |
|---|---|---|
| SC-01 | Day-0先行：1×9、1000×9、10×3、205×9 NULL、0×9成功空集。最终20题另含100行。主测取全保留1条/双日2条完全重复记录。 | [Day-0](evidence/new-day0-v3.json) · 最终黄金 |
| SC-02 | 20/20场景全部通过；35/36列、保留字、窄投影、两日范围和聚合对照均实读。 | 最终黄金 |
| SC-03 | 六类1706×9、3411×9、205×9、14×8、8458×16、15254×16全部complete；行列及完整多重集匹配；重放同一批。 | 最终黄金 |
| SC-04 | interactive1000/integration10000，伪造clientName不提升；rowCap请求/生效值/身份/截断披露与实际数组一致；无权拒绝；行策略子集与Doris一致；Parquet正控。 | [身份与披露](evidence/boundary-caps-disclosure-v3.json) · [字段权限](evidence/boundary-fields-generation-v3.json) |
| SC-05 | 缺来源配置、错格式、非唯一keyset拒绝但普通预览可用；文件/发布代变化停止；正式授权收窄后拒绝，其他合法来源可查，恢复后可取完；取消/并发重放/跨身份/重启续取实际执行。 | [配置与取消](evidence/boundary-controls-v3.json) · [文件变化](evidence/boundary-view-change-v3.json) · [发布变化](evidence/boundary-fields-generation-v3.json) · [授权收窄](evidence/boundary-revocation-v3-api.json) · [并发与跨身份](evidence/boundary-replay-v3.json) · [重启](evidence/boundary-restart-v3.json) |
| SC-06 | 35/36列及4/3字段真实粒度形态；29度量两级分区分别36×8/17×8预览，取全明确unsupported；128KiB×72行缩为63+9，9MiB单行row_too_wide且窄投影仍可查；Decimal/DATE/微秒时间17×5完整匹配。 | 最终黄金 · [两级分区](evidence/boundary-two-level-v3.json) · [宽行与类型](evidence/boundary-controls-v3.json) |
| SC-07 | 同卷升级前后账户/配置/私有凭据及任务逻辑摘要相同；旧镜像已取Parquet1000，候选续取706，总1706多重集一致；最终22表幂等check通过，down保留5卷并恢复内核。 | [升级前](evidence/state-before-image-upgrade.json) · [升级后](evidence/state-after-image-upgrade.json) · [旧首批](evidence/old-parquet-upgrade-start-02.json) · [升级续取](evidence/new-parquet-upgrade-resume.json) · [环境清理](evidence/cleanup-final.json) |
| SC-08 | 仓库Dockerfile可构建候选，实际运行7文件匹配；同镜像完成上述全部验收；角色API在无长跑占锁的写窗移除/增加工具并保存读回，合法查询仍可用；本机页时/伴随预览实测。 | [候选](evidence/candidate-binding-v3.json) · [实际配置检查器](evidence/operator-preflight-v3.json) · [授权保存](evidence/boundary-auth-write-v3-02.json) · [计时](evidence/boundary-timing-v3.json) |

## 时延与工程检查

独立1行预览5次，中位1615.68ms、最大1785.14ms；伴随大结果取全5次，中位1843.84ms、最大1917.77ms，均无功能错误。伴随的15254×16首批2342.55ms、完整32431.68ms。只是本机功能计时，没有以小样本建立SLA或规模性能基线；全局UAT-MIP继续属于0.41发布门禁，本跑次不借REQ-0236的mip exempt宣称规模闸通过。

相关Vitest13文件89项通过，TypeScript检查通过。[单测日志](evidence/unit-regression-v3.log)。日志存在MaxListenersExceededWarning，未造成测试失败，本次不据此主张长稳内存已验证。文档/状态/测试台/三台勾连及差异检查另见engineering-checks.txt。

## 保留的失败与测试方法修正

- 初次夹具把物理列重复声明为overlay columns，重索引内部失败（外层HTTP200不能当成功）。改为合法column_overrides后重索引成功。[原失败](evidence/old-recover-01.json)
- 初次组合18明细＋六取全通过，两聚合因相对file:路径失败。改绝对路径并重索引仍未刷新上游连接对象；实际Compose重启后最终20题通过。两次失败回执均保留：[第一轮](evidence/new-golden-v3.json) · [路径修改未重建进程](evidence/new-golden-v3-absolute.json)。此为夹具配置与执行进程缓存问题，不能删掉聚合对照以制造全绿。
- 最初直接编辑legacy access.yaml/曝光文件不足以证明运行快照改变；修正为正式API保存/发布并核对实际拒绝与合法对照。不能把无效注入当作产品绕权漏洞，亦不能以修改文件就宣称已测权限变化。可复现驱动已采用正式入口。
- 本机先误用amd64仿真BE，进程退出139；改用同版本官方原生arm64后Alive并完成真实扫描。无KTX源码修改、无重灌、无取消权限守卫来绕过。

## 复现与产出镜像边界

持久target：`/Users/forrest/Nutstore Files/WIP@坚果云/lucy-scale-init/targets/orbstack-hezhou-orc-detail`。README包含生成/check、隔离克隆、配置、发布、旧任务升级、黄金/边界驱动及down命令；[产品配置说明](../../../../../../runbooks/frozen-detail-config.md)解释格式/分页模式、资格与实际验证。

本批四步出口：红测与保状态→普通明细恢复→ORC稳定取全→20题/边界组合验收，均完成。运行代码、单测、Compose入口、产品配置说明及状态勾连均可评审。候选为本机arm64验收镜像；正式客户镜像仍须从确定源码按既有标准构建linux/amd64，执行G1–G4与适用发布门禁，再形成私有附件完整的交付包。没有生成客户部署包，也没有执行客户升级。未验证FLOAT/DOUBLE/二进制/复杂类型或两级分区取全，不宣称支持。

环境已通过Compose down清理全部专用容器和网络，保留5个named volume，vm.max_map_count恢复262144；原Lucy/MySQL仍运行。客户真实黄金和历史文件继续留在WIP，仓库仅保存合成结果与摘要。

已登记[错题本](../../../../../../lessons/2026-12-11-detail-grouping-and-healthy-fixture-blindspot.md)。持久target最终源码摘要见[fixture-source-final](evidence/fixture-source-final.json)。
