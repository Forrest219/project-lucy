# Lucy L0 双端协议与主干兼容性验证

| 元数据 | 内容 |
|---|---|
| 文档名称 | Lucy L0 双端协议与主干兼容性验证 |
| 文档类型 | S3 开发验证 |
| 版本 | v1.0 |
| 撰写日期 | 2026-12-28 |
| 撰写人 | Codex |
| 委托人 | 张星辰 |
| 基于材料 | [REQ-0344](../specs/lucy-20261228-managed-batch-consumption-spec.md) · [Plan](../plans/lucy-20261228-managed-batch-consumption-plan.md) |
| 适用范围 | 仅合成合同与主干回归 |
| 输出位置 | docs/reviews/2026-12-28-managed-batch-d0-l0.md |

[报文校验](../../webui/server/modules/data-modeling/managed-batch.ts) · [受管预检](../../webui/server/modules/data-modeling/batch-preflight.ts) · [测试](../../webui/server/modules/data-modeling/__tests__/managed-batch.test.ts)

## 结论与边界

D0 与 L0 的协议级验证通过。Moz 基线 `322c388c56`，Lucy 基线 `a035c56c8`，均为本轮核对的 origin/main。Lucy 从 `ecc00558e` 快进，增量未触及 webui。两仓使用各自 S3 工作树的变更，未合并主干。S2 评审记录为历史快照。

采用同一发布 v1 外壳和独立的严格受管 schema。普通包仍沿用原规则。受管协议有显式版本、独立身份和连接范围，不允许在握手不全时降级。若撤回本次改造，先保持专用身份、路由及连接隔离，禁止改用旧客户端转投。不发布新工具、不启用受管开关，不接收真实材料。

| 发送端能力 | 接收端能力 | 受管包预期与实得 |
|---|---|---|
| 旧 | 旧 | 上线前登记及路由必须隔离。模拟双端缺标志，预检拒绝 |
| 旧 | 新 | 缺客户端声明，拒绝 |
| 新 | 旧 | 缺服务端声明，拒绝，无 HTTP 适配回退 |
| 新 | 新 | 仅授权及证明完整时预检通过。缺 SPI、工具、来源策略或任一范围错绑均拒绝 |

矩阵使用合成握手上下文。旧节点本身没有新增校验能力。普通 Git、普通原生版本分别回归。主干已有发布包只支持 Git 的限制在 Lucy 本工作树解除，原生版本需完整 revision_id、publish_id 和幂等键，不能与 Git 混用。

## 可复验证据

- 规范性附录 SHA-256 为 `588550ef5b6aaadd300abe9de71c2a49610a2780369dbd96c953cb9af4ca37fe`。机器合同摘要为 `66a2e13bc609dde86d88453f945c024d8e464fabdaaed41ea8a887b0e9cf1af2`。夹具从附录提取并逐项复核。
- 在 Moz 工作树运行 `uv run --frozen python scripts/verify_managed_batch_contract.py --lucy-root <Lucy 工作树绝对路径>`。需本地已装对应 webui 依赖。逐字节核对两份 schema 和夹具，再从 Python 经标准输入向实际 TypeScript 校验函数传递合成数据。含 Unicode 排序、数字键和换行对照的 2,925 字节往返一致。请求摘要 `ce09ea07804bd9bc7a73ce7d5a2f8f12497dc8212459952a7e28eea383f74efa`。
- Moz 定向 `uv run --frozen pytest -q tests/test_managed_batch.py` 初次 2 项失败，原有两个发送入口都触发了测试替身。最终 13 项通过。全量 `uv run --frozen pytest -q -rs` 共 530 通过，2 跳过。跳过项为已有 Excel DAG 容器导入和注册测试，需要单独的 Compose 环境。Ruff 通过。
- Lucy 在 webui 下执行 `node_modules/.bin/vitest run --maxWorkers=1 server/modules/data-modeling/__tests__/managed-batch.test.ts`，初次 1 项失败，主干 schema 拒绝合法原生包。最终 15 项通过。仓库根目录 `npm --prefix webui run typecheck` 和 `npm --prefix webui test -- server/modules/data-modeling` 通过，模块共 27 项。未运行 Lucy 全仓测试。

## 向量覆盖与剩余工作

| 向量 | 本批可执行断言 | 后续取证 |
|---|---|---|
| V1～4、7～8 | 双端声明、报文、协商工具、来源与交接、错绑、重放摘要、剥离字段和旧发送入口拒绝 | L1/D4 接真实会话、可信注册、持久化唯一键和认证 SPI |
| V5～6、9～11 | 区分待审和活动、同代次预览资格、新激活后的保留读取、撤销与过期 | 使用真实 A/B/C 验证预览样本、后台续验、状态缓存和纯 MCP 问数 |
| V12～13 | 仅校验过期操作、角色差集、身份分离与恢复前提 | D3/L2 演练数据库旧写者、DDL、目录广权、重启屏障和条件式恢复 |
| V14～15 | 仅有效 not_received 可重发一次，已受理、未知、乱序、撤回不重发或复活 | 核对真实锁内查询、墓碑、故障重发与重新加载 |

本批没有接通生产者与接收服务。主干缺暂存与预览基座，不能将合成回执当作真实建批。下一步 D1 可做受管快照。L1 先核实 REQ-0249、REQ-0306 等依赖在准入基线上的落地，再接入校验器。端到端验收仍为 NOT RUN，未授权云端接入、生产写入或上线。
