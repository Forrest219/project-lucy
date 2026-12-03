# REQ-0181：作者工具包扩展兼容与源码契约持续验证

| 元数据 | 内容 |
|---|---|
| 文档类型 | 常青需求池单条正文；不是功能 Spec，不构成开发授权 |
| 稳定 ID | REQ-0181 |
| 旧草稿撞号 | 曾误用 `REQ-0173-authoring-skills-extended-compatibility`；2026-12-03 Batch 0／TB-N1 改号。正式池 `REQ-0173`＝运行路径去重，不变 |
| 类型 | 需求 |
| 优先级 | P2（建议，不入既有核心分母） |
| 阶段 | S1；尚未开立独立 Spec |
| 目标版本 | — |
| 来源 | REQ-0180 v0.1 对抗审查：收缩单条合同，保留退出分母工作的独立跟踪 |
| 授权边界 | 草稿跟踪；未终稿确权、未获开发授权，不能借 REQ-0180 Wave A 的收口标记本条完成。本条**未入活跃池主表** |

## 范围与来源编号

| REQ-0180 原编号 | 本条后续需求 |
|---|---|
| SC-04／CAS-04 | maintenance-roundtrip 往返、只读内容和陈旧基线处理；project-content 布局落盘另行设计 |
| SC-11／CAS-11 | 历史客户包和定制迁移；至少一份真实客户包的只读清单、版本／摘要及工程布局证据作为开工前置；原包不入公共仓库 |
| SC-12／CAS-12 | 真实实现契约变化自动触发；源文件＋符号锚点到样例／检查的映射；不能用修改输入夹具代替真实源码变化 |
| SC-13／CAS-13 | 多个最佳实践及首次使用者独立复现，含旧资产维护案例 |
| SC-14／CAS-14 | 首期 Claude Code／单个 Lucy 候选以外的宿主与版本兼容认证 |

## 后继设计必须关闭的证据

- 历史客户的工程根 skills、复制 AGENTS／CLAUDE、手册所称缺失脚本和 lucy-semantic-layer 等真实布局逐项比对；没有实物不得写平滑升级 PASS。
- 源码映射至少含 `wiki.ts` 的 commitWikiUpload／previewWikiUpload、`proxy/context-acl.ts` 的 authorizeContext、`skills/loader.ts` 的 parseSkillMarkdown、`semantic-assets.ts` 的上传分类分支、`paths.ts` 的 resolveContentPaths；实际符号以开 Spec 时源码复核为准。
- 检测测试须在隔离源码副本改变被映射函数，证明源变化能调度对应失败样例；单纯 file hash、fixture 或版本号变化不构成成功证据。
- 按依赖拆独立 Spec／Plan 和测试台，冻结每条分母；当前测试台 not_registered，不主张任何执行或兼容结果。

## 关联

- [常青需求池](../README.md)
- [REQ-0180](REQ-0180-customer-authoring-skills.md) · [Wave A Spec](../../specs/lucy-20261203-customer-authoring-skills-spec.md)
- 原编号保留在 [CAS 文档](../../qa/uat/suites/customer-authoring-skills/cases.md) 作为来源追踪，不能借此视为本条已注册独立 UAT。
