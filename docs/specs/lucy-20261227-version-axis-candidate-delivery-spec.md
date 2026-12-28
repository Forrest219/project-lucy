# 版本轴候选号、晋级与交付追溯 Spec

| 元数据 | 内容 |
|---|---|
| 文档类型 / 版本 | Spec / v0.1，2026-12-27 |
| 台账号 | REQ-0332 · [需求正文](../backlog/entries/REQ-0332-version-axis-candidate-delivery.md) · [Plan](../plans/lucy-20261227-version-axis-candidate-delivery-plan.md) |
| 来源 | 自 [REQ-030-072](../backlog/entries/REQ-030-072-version-axis-naming.md)（P1-51）第二阶段拆出。一期合同见 [版本轴 Spec](lucy-20261118-version-axis-naming-spec.md) |
| 目标版本 | —（暂缓开发） |
| 阶段 | S1 |
| 状态 | S1｜v0.1 草案。委托人批准拆分并暂缓开发。终稿未确权，未获开发授权。UAT NOT RUN |
| 决策来源 | 2026-12-27 委托人冻结原第二阶段并批准拆到本条，暂不做开发落地。入池与开立 Spec 不等于终稿确权，也不等于开发授权 |
| 验收登记 | [UAT-SUITE-REQ0332-VERSION-AXIS-CANDIDATE](../qa/uat/suites/req0332-version-axis-candidate/suite.md)，NOT RUN |
| 夹具档 | lean。重启后按 [scale-baseline §0](../qa/uat/scale-baseline.md#0-环境档位选型leanscale) 选最低充分档，默认复用已有卷 |

## 版本沿革

2026-11-18 的 v0.1 至 v0.3 将产品号、候选号、构建修订与对外交付主键分开，已选定候选用 `rc.N`、交付用 `lucy-k8s-integration-YYYYMMDD-rN`、禁止人工给镜像候选起号。完整历史设计与 SC-01–13 见[当时 Spec](https://github.com/Forrest219/project-lucy/blob/eb00bfe3b262aa063791fc5d0e478f2e08c71203/docs/specs/lucy-20261118-version-axis-naming-spec.md)。

2026-12-27 一期机制与 `0.45.0` 开线已合入主干，由 REQ-030-072 独立跟踪。同日委托人冻结原第二阶段。本文件承接该冻结范围，标暂缓开发，不启动设计修订或开发落地。

## 闭口层级

- 层级：功能合同
- 本条承诺：候选镜像由流水线按产品号分配单调 `rc.N`，正式晋级绑定实际制品摘要，交付主键可双向反查，私有化分叉可定位来源。
- 本条出口：重启并完成开发授权后，SC-01 至 SC-13 逐项取证。当前暂缓，出口不启动。
- 不在本条出口：一期开线与 Preview 安装、GitHub 手工预览标签、真实标签推送、Latest、客户现场部署、整库发布回归。
- 上线关系：本条收口不表示可上线。

## 1. 现行边界

一期现行事实以 [REQ-030-072 Spec](lucy-20261118-version-axis-naming-spec.md) 为准。本条不改那些接口。

| 事实 | 现值 |
|---|---|
| 日常安装 | `displayVersion` 为 `X.Y.Z Preview`，`candidateVersion` 固定 null |
| 候选实现 | 仓库无 `CANDIDATE_VERSION`、无 `docs/releases/candidates/`、无交付仓 `DELIVERY_INDEX` |
| GitHub 预览 | 委托人手工选 `vX.Y.Z-rc.N`，与本条镜像分配器不是同一个 N |
| 授权 | 暂缓开发。禁止据此改运行代码 |

## 2. 保留范围（草案，未确权）

沿用 v0.3 的 SC-01–08（候选命名、隔离、序关系和修订）、SC-09–11（交付双向反查、用途放行、历史追溯卡）、SC-12（自动分配）、SC-13（私有化分叉）。以下细节冻结在草案，解冻前不进入独立设计。

- 候选专用流水线按产品号自动分配单调 `rc.N`，与日常 Preview 分开。定义并发锁、幂等重试、失败占号和恢复。不得以手工 GitHub 预览号代替镜像分配器。
- 正式状态须有与实际部署 digest、版本和提交绑定的可验证晋级记录。复用已验收镜像，无需重建。离线、凭据缺失或摘要不符不能宣称正式版。晋级、客户可用和 Latest 分别判定。
- 交付主键自动分配，保留源码台账与交付索引、manifest 双向指针、制品摘要类型、包校验值、取代链、用途和回滚。私有分叉按可达对象给出共同祖先和差异，不可达时仅报告可证明的来源。历史包不重打、不移动标签。
- 若设 Preview 和 Latest 指针，按通道分别串行，在全套依赖、制品、证据齐备后持锁重读并条件更新。按产品数字元组与候选号数值比较（10 大于 9）。同号同摘要幂等，同号异摘要、读取失败、过期写入均停止。迟到的旧构建只保留历史，回退另行批准。正式选定较早候选时按实际获准摘要验证，不要求它恰好是最后一次预览，也不跨通道自动推进。

## 核心流程（伪代码）

下列步骤只保留历史设计顺序，供重启时复核。当前不得按此实现。

```text
allocate(product, digest):
    require authorized_candidate_pipeline()
    require digest_bound_to_clean_source(product, digest)
    n = next_monotonic_rc(product)          # 失败占号，不复用
    write candidate(product, n, digest)
    return f"{product}-rc.{n}"

promote(candidate, digest):
    require matching_digest_and_commit(candidate, digest)
    require promotion_record_outside_untrusted_ref()
    mark_formal_without_rebuild(digest)

deliver(batch):
    id = allocate_delivery_key(batch)       # lucy-k8s-integration-YYYYMMDD-rN
    write bidirectional_pointers(source_ledger, delivery_index, manifest)
    refuse_if_retag_or_missing_digest()

fork_locate(private_objects):
    if reachable_common_ancestor: return ancestor_and_diff
    else: return only_provable_origin
```

## 3. 验收标准（草案）

| 编号 | 必须可复现的判据 |
|---|---|
| SC-01 | 候选名只来自流水线分配的 `X.Y.Z-rc.N`，人工起号被拒绝 |
| SC-02 | 同一产品号下 `rc.N` 单调，失败占号不回收给另一次构建 |
| SC-03 | 日常 Preview 安装不分配候选号，`candidateVersion` 仍为 null |
| SC-04 | GitHub 手工预览号与镜像候选号互不沿用、互不反推 |
| SC-05 | 并发分配不产生同号异摘要 |
| SC-06 | 幂等重试复用已成功的同号同摘要，不另起新号 |
| SC-07 | 候选与正式、Preview 通道隔离，错误通道不能晋级 |
| SC-08 | 修订与摘要绑定，换摘要必须新候选或明确拒绝 |
| SC-09 | 交付主键可从源码台账反查到制品，也可从交付索引回到源码提交 |
| SC-10 | 用途放行与晋级、Latest 分别判定，缺一不可互相代替 |
| SC-11 | 历史包只读追溯，不重打、不移动已发标签 |
| SC-12 | 分配器在锁、重试和恢复后仍保持单调与可审计 |
| SC-13 | 私有化分叉在对象可达时给出共同祖先和差异，不可达时只报告可证明来源 |

验收步骤待重启后写入[用例](../qa/uat/suites/req0332-version-axis-candidate/cases.md)。当前全部 NOT RUN。

## 受影响画像

依据[四画像](../governance/user-personas.md)。本条暂缓，现行体验不变。下表记录若重启后的预期方向，不作为已交付主张。

| 画像 | 原体验 | 目标体验 | 判定 | 依据 | 补偿 |
|---|---|---|---|---|---|
| P1 问数方 | 纯 MCP 问数不依赖候选号 | 问数路径保持不变 | ＝ | 本条不改问询执行 | — |
| P2 治理方 | 不分配镜像候选 | 仍不在治理页起号 | ＝ | 候选由流水线分配 | — |
| P3 运维方 | 只有 Preview 与手工预览标签 | 可按摘要晋级并反查交付 | ↑（重启后） | SC-09、SC-10 | 暂缓期间继续用一期 Preview 与手工预览 |
| P4 管理层 | 预览与正式容易混淆 | 晋级记录可核对正式来源 | ↑（重启后） | SC-10、SC-11 | 未晋级不得写成正式放行 |

## Terminology Compliance

This feature follows [webui/docs/00-product-terminology-standard.md](../../webui/docs/00-product-terminology-standard.md).

New terms: 无。候选号、交付主键待重启确权后再登记。Preview、阶段未记录、版本信息不一致仍归一期 Spec。

## 交互合同豁免

- 原因：本条暂缓开发，不改变用户可见 WebUI 表面。
- 不改变：版本页、导航、路由、页头动作和用户可见文案。一期版本页合同仍由 REQ-030-072 承担。
