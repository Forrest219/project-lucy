# 夹具 — `UAT-SUITE-ROLE-AWARE-FIRST-QUESTION-GUIDANCE`

| 项 | 值 |
|---|---|
| 档位 | `lean`（最低充分档；不启用 `target-10k`） |
| Compose | `deploy/compose/docker-compose.demo.yml`，隔离项目名（建议 `lucy-uat-req0286`）与独立端口（开跑前记录实际端口映射）；`docker compose down` 保卷 |
| 镜像 | 候选 `project-lucy:demo`（记录完整 `LUCY_GIT_SHA`、`LUCY_GIT_DIRTY=0`；改前对照使用既有基线版本镜像，记录其完整 SHA） |
| KTX 版本 | 记录镜像内实际版本（以本机镜像实际输出为准） |
| 语义目录 | 复用 demo 模板（如 `examples/docker-demo/project-template/semantic-layer/demo-mysql/superstore_orders.yaml`；仓库 demo 语义目录 `semantic-layer/demo-mysql/superstore_orders.yaml`）；如需多源同名／隐藏列／未授权对象场景，在隔离栈内新增小型测试来源／表，不写入 tracked 语义目录之外的仓库产物；测试结束随隔离栈清理 |
| 身份 | 临时 owner 管理员 + 单源可见 Agent + 多源含同名可见 Agent + 无可见数据 Agent + 无 catalog 工具权 Agent + 纯 MCP 身份（无 WebUI 账号）；各自签发短期 MCP token；凭据只存隔离栈与 `inbox/req0286-uat/`，不入库、不在证据中写明文 |
| 数据卷 | 隔离项目名对应 named volume（跑次结束 `docker compose down` 保留；确认弃用才 `down -v`） |

## 测试夹具要素

1. **多权限可见范围**：至少准备三档正控身份——单源可见（1 个 source）、多源可见（≥2 个 source，其中可含同名列用于歧义）、无可见数据（无授权 source/skill）；另备一个无 `lucy_catalog` 工具权身份用于旁路负控；另备一个可见 source 但无可生成素材（无 examples／measures／dimensions／grain）身份用于 `no_composable_material` 边界。
2. **隐藏／未授权对象**：至少 1 个受限列（隐藏/未暴露字段）、1 个未授权 source 或表、1 个未授权 skill；其名称用于 FQG-01／05／09 的零泄露负控检索。
3. **to be verified 数据**：1 张带 measures/dimensions/examples 的可查询表；另备空结果夹具（目标期间无事实行）、NULL 单元格与可推算相邻累计值三类缺失；用于 FQG-06 区分三类缺失且不被编造。
4. **撤权与目录切换路径**：可在隔离栈管理端对测试 Agent 执行授权编辑保存（撤权／恢复）或目录刷新，并记录撤权后三通道响应。
5. **无 WebUI 账号身份**：纯 MCP token（不依赖任何 WebUI 会话），用于证明主路径覆盖纯 MCP 部署实况。
6. **改前基线**：保留原版本隔离栈（或改前镜像标签）以执行 `mip local` 对照；两版本使用相同数据卷／夹具快照与相同身份范围（各自签发），逐题 10 轮交替计时并记录调用次数与 `initialize` 握手耗时。
7. **合成对话与真实宿主**：FQG-04 准备七组首句（寒暄、能问什么、模糊意图、具体数据问题、具体业务词多来源、无数据寒暄、二轮再问）的固定提示词；真实宿主分支使用实际 MCP 客户端，合成分支使用受控模型并记录提示词与输出。

## 未覆盖 / 限制

- 若候选尚未包含 `REQ-0252`／`REQ-0284`，相关命名派生与失败信封增量字段断言按实际候选范围记 NOT RUN／部分执行，不得以旧版结果替代。
- 不新增超出 lean 档的数据规模；不跑 `target-10k`／`scale`；不做移动窄屏测试。
