# Lucy 从定版到客户下载链接

[版本合同 §2](../specs/lucy-20261118-version-axis-naming-spec.md) · [现行操作顺序与审批](lucy-release-train-workflow.md) · [正式 CI](../governance/release-ci.md) · [客户出包 SOP](lucy-customer-image-delivery-sop.md) · [逐批清单](lucy-customer-image-delivery-checklist.md)

## 跨客户端入口

在仓库根目录工作。任何能读文件的 Agent 都可以直接接收下面这句话，替换 X.Y.Z。只有文件阅读能力时给出计划，把无法执行的检查列为未执行。

> 请读取 AGENTS.md 和 docs/runbooks/lucy-release.md，只读预检 Lucy X.Y.Z。对照上一客户实包，报告定版范围、目标提交、受保护审批、两条发布链、L0/L1/L2 建议、阻断和下一步。已有标签先对账，禁止写入。

支持项目 Skill 的客户端可读取 `.agents/skills`、`.claude/skills` 或 `.cursor/skills` 中任一套同名入口。Kimi CLI 支持时可从仓库根执行 `kimi --skills-dir .agents/skills`（本次会话显式选择目录，可能替代默认发现）。无须复制到个人目录。入口只导航，更新时同步三处并跑 `npm run release:plan:test`。这些内部入口不随客户配置 Skill 分发。

只读状态需要 Git、完整历史和标签、项目所用 Node.js。无需安装依赖或登录。下列占位符须换成实值，路径有空格时加引号。使用无 npm 前缀的命令读取纯 JSON。

```text
node scripts/release/release-runner.mjs status X.Y.Z --json
npm run release:status -- X.Y.Z
npm run lint:release-consistency
npm run lint:release-ledger
```

| 本地状态 | 处理 |
|---|---|
| BLOCKED，退出 1 | 停止写入，按检查项补证。切版前或刚打标尚未回填也会阻断。先查远端，不能据此推断没有发布 |
| MANUAL_REVIEW，退出 0 | 本地切版与受保护副本匹配，到人工停止点。须再回读远端和授权 |
| TAG_PARTIAL，退出 0 | 仅完成历史对账，版本与提交匹配但缺标签对象记录，禁止据此放行 |
| TAG_RECORDED，退出 0 | 本地附注标签和台账匹配，跳至第 3 节。snapshot 只代表记录时点，空数组或缺字段按未知，正式链仍可能失败 |
| 参数错误，退出 2 | 核实版本和参数 |

所有状态均无写权限。标签检出仅在本版台账尚未回填时尝试读取包含该提交的本地 origin/main 或 main，ledgerHead 标明来源提交。BLOCKED 下的快照仅供排查。独立客户批次须核对准备记录的提交和批次，勿把客户来源当成产品标签提交。remote 为 not_checked。客户端缺少网络、凭证、历史、runner 或执行权限时，逐项报告未知，禁止推断成功。恢复会话先重读版本、SHA、标签、REV、运行及摘要，核对上次停止点和本次授权。

## 1 定范围与切版

1. 核对远端 main 或已批准的维护线、在途交付互斥、[范围单](../releases/README.md)、[需求池](../backlog/README.md)、Spec、[UAT](../qa/uat/INDEX.md) 和上次客户实包。列出未完成项、延后项和两条升级基线。功能收口、实测、可上线分别报告。
2. 按版本合同先开线并完成产品改动。切版 PR 同步 scope、CHANGELOG、同号说明和预标签台账（commit 为 PENDING），移除预览。保留合法的更高版本待开线计划。切版冻结后如需改代码，先复审撤销切版，再修复验证，重新切版并重新绑定批准。
3. 合入后锁定目标线完整 SHA，核对同 SHA CI、来源、标签及客户批次空闲、原生 linux/amd64 构建器、E2E 和 MIP 调度条件。查远端标签对象及其解引用提交。已存在则对账，冲突或查询失败则停止。

## 2 独立审核与打标停止点

- 从可信检出运行 `node scripts/release/release-admission.mjs digests`。独立审核人对照[正式准入格式](../../scripts/release/release-admission.mjs)核实仓库、接入祖先、允许来源、工作流与检查器摘要、版本、完整提交、formal-release、目标 vX.Y.Z、唯一批准 ID、生效及到期时间、撤销状态。记录审核人、操作人、复核证据与时间。技术复核、代录权限、受保护环境审批分别核实，禁止自批或沿用上批时限。
- 仅获授权的维护者在仓库外保留历史，更新受保护变量 LUCY_RELEASE_APPROVAL_RECORDS 并回读比对。并发变化先停止。完整只读副本放在工作树外、限制为本人可读，禁止粘贴到对话、提交或日志。摘要改变须重审差异。过期、撤销、同提交多条冲突或来源不明先交审核人处理。
- 在干净检出运行以下两项。plan 兼容历史单条记录，status 要求完整受保护文档。两者都不能替代远端正式准入。

```text
npm run release:plan -- X.Y.Z --approval-file "APPROVAL_PATH"
node scripts/release/release-runner.mjs status X.Y.Z --approval-file "APPROVAL_PATH" --json
```

**停止点** 向委托人列明版本、SHA、标签、批次、平台、构建器、推标签自动触发的构建、GHCR 候选及发布级验证、风险和未授权动作。核对当次明示授权后才可创建并推送唯一附注标签。推后回读远端 tag 对象、解引用 SHA 与运行 ID。超时先查远端，禁止强推、移动或删除。产品 Release、客户公开分发、两个仓库各自的 Latest、部署和生产放行逐项核实授权。

## 3 正式链与客户交付

跟踪正式准入、原生构建、候选 digest、真实 E2E、性能及 readiness。按[双通道约定](../roadmap/lucy-20261211-github-releases-dual-channel.md)处理产品 Release。缺 runner 保留 NOT RUN。正式链失败停原批并保留证据。确需独立隔离交付须另批新 REV，独立验收，不继承失败证明。客户集成通过不改变正式链结论。

客户通道先读出包 SOP 和清单。需 Python 3、npm 和相应交付环境。SHA 为锁定提交，REV 为上海日期加未占用修订号，BASE_SHA 取上一实包的产品提交。

```text
npm run delivery -- plan X.Y.Z SHA REV
npm run delivery -- preflight X.Y.Z SHA REV
npm run delivery -- impact X.Y.Z SHA REV --base BASE_SHA
```

按[快速交付](lucy-offline-fast-delivery.md)选择 L0 原批复验、L1 同 SHA 加可信准备 run 换号重封、L2 新 SHA 或无可信候选时新建原生镜像。执行前登记互斥，确认构建和封包权限。只构建一次，核对归档 SHA256、config、平台 manifest 与实际可用的 registry digest。对比两版实包的镜像、大小、内容、配置和迁移，验证两条旧 PVC 升级回退、离线门禁和加密回传。K6 清理后，G7 需从同一已校验归档恢复镜像并核对身份。长稳及其他待验项单列。

## 4 公开、复验与回执

1. 核实 publish 和 latest 各自可用的独立审批人、环境规则及当批授权。审核七件清单和摘要，排除私钥与引导材料。按清单先准备双草稿，再依次公开长归档和短批次。中断先回读，只补同源草稿缺件。同名异物、部分公开异常或 Latest 漂移停止人工处理。
2. 两个入口分别匿名实下载全部七件，核对大小、SHA256、旁车、Chart，原生复验 K6/G7。下载失败仅重验，保留首次失败。Latest 单独获批并复核旧值后仅提升短标签，回读跳转和附件。未提升时照实列出当前指向。
3. 从实际 Release 及附件读取 URL，逐项验证后填写下表，不猜文件名。台账 PR 回填标签对象、提交、运行、失败、摘要、差异、授权和时间，按合同核对结束切版、解除互斥与合入 CI。参考 [0.45.0](../releases/v0.45.0.json) 和 [0.45.1](../releases/v0.45.1.json)。历史批次、授权和结论均不可套用。

| 回执 | 必填内容 |
|---|---|
| 身份与结论 | 产品版本、SHA、tag、REV、平台、正式链运行及结论、集成结论、productionReady、是否部署 |
| 客户入口 | Latest URL、回读时间与前后批次、短标签固定页、长标签归档页 |
| 下载 | 完整包及 SHA256 旁车直链、独立 Helm 及 SHA256 旁车直链 |
| 证据与缺口 | 两入口匿名验证、实包差异、两条升级回滚、台账 PR、失败与未执行项、下个停止点 |
