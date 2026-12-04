# REQ-0183 四项 CR 修复 Day-0 子集

| 元数据 | 内容 |
|---|---|
| Suite ID | `UAT-SUITE-MCP-DETAIL-FILTER-REF` |
| 总账 | REQ-0183 |
| 日期／执行人 | 2026-12-04／Codex |
| 结果 | **NOT PASS**（下列 Day-0 子臂通过；20 SC 的全部必做臂尚未执行） |
| 验收面 | 真实 Public MCP；无 WebUI，无浏览器要求；lean 功能验证，不主张性能 |
| 证据 | [回执、只读 SQL oracle、证明与摘要](2026-12-04-codex-review-fixes-day0-evidence.json) |
| 关联 | [套件](../suite.md) · [修复记录](../../../../../reviews/2026-12-04-req0183-code-remediation.md) |

## 候选与环境

- 分支 `lucy-v0.40`；取证 HEAD `7504e20645b83ce9ae5e29af4c4bb099482592a0`＋工作树修复。共享工作树并行有提交，不把 HEAD 当作全部修复身份。
- 独立容器 `lucy-req0183-fixes-d2161c79`，共享 demo 数据卷的私有克隆，接入现有 Docker demo 网络；MCP 仅绑定临时 loopback 端口。探针身份仅授权 `demo-mysql` 三张 Superstore 表及 catalog／read_source／query／explain。
- 候选镜像 `sha256:768cb8ff855fb3ed43313cd83ef3e84429295050995820c85a0c8af15808e49c`。基于不可变镜像 `sha256:e279f0a22dd2f0fdf550f2b1e14f8f5a1a39a7d4c4c184ce06763a905e7c8864` 复用依赖，核对 webui package.json／package-lock.json 字节相同后，删除旧 server 并复制完整当前 server 树构建；无运行源码 bind 或 writable-layer 热补丁，四个关键模块 host／容器 SHA-256 相同。
- **候选限制**：此后端验证镜像保留基线的 `BUILD_REVISION=33b32325…-dirty` 和前端产物；不将 health 的继承 gitSha 冒充本次候选，也不主张整包发布取证。具体身份以上述镜像 ID 和证据中的源码摘要为准。
- 验证时 `/api/health` 的 `data.status=ok`、`data.ktxRuntime.ready=true`；捆绑 KTX `0.16.0`。两项明细兼容环境开关未启用。query／explain 均走真实 Public MCP，不直接调用规划函数冒充用户请求。

## 实际执行

| 子臂 | 实际结果 | SC 覆盖限制 |
|---|---|---|
| people 无 overlay 明细＋explain | 3 行 `Central South/Bob`、`East/Alice`、`Northeast/Cathy`；完整行与直连 SQL 相同；query／explain 均为 `manifest_pk`，grain=`region` | G01／G02／G03 的基础子臂；未补可信键的重复业务值夹具 |
| returns 无 overlay 明细＋explain | `(1,D-10047)`、`(2,D-10052)`、`(3,D-10056)`；与直连 SQL 相同；`manifest_pk`，grain=`id` | G01／G02／G03 基础子臂 |
| orders overlay 明细＋explain | `(1,D-10001)`、`(2,D-10002)`、`(3,D-10003)`；与直连 SQL 相同；`governed_overlay`，grain=`row_id`；技术 count 均为 1 | G04 基础子臂；未覆盖复合键／可空非键 |
| 未发布草稿隔离 | 仅在克隆内容根把 orders grain 改为合法 `[order_id]`；query／explain 仍用已发布 `[row_id]`；随后恢复草稿原文 | G03／G09 子臂，不代表完整发布失败／回滚／跨 schema 验证 |
| 结构化 value 含 `SELECT * FROM biz.ceo_report`、`superstore_people`、`CEO` | 三个请求均实际执行并返回空结果；前者与独立只读 SQL 对账；SQL 保留过滤；披露来源只有 orders | F01／F05／F07 基础子臂；未给这些字面预置命中行，不能算相关 SC 整项通过 |
| 命中与混合 values 对照 | contains `Binders` 返回 3 组；in `[SELECT * FROM biz.ceo_report, Binders Standard]` 返回 `Binders Standard/28237.9165`；行和值均与独立 SQL 相同 | F03／F08／G06 基础子臂；未覆盖全部 JSON／转义／内部 where 组合 |
| 缺已发布 blob＋恢复 | 仅在克隆卷暂移 orders 已发布 blob；query 返回 `field_exposure_unavailable` 与结构化 `definition_or_generation_unavailable`；explain 同分类且 available=false；恢复后同参返回原 3 行 | G09 子臂；真实 MCP 没有独立上游调用计数，零上游断言由单测补充，不能替代 G08 真实负控 |

三个 explain 回执均声明 `executed=false`、`upstreamForwarded=false`，无数据结果；自动化测试另核对 explain 不增加查询上游调用。blob 失败的 `next_step.calls` 只含该探针已授权的同源 read_source／explain；无权工具推荐负控由单测覆盖。

独立 oracle 使用 mysql2 直连当前 demo 数据库，在 `START TRANSACTION READ ONLY` 内执行固定 SELECT，随后 rollback；不从被测 MCP 响应构造期望值，不写数据库。草稿和 blob 操作只发生在私有克隆卷，并均以 finally 恢复。

取证结束后已删除本任务独立容器、4 个成功／失败尝试的私有克隆卷及临时探针凭据；保留候选镜像和脱敏证据。原共享容器与原数据卷未删除或重启。

## 初始失败与调整

最初克隆初始化误按 UID 1000 赋权，探针写入失败；核对镜像实际 UID 10001 后修正。临时源码拷贝又触发目录权限错误，已废弃该容器，改为完整 server 树复制、显式属主及权限的独立候选镜像，以上结果均来自新镜像。

首次探针使用 legacy `tables: ["*"]`，其有效 sources 为空，合法请求在来源门禁前被拒；随后显式列出三张物理表。访问快照仍钉住旧配置，重启**独立克隆容器**后正常。另有最初把业务 measure 写成 `{field:...}` 的形态错误，已按公开工具合同改为字符串。没有关闭来源门禁、清空 stale gate 或改原共享 demo；这些初始失败不计入通过臂。

## 尚未执行

完整 SC-G01–G10、SC-F01–F10 均未凭本跑次宣告整项关闭。仍须补齐：可信键重复业务值与无主键全列重复行双臂、真无 grain、真实 MCP 隐藏 grain 及安全恢复、复合／空值键对照、发布失败与回滚／跨 schema／代次切换、全部坏定义／内容根组合、无权已知来源字面与真实引用硬线、跨连接／超上限／行策略／暴露／绑定组合，以及 JSON／转义／内部工具各臂。

新增 129/129 自动化回归和定向类型检查通过，不能把上述必做 MCP 未跑项改成 PASS。全量类型检查仍有未改测试文件的 TS2339，见修复记录。当前 UAT **NOT PASS**，实现为 S4 待验收；不宣称产品侧修复收口。
