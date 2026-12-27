# 配置助手与恢复第二轮集成复核

2026-12-27，上海时间。本文接续[第一轮](2026-12-27-ops-s5-integration.md)。阶段以各 Spec 头部为准，测试结果以测试台对应跑次为准。历史失败仍按当次环境保留。

## 候选和分工

四项助手联合候选 `5e129ce0a93486d14e55972d1c9602eacf276430`，本地镜像 `sha256:3f7b947adcb767d30c91d6f5a20741da2d02d400eab3a7172c8ed45c909fff9a`。以相同 SQLite lean 单体文件权威、默认管理策略、独立所有者和按范围获授的助手为共同基线。按场景另建专属卷和临时身份。以各自的原始凭据和相同问题做前后对照，不共用管理身份。授权、语义发布、知识和凭据分别验收，各自写入的回执和终态独立核对。单独覆盖的分离进程路径不扩展其他三项适用范围。

委托人裁定[调用名](2026-12-27-ops-alias-decision.md)。旧提案未进入主干。初次代号冻结检查拒绝四个新增旧名，后续按裁定改成中性别名。未增加冻结清单。运行时证据按候选分开，校验报告不是可消费维护包，受理不是发布成功，签发不是接收或首问成功。

## 可复现操作

核对镜像 ID 和提交后，在仓库根分别执行。各前台脚本串行使用登录桌面。真实故障注入仅限隔离项目。每项结束保卷下线。

```sh
export LUCY_SQLITE_DEMO_IMAGE=project-lucy:ops-s5-unified
export CASP_IMAGE="$LUCY_SQLITE_DEMO_IMAGE" CAA_IMAGE="$LUCY_SQLITE_DEMO_IMAGE"
export CAA_REVISION=5e129ce0a93486d14e55972d1c9602eacf276430
bash scripts/uat/req0251/run.sh publish
bash scripts/uat/req0175/isolated.sh
bash scripts/uat/req0177/run.sh
```

服务复核按 [G31 服务记录](../qa/uat/suites/ops-config-assistant-semantic-publish/runs/2026-12-27-mcp/report.md)的 11 个模式逐个执行，替换成本候选的镜像与源码。全部 11 项通过。[逐次结果](../qa/uat/suites/ops-config-assistant-semantic-publish/runs/2026-12-27-owner/neutral-service.json)中查询窗口返回语义执行未就绪及下一步指引，无关表仍可查，按服务端冷却提示重试原发布后核对原题。

## 验证与历史失败

- 原候选的索引重试不能结清原批，曾退回 S4.2。重试按原操作核对 release 和失败的 attempt，复核授权、范围、文件摘要。另建批索引不能代替原发布的完成证明。
- 凭据恢复未决期间，旧候选允许概念写入。新增共用拦截，并在落盘前重新核对。保留[故障及复验](../qa/uat/suites/ops-config-assistant-credentials/runs/2026-12-27-credentials-wal/report.md)。
- 代号检查、手册回归 14 项、WebUI TypeScript 检查通过。候选本机 28 个文件首次 388/390，发布工作台首例 5 秒超时，下一例读取返回 409。相同代码和时限单独重跑该文件 6/6。未将首轮计作全绿，未归因远程 CI。
- 首次新版发布前台在角色保存时等候 9 秒未取得响应。当时原题和 East 对照均成功，未取得发布结果。收尾两次吊销请求均为 503。并发时另一个隔离实例有服务停滞，未据此断言唯一原因。

## 集成与放行边界

[PR #262](https://github.com/Forrest219/project-lucy/pull/262) 为 Draft，远端仍是 `eec9f245a`。依据[两轮 CI 复盘](2026-12-27-pr262-ci-followup.md)暂停推送、重跑和合入。当前本机联合候选包含 8baf8e9ab。另在独立工作树预演对齐 eb00bfe3b。语义发布冲突保留维护包只读依赖、建批者与受托者复核、字段暴露台账隔离和旧路径快照拒绝。预演与上述镜像分开取证。无客户部署、导航调整、版本发布或线上切流。

## 清理核验

初次前台发布失败项目 lucy-s5-du2-179835072114032 在原卷、同镜像、独立本地端口恢复。通过项目与镜像 ID 检查后，用原所有者仅吊销上述两枚合成凭据。full_du、east_du 各自 DELETE 200，按用户读回 GET 200，均无原标签。已保卷 down。

## 单体四项复核

| 合同 | 复核 |
|---|---|
| [0175 Wiki](../qa/uat/suites/ops-config-assistant-wiki-content/runs/2026-12-27-unified/report.md) | 17/17，首写前后业务问数及无关问题一致，写失败和读回失败分别留证。 |
| [0176 语义发布](../qa/uat/suites/ops-config-assistant-semantic-publish/runs/2026-12-27-owner/report.md) | 相同镜像新项目原脚本复试，12 个前台采样，授权、交接、撤委托与原题复问通过。6 笔 600 到 1200，East 3 笔 300 到 600。撤权后原消费者仍可查询。 |
| [0177 角色及行策略](../qa/uat/suites/ops-config-assistant-access-governance/runs/2026-12-27-lean/report.md) | 105 项检查通过，收窄及恢复后原人同题分别为 3 笔 300 及 6 笔 600。 |
| [0178 凭据](../qa/uat/suites/ops-config-assistant-credentials/runs/2026-12-27-credentials-final/report.md) | 8 轮通过，含 34 次前台操作。按接收人独立首问、吊销后既有和新会话拒绝核验。保留脚本首次解析错误和服务停滞记录。 |

独立预演提交 `d95e8fcf2` 通过 7 个文件 33 项及类型检查，覆盖字段暴露、批次交接、发布与终态、隐藏文件及镜像失败。此提交未用于上述 Docker 实测。

## REQ-0182 终审

按 [Program Spec](../specs/lucy-20261203-ops-full-config-assistant-program-spec.md) 的四项交集判为 S5。四行测试台均为 PASS，分别回链同一产品 SHA 和镜像。已核对 Wiki 17 个执行单元、发布前台与 11 种服务模式、角色和行策略 105 项、凭据 8 轮结果。全程使用隔离测试实例，不复用历史候选的通过结果，不另设第五个 UAT。

本结论适用于相同单体策略基线、独立授予的业务治理权限和可核验的本机接收端。Wiki 初始授权由所有者接口准备。语义发布需要合法维护包和指定批次交接。凭据私交不能保证时在签发前停止。操作人仍按各域分别预演、确认和查回结果。没有跨域原子提交或对任意企业接收端的承诺。分离权限库写入仅认可凭据报告列出的路径。备份恢复及整合 PR 性能门禁独立判定。

## REQ-0174 仍为 S3

- [在线冻结](../qa/uat/suites/instance-consistent-backup-recovery/runs/2026-12-27-online/report.md)覆盖两个已登记入口。持写锁、长读阻止 WAL 排空、源文件或归档等长改写都会拒签。释放后允许合法操作。尚不能证明 KTX、独立维护进程、工作线程及其他直接文件写者均已停写，最后一次校验后的竞争窗口仍在。分离进程在线捕获保持拒绝。
- [进程中断](../qa/uat/suites/instance-consistent-backup-recovery/runs/2026-12-27-interruption/report.md)覆盖四个退出位置。同任务查回完成点，源端新增撤权后旧回执降为隔离。
- [分离权限库接手](../qa/uat/suites/instance-consistent-backup-recovery/runs/2026-12-27-wal/report.md)先后发现恢复库日志模式冲突、重复撤权导致清退回滚。第三轮在原镜像上分别挂载离线恢复及目标写入修复，通过停机捕获、接管、重签、复问和重启复核。前两轮未完成全部凭据清退，合成数据卷保留隔离，不得重启提供服务。
- 本地集成提交 `c4f704626` 已纳入主干 `eb00bfe3b`、上述演练和修复。修正了重读时丢失缺基线状态与测试类型问题，4 个文件 97 项、TypeScript 检查通过。联合助手候选和 WAL 挂载演练均不替代此提交的整镜像验收。

完整 IR-01 缺证，整套 IR-01 至 IR-08 正式验收仍为 NOT RUN。必须先逐一确认写者清单、冻结及释放，以最终候选补齐整套验收和关联性能检查。保留[原始局部比对](../qa/uat/suites/instance-consistent-backup-recovery/runs/2026-12-27-partial/report.md)。

## 性能与整合 PR 不放行

[同候选双轨记录](../qa/uat/suites/mcp-inquiry-performance/runs/2026-12-27-ops-unified/report.md)保留首轮，未重试。固定 MCP 中 220 次合法查询、120 次预期拒绝全部符合真值。未知关联拒绝场景配对的合法查询 P95 为 5000.086 ms，超过 5000 ms，事件循环最大延迟为 3181.38 ms，超过 1000 ms。Claude Code 15 段对话共 33 轮，30 轮自动判对，2 轮利润率按展示精度复核正确但保留原判，1 轮超时。两轮退货追问超过 120 秒，Agent 窗口事件循环最大延迟为 3865.051 ms。两路均 FAIL。

129 条错误已与审计匹配。未能确认停顿的唯一根因。服务侧需按初始化、查询、无在途请求的停顿分别定位，消费侧需检查字段发现及错误重试。不能用补证、四舍五入或功能通过替代性能通过。本批没有新 Kimi 跑次。

本地集成已含 `eb00bfe3b`，并在 `adf9ad2a2` 补正会话历史映射指引。保留[四组调用名裁定和回归](2026-12-27-ops-alias-decision.md)。[草稿 PR 262](https://github.com/Forrest219/project-lucy/pull/262) 仍为 `eec9f245a`。按[两轮 CI 复盘](2026-12-27-pr262-ci-followup.md)，暂停远端推送、重跑及合并。上表四项功能判定绑定联合候选，未外推至后续集成提交，未批准上线。
