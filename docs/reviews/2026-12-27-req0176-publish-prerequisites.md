# REQ-0176 语义发布前置复验与技术裁决

2026-12-27 · 基线 `bf299b1806599266ed6b9ac8b3737ee68a1aab0c` · [Spec §3](../specs/lucy-20261203-ops-config-assistant-semantic-publish-spec.md#3-开发前置normative) · [实施计划](../plans/lucy-20261203-ops-config-assistant-semantic-publish-plan.md) · [脱敏实测记录](2026-12-27-req0176-publish-evidence.json)

**技术裁决：继续关闭发布 MCP 入口。** 已有管理员建立和消费真实维护包的路径。G31 已实施的底层发布窗口在本次双表成功、终态审计失败两条路径上均得到直接证据。D8 独立交接、完整影响集确认、W-B 来源归因和消费端放行仍无充分依据。保留 S3 授权及正式 UAT **NOT RUN**，本记录不回填 VOPS、V01–V22 或 CASP。本次仅新增测试及依赖跟踪，没有注册发布工具、增加授权或更改线上发布流程。

## 操作者现在能走的路径

1. 数据治理人员选表建立范围，导出维护包并编辑允许修改的文件。以建批者本人身份把维护包交给既有校验入口。只有 `status=staged` 且服务端快照存在 `batch` 才能进入批量预览。独立批量检查产生报告，不能把报告号拿去发布。
2. 建批者在原发布工作台核对候选与其他待生效文件。两者有变化时重新预览。助手还不能接手。导入出现“找不到语义源”时保留原定义和维护包，交给语义层维护者核对暂存目录内的 Schema Manifest。不要为绕过校验而把精简覆盖文件改写成独立表。
3. 受理后按原发布记录分别核对文件、索引、执行层和问数结果。本次索引退出码为 0，发布记录已落盘，未接执行服务，`semanticExecutionStatus=failed`。此时业务口径尚未确认。出现 `recoveryRequired=true` 时先由有权人员处理未决恢复，不补发第二批，不把失败报成空结果。

## 基线与证据边界

- [L25-11 现值](../specs/lucy-20261020-v2p5-semantic-batch-operations-spec.md) 第 467 行及 [REQ-0176 §9.2](../specs/lucy-20261203-ops-config-assistant-semantic-publish-spec.md) 规定 FC-01–FC-32 已关闭，G30 仅产报告。按 [历史取证文件清单](2026-10-31-l25-11-functional-contract-evidence.md) 复跑 15 文件，当前 241 项通过。历史文件中“G30 仍开”不作为现值。L25-11 的 D8 是共享合法性检查，L25-16 的 D8 才是显式批次交接。
- [L25-16 §7 G31](../specs/lucy-20261028-v0p25-lucy-ops-control-plane-spec.md) 第 518 行已更新锁边界。旧计划“索引返回即放锁”和早期“L25-11 退回”不再描述当前实现。仍沿用 [L25-16 Plan 的 W-B 出口](../plans/2026-10-28-lucy-v0.25-lucy-ops-control-plane-implementation-plan.md) 第 265 行列举的 15 项证据责任。
- 使用 [隔离 Compose](../../deploy/compose/docker-compose.g31-lean.yml) 与 [验证脚本](../../webui/scripts/verify-semantic-publish-window.ts)。每个进程新建临时 SQLite 项目，2 CPU、4 GiB、无外部网络及宿主端口。只读挂载本次 server、shared 和测试脚本，复用本地镜像依赖与真实 KTX CLI。应用通过 Fastify 注入请求，管理员通过真实引导及登录取得不同会话。测试没有启动独立 MCP 网关、执行服务或浏览器，没有检验切流、跨进程抢锁和用户问数。
- `http` 走完整 WebUI 路由。为在放锁**前**取证，`window` 和 `failure` 在同一管理员已建批、预览、查到建批审计后调用既有底层发布服务，使用该同人场景的测试回调读锁文件、恢复日志及独立只读 SQLite 连接。两处竞争均通过真实手动索引路由发起。没有 Agent 身份参加同人验证。

## 执行结果

| 模式 | 实际观察与判定 | 基线代码（webui/server） |
|---|---|---|
| http | 检查报告完成，taskId 与 operationId 相同，读批量预览返回 404。另行导出并修改两表维护包，导入与预览的 scope、batch、planDigest 一致，正式文件未变。另一登录会话预览和底层错实例预览均为 403。本人提交先返回 reindexing，索引后两文件匹配，重放回到同一 release，终态审计一行。管理员路径成立 | semantic-batch-routes.ts:289–341、358–377，index.ts:3841–3906、3972–3995，semantic-assets.ts:3801–3839、5124–5166 |
| window | 索引返回且终审计未写时，锁处于 terminal，日志 files_saved，激活未确认。放锁前仍为同一持有者，终态审计 1 行，激活确认，日志 completed。两次手动索引均被 409 拒绝，放锁后手动索引 200 并生成独立记录。该窗口成立 | semantic-assets.ts:4717–4725、4778–4865、4953–4967，index.ts:4320–4338 |
| failure | 仅在此临时审计库上让终态 INSERT 抛错。索引已成功，放锁前已见 promote_failed、unconfirmed、日志 recovery_required 和 0 条成功审计。放锁后再提交仍 409，未决义务生效。未覆盖故障恢复完成 | semantic-assets.ts:4619–4637、4817–4845、4935–4967 |
| thin | 同样的精简覆盖文件在带 Manifest 的独立副本上两表均通过 KTX 校验。维护包能暂存并预览，正式发布时 KTX 找不到两个源，返回 422，正式文件未改且没有成功审计。合法变更仍有可用性缺口 | semantic-assets.ts:2510–2558、2968–3013、4210–4217。暂存校验目录只写本次候选，未补齐其只读 Manifest 上下文 |
| impact | 同一已暂存计划，额外修改 Git 已跟踪的 Manifest 后只重读预览。实际影响集 2 → 3，planDigest 不变。未提交变更后的计划。仅凭原摘要无法证明已确认完整影响集 | semantic-assets.ts:5033–5058、5168–5207。候选摘要重建与附带变更枚举分开；diff.ts:50–88 依赖 Git，非 Git 项目还需权威待发布清单对照 |

## 可独立验收的前置合同

下表是供各责任线独立取证的分解。所有未完成行都需要单独交付对应实现与证据。先在发布服务和授权层验证，不用尚未开放的 MCP 工具自证。进入 REQ-0176 包装开发仍须通过 §3 的联合核对。VOPS 编号对照的是后续完整发布消费责任，底层验证不能替代 Public MCP 的正式测试。

| 责任与关联合同 | 输入、操作与通过判据 | 取证与当前缺口 |
|---|---|---|
| 语义维护包 · VOPS-50、68，CASP-11 | 分别使用完整定义、依赖 Manifest 的精简覆盖文件、未改包、普通校验和报告。仅有合法 staged 快照的批次可预览。按同一前像提供只读依赖，保持候选不扩展。逐项对照源身份、完整文件摘要及实际校验结果 | http 证明一种合法来源。thin 需语义层先解决依赖闭包，补依赖变化后旧计划拒绝和原使用者复试。不可改写 G30，也不重开已关闭的 FC |
| 交接授权 · D8、G38，VOPS-76，CASP-03、04、09、14 | 建批者、指定消费者、未指定者和所有者四个主体分离。由所有者授予消费范围并明确交接。建批身份及实例仍以原快照核验，真实消费者另验自身当前授权、批次和期限。分别在预览、提交和重放间撤销、替换实例、换消费者；均拒绝且无正式变化。合法消费者独立接手一次 | 需同一批次上的两笔授权和两笔审计。describeSemanticBatchPlan 有原归属校验，publishSemanticAssets:3780–3855、3938–3976 见调用方幂等域和摘要比较，未见同等交接证明。现有 functional-contract:171–222 只向提交发送不存在的批次号，不能替代真实交接 |
| 完整影响集 · G22，VOPS-28、35、61、75，CASP-02、07 | 两个候选加一项未选变更。分别在 Git 与独立数据卷上以待发布权威清单比对，额外引入同路径内容漂移、跨连接或无法解析目标。原 planDigest 必填，另外绑定完整清单、每项前像和当前授权。认领前拒绝越界，在底层窗口内重核全部变化；合法全集仅整批生效 | 保存两次预览摘要、实际清单、认领数和最终摘要。impact 已证原摘要不足；仍需授权缩减和整批拒绝的直接证据 |
| 发布协调 · G23、G31，VOPS-20、63，CASP-05 | 复用底层唯一锁。对终态审计、索引、摘要异常分别观测窗口与竞争来源；确认成功或可恢复状态先持久化，再放锁。合法竞争者随后可继续。另验控制面适配后无外层自锁 | 本次 window、failure 与原 journal-lifecycle 支持已有底层行为。跨进程、其余写入口及控制面消费仍缺，不能宣布 W-B 已关闭 |
| 双向归因 · G15，VOPS-22 发布段、43，CASP-06 | 同一维护包分别核对管理员建批、委托人、实际消费者和服务的授权记录、release、attempt。合法同人保留 UI 来源，委托消费必须独立标注真实来源，错误来源不受理。审计失败不得成功结案 | index.ts:3875–3893、semantic-assets.ts:4573–4586、4820–4835 现有路径使用 ui_admin。验证结果仅支持 WebUI，尚缺服务接受受信消费上下文及跨审计关联 |
| 恢复与重放 · VOPS-56、59、69、72，CASP-12、13 | 记录原确认计划、幂等键和 release。分别在受理后丢响应、删快照、计划过期、重启、撤权及索引失败时重查。先核对原操作并重新授权，先处理恢复义务，再判激活；不得再次写文件。未执行的过期计划拒绝。原问数人和无关身份分别核对独立参考值 | http 仅证同进程重放。window 证实 published 与执行采用独立，仍需执行服务、失败恢复和原题对照。保留执行失败，不用索引成功替代业务结果 |

## 复现与故障记录

从仓库根目录运行。每次使用独立项目名，选择具备相同依赖的本地镜像。薄覆盖文件场景专门记录已知失败现象，若修复后断言变化须按上述合同复验。

```sh
export LUCY_G31_TEST_IMAGE=project-lucy:recheck-0316-006157b903
project="lucy-g31-$(date +%s)"
g31_compose() { docker compose -f deploy/compose/docker-compose.g31-lean.yml -p "$project" "$@"; }
trap 'g31_compose down' EXIT
for mode in http thin impact window failure; do
  g31_compose run --rm window "$mode" || exit 1
done
```

首次本地带重复 workers 参数未启动，随后沙盒拒绝 supertest 临时监听，41 项失败。允许临时监听后复跑原清单通过。首次 Docker 发布返回 422，复现后将双表完整定义和带 Manifest 的精简定义分开对照。首次立即查询异步检查返回 `BATCH_TASK_NOT_FOUND`，源码 semantic-batch-tasks.ts:335–381 在任务结束才持久化结果。最终测试限时轮询并记录每次暂时缺失的数量，不把早期 404 算成操作完成。临时项目均执行 down，未操作用户实例或现有卷。
