# REQ-0176 语义发布服务前置复核

2026-12-27 · 起点 `21306397c` · 服务修订 `33e97e4c8`、`c4dece9eb` · [前次发现](2026-12-27-req0176-publish-prerequisites.md) · [脱敏实测记录](2026-12-27-req0176-publish-service-evidence.json)

**提请独立裁决 [§3 开发前置](../specs/lucy-20261203-ops-config-assistant-semantic-publish-spec.md#3-开发前置normative)。** 已用正式维护包、授权服务、审计数据库和真实 KTX 校验与索引证明服务侧交接。两种公开工具名都未注册。本次不改需求阶段和测试台，正式 UAT 仍为 NOT RUN。

## 本轮能走通的路径

1. 建批人员从已有选择导出维护包，在包内修改两表业务口径，以自己的会话导入。暂存记录与建批审计共同绑定实例、建批者账户、范围、批次、计划摘要。独立校验只产报告。
2. 所有者核对该批计划全部生效对象，经现有委托预览和确认接口，给独立的助手签发一次批次消费授权。授权对象为 `validationId:planDigest` 和全体连接。助手还须逐连接持有同一条完整工具及资产权限。绑定账户时一条基础职责必须覆盖整批，不能把多条局部职责拼成整批。
3. 内部消费服务在唯一发布锁内完成 KTX 校验，重新核验原建批记录、用户代次、角色、令牌有效性、所有者、职责摘要和当前生效范围。最后一次职责检查、登记幂等意图和正式落盘与所有者撤权同序。后台索引仍由原发布协调器独占至终审或恢复义务落盘。
4. 受理后返回 `reindexing`。文件、索引激活、问数面装载分开核实。实测索引退出码为 0，激活确认，未启动问数执行服务，装载为 `failed`。不能据此认定新口径已可问数。重放需要原始键、原计划和当前有效授权，授权撤回后连旧回执也无法读取。

## W-B 前置复核

[10 月 27 日原审阅](2026-10-27-codex-review-semantic-batch-operations-p0.md) 第 56、71、81、94、102、112 行列出 B01 和 H01–H05。按 [L25-11 第 457–467 行](../specs/lucy-20261020-v2p5-semantic-batch-operations-spec.md#103-出口切分2026-10-30) 与 [FC 对照](../plans/lucy-20261030-semantic-batch-functional-contract-plan.md) 第 42–73 行复核现行出口。30 表完整旅程、已部署进程强杀和客户环境取证仍属发布目录，本轮不作通过声明。

| 问题 | 本轮依据 |
|---|---|
| B01 生产入口 | FC-01–09、11–13、16–19、29–32。http 从范围到正式维护包、暂存、预览、发布和重放。thin 两表精简覆盖文件带只读 Manifest 校验并成功落盘，修复原 422 |
| H01 确认和幂等 | FC-13、15、20–22。impact 使用 Git 目录，volume 使用独立的非 Git 内容目录。影响对象 2 → 3 后旧计划 409，再改同一文件但保持路径不变亦 409，两次均零意图零写入。恢复原内容后原计划可用 |
| H02 恢复 | FC-23–27、31。drift 在真实索引成功后改动目标文件，failure 用 SQLite 触发器拒绝终审。均在锁内进入未确认与待恢复，成功审计为 0，重试 409 |
| H03 发布窗口 | FC-28。window 在终审前、放锁前两次发起独立手动索引均被拒绝，放锁前已见完成日志和唯一终审，放锁后手动索引成功 |
| H04 导出基线 | FC-14。semantic-batch-package.test.ts 核对角色、条目集合、身份与摘要 |
| H05 错形整批阻断 | FC-10。api.semantic-batch.test.ts 复验混入错形条目后无发布效果 |
| G30 仅产报告 | http 记录任务完成前 8 次暂时缺失，完成后报告无计划标识，拿任务号读计划仍 404。另走维护包导入取得合法计划 |
| G31 生命周期 | [L25-16 第 518 行](../specs/lucy-20261028-v0p25-lucy-ops-control-plane-spec.md)。window、drift、failure 的终态与竞争结果均取自锁释放前后，成功和两种实际故障均未提前放锁 |
| D8 独立交接 | handoff 中建批者、所有者和消费者为三个不同主体，消费和终审两行均为真实助手归因。新 Node 进程同键返回原发布与原装载状态，成功终审仍仅一行。置换旧记录六个字段逐一拒绝，WebUI 身份碰撞 409。withdraw 在发布窗口中提交所有者撤回，代次 3 → 4，消费被拒，零意图零写入且已释放锁 |

[服务](../../webui/server/semantic-assets.ts) 第 3784–3867、4433–4466、4927、5196 行覆盖读取、重放、最终核验、目标校验和串行化。[授权](../../webui/server/semantic-batch-handoff.ts) 第 67、75、92、120 行覆盖职责、来源、签发和消费。建批落点为 [index.ts](../../webui/server/index.ts) 第 3862、3890 行，第 4019 行处理历史公开投影。服务端私有回执和幂等键均未出现在 MCP 来源发布的历史列表与详情中。

## 证据限制与下一段

实测以本地文件权威、legacy 管理模式和已激活的独立职责策略运行。测试在隔离项目写入合成角色和随机令牌哈希，走真实委托预览与确认，未通过角色编辑器签发未注册工具。分离 WAL 或未能核验同一权威时拒绝。没有真实外部 Agent 使用发布工具，没有执行浏览器或业务问数。重启验证以新进程从磁盘读取已消费快照后的回执，未强杀运行中实例。

[W-B 包装层出口](../plans/2026-10-28-lucy-v0.25-lucy-ops-control-plane-implementation-plan.md) 第 265 行的 15 项责任仍须在开发放行后逐项验证，包括正式角色持权、双名发现和共同授权、请求范围与实际执行集区分、同键跨名重放、受理状态、执行面恢复与顾客核实。公开历史显示需按助手来源归因，避免旧界面将新来源回退为 WebUI 发布。服务证据不代替上述交付验证。

## 复验与首败

- [隔离 Compose](../../deploy/compose/docker-compose.g31-lean.yml) 每次以临时 SQLite 项目运行，不连接外网，不绑定宿主端口。镜像只提供依赖和 KTX，服务端及 [脚本](../../webui/scripts/verify-semantic-publish-window.ts) 只读挂载。两次均已 down，原始日志摘要与逐次观察存入脱敏记录。
- 早期镜像缺少 tsx，改用已安装依赖的本地镜像。第一次子进程脚本转义错误，修正后复验。首次并发回归 267/269，发布清理的 1 秒等待和校验报告轮询超时。已将校验轮询限于特定暂时缺失与未完成任务，仍要求实际完成。发布清理未改，交由集成方处理。先完成 Compose 再顺序复跑 19 文件，269/269 通过。WebUI typecheck 通过。

```sh
export LUCY_G31_TEST_IMAGE=project-lucy:req0136-e71927f9fd
project="lucy-0176-g31-$(date +%s)"
g31_compose() { docker compose -f deploy/compose/docker-compose.g31-lean.yml -p "$project" "$@"; }
trap 'g31_compose down' EXIT
for mode in http thin impact volume window failure drift withdraw handoff; do
  g31_compose run --rm window "$mode" || exit 1
done
```
