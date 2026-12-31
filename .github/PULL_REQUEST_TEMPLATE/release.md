## Lucy v<version> 发布记录

按[定版至下载链接](../../docs/runbooks/lucy-release.md)执行。标明本 PR 所处阶段，后续动作附对应 PR 或运行链接。未执行项保留原因。

- 当前阶段、目标线、版本、上一客户批次及两条升级基线
- 切版合入后锁定的产品完整 SHA、附注标签 v<version> 及标签对象
- 客户批次 YYYYMMDD-rN、平台、构建器、制品摘要（如适用）

### 定版与切版

- [ ] 对照 scope、常青池、Spec、UAT 和上一实包，列明范围、BLOCKED 和 NOT RUN
- [ ] 产品改动已合入。切版 PR 同步 scope、CHANGELOG 同号段及由其提取的发布说明，移除预览标记
- [ ] 打标前台账 commit 为 PENDING。保留合法的未来计划
- [ ] 通过 `npm run lint:release-consistency`、`npm run lint:release-ledger` 和 `npm run lint:spec-docs`

### 切版合入后的人工停止点

- [ ] 核实完整 SHA、同提交 CI、远端来源和标签占用、接入祖先、工作流和检查器摘要、独立复核与受保护批准回读
- [ ] 在干净检出用工作树外批准副本完成 `release:plan` 和 `release:status`，报告自动写入范围、调度条件和风险
- [ ] 获得当次明确打标及自动写入授权，确认目标及有效期未变

### 标签与正式链

- [ ] 远端回读附注标签对象及解引用 SHA。失败停原批，禁止移动标签
- [ ] 回填 commit、tagObject、runs 和 gates，列明正式链与 readiness 结果
- [ ] 产品 Release 和 Latest 分列授权。若已发布，回读正文与 CHANGELOG 同号段比对

### 客户交付与回执（独立授权）

- [ ] 按出包清单记录 L0/L1/L2、互斥、制品身份、实包差异、原生验收与升级回退
- [ ] 双入口公开与 Latest 分列授权，分别匿名实下载全部七件并复验
- [ ] 附 Latest 实际指向、短标签固定页、长归档页、完整包和 Helm 及各自 SHA256 直链
- [ ] 记录未执行项、productionReady、是否部署、台账 PR、结束切版及解除互斥证据
