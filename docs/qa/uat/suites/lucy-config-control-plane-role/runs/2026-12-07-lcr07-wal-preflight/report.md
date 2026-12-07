# 2026-12-07 LCR-07A／07B WAL 预验

| 项目 | 实测 |
|---|---|
| 环境 | 隔离 Docker demo。基础镜像 `project-lucy:rss-fix5`，Git `39c2db18`，镜像 `sha256:0a55a73794797db9125c834957e1fdc67c0d7a87558224c8450c81568c1607f9`。先创建合成 Role 和 Agent，再执行一次 `stage-access-wal`，通过真实 Admin API 和 Public MCP 取证。 |
| LCR-07A 共享 Role | 原版预览可生成，提交返回通用 503。加上 Role 冲突映射后，提交返回 `409 JOINT_COMMIT_REJECTED`，权威 policyRev 维持 1，Role 仍无写工具，普通凭据仍能建立 MCP 会话。吊销后 policyRev 2、运行确认已回执；重新预览授予后 policyRev 3、运行确认已回执，旧凭据返回 401，两个 Agent 重签后均可见两项控制面工具。[脱敏回执](lcr07a-shared-role.jsonl) |
| LCR-07B 吊销持久化失败 | 原版对合成凭据的 `revoked_tokens` 插入施加 SQLite ABORT。无吊销落盘，policyRev 保持 1，操作留下 `recovery_required` 和 pending guard。重启后数据面启动恢复失败，supervisor 最终打开熔断。 |
| 修复口径 | 对 COMMIT 前发生的约束失败，只有在权威版本、原操作认领、无持久提交和无对应 policy revision 均可复证时记录回滚，并经原有守卫流程收束。凭据重试在同一请求身份下使用新操作编号，保留失败回执。运行确认未完成的控制面凭据操作返回待确认。 |
| 回归 | T08 两工具转发及写后丢回复的夹具切到 MySQL。WAL 测试覆盖回滚证明、同一吊销请求重新成交和回执重放。Token 路由测试覆盖控制面签发重放、吊销和续期在运行确认待定时的响应。收口相关 8 个测试文件、118 项通过。扩大到 legacy 凭据套件时，三项 503 在原始主干也可重现，另有续期用例不稳定。 |
| 整套结果 | **BLOCKED**。上述 07A 结果来自带源码覆盖的预验镜像。正式候选由批 2A 产出，仍需同候选重跑 07A／07B 全矩阵及其余 LCR 用例。 |

## 干净候选四个故障分支

下列跑次通过 `/app/BUILD_REVISION` 和 `/api/health` 核对 `d0f06065`、`gitDirty=false`。使用独立 lean WAL 卷，故障仅施加到合成数据和私有准备载体。

| 分支 | 实测 |
|---|---|
| B1 吊销事务回滚 | 精确阻断合成凭据写入 `revoked_tokens`。回执为 `not_committed`，版本保持 7，旧会话和新会话仍可用。同一吊销请求重试取得新操作编号、版本 8 和运行确认，原会话和新会话均返回 401。[回执](lcr07b-b1-rollback.jsonl) |
| B2 落盘后激活失败 | 暂时阻断私有 ACL 准备文件的替换。回执持久化且 `runtime_ack=0`，Admin API 返回待确认，旧会话和新会话均拒绝。独立问数 Agent 在故障窗内返回订单数 1,000。恢复载体后回执确认，旧凭据仍为 401。[故障窗](lcr07b-b2-runtime-activation.jsonl) · [恢复](lcr07b-b2-restored.jsonl) |
| B3 终态确认失败 | 对指定代次阻断 `runtime_ack` 写入。落盘已提交，接口返回待确认，旧凭据返回 401，独立问数 Agent 返回订单数 1,000。[回执](lcr07b-b3-terminal-confirmation.jsonl) |
| B4 重启复核 | 移除注入后重启，原 B3 操作回执确认，持久吊销仍在，旧凭据返回 401，独立问数凭据初始化返回 200。[重启回执](lcr07b-b4-restart.jsonl) |

上述分支已取得凭据与合法问数的实机证据。追加 07A 顺序复验时，未确认的签发响应未交付明文。复验同时发现最后一枚 Token 吊销后，同标签首次重签仍可能命中旧签发回执。根因是活跃凭据哈希集合从空变非空再变回空，原操作标识按相同输入复现。后续提交 `e59f9994` 把 Agent 对象版本纳入签发操作身份，已补自动化回归，最终同候选复验与概念写恢复围栏仍待验证。

使用 `e59f9994` 重跑共享 Role 整笔拒绝、凭据先提交再授予、失权重授。共享 Role 在版本 52 整笔拒绝，吊销后提交到版本 54，两 Agent 均以随后签发的凭据看到配置工具。先签发普通凭据的 Agent 获写和失权重授均先拒绝，吊销后重提通过且原凭据失效。[共享 Role](lcr07a-e59f9994-shared-role.jsonl) · [凭据先提交与重授](lcr07a-e59f9994-token-first.jsonl)

同一 `e59f9994` 镜像也完成 B1–B4 复验。B2 的持久回执在恢复载体后由后台对账确认，B3 的持久吊销经重启仍有效。两个故障窗内合法纯 MCP 问数均得到 1,000。[B1](lcr07b-e59f9994-b1.jsonl) · [B2 故障窗](lcr07b-e59f9994-b2.jsonl) · [B2 恢复](lcr07b-e59f9994-b2-restored.jsonl) · [B3](lcr07b-e59f9994-b3.jsonl) · [B4](lcr07b-e59f9994-b4.jsonl)

AC11 使用专用 Docker 项目准备 P1-78 夹具。已灌入 1,201 张规模表、50 个 MCP-PERF 身份、11 个 compat 身份、300 页 Wiki 和 100 个 Skill 文件。MySQL 两次因内存压力终止后，已重建数据库夹具，全局默认规模检查通过。MCP-PERF 专项首轮的运行时 50/50 身份及角色、Wiki／Skill、跨连接正确查询通过，余两项是 30 天审计窗口余量和空历史 Agent。已补建 `uat_agent_498`，从隔离栈备份恢复审计库并加 200 条合成窗口样本，等待稳定时间窗完成专项复核。恢复后的参考栈仍处于 Docker unhealthy，合法身份初始化探针为 4.4 秒，当前环境不具备正式采样条件。历史候选引用的原始样本路径在当前工作区不可用；在可用环境复采两条场景后，再提交具名接受。

按 D2 准备了独立工作树 `codex/req0161-s5-candidate`。故障跑次使用 arm64 镜像 `project-lucy:req0161-d0f06065`，摘要 `sha256:4ff43e792e9edd3ea9cadc1ede77af2d0d267023d248f11a28af47340d5225cc`。含同标签重签修复的后继镜像 `project-lucy:req0161-e59f9994` 已构建，摘要 `sha256:b8d4c0318323c1bf9f0aea018edb9e2f268b0462485b6876ea220af1208a2551`。合并冲突仅涉及 `catalog-reload.ts`，保留主干已有的项目配置、Manifest 共享解析及空文件处理。Gate A 前台证据仍待完成。
