# UAT 工程线独立交叉初审

日期：2026-12-12。复核者：产品线 Agent（Codex）。对象：`scripts/uat/hezhou-042/` 的 prepare／generator／materialize／preflight／protocol 与确定性测试、准备说明。此次只读复核运行文件，没有重跑产品 134 项，也未连接 Docker、网络或数据库。另在内存执行了三个协议反例；没有写基线、其他 Agent 文件或运行配置。

**初审结论：有需修复的环境绑定、路径和判定缺口，当前不能将这些工具记为就绪。** 相关实现仍在并行修改；以下记录的是初审时的可见代码与反例，不假定已经修复。修复后由统筹核对新 diff、负例及准备回执。

| ID／级别 | 定位与问题 | 可观察影响／修复出口 |
|---|---|---|
| UCR-01／P1 | `preflight.mjs` collect：inspect 了指定容器及镜像／Compose 标签，但 `--api`／`--mcp` 仅校验 localhost，未与该容器实际发布端口绑定 | 可检查候选 A 的摘要，却向本机旧 B 发查询，形成错误候选取证。应核对容器实际端口及监听地址、URL 与选定容器的绑定，加入 A/B 端口错配负例；Doris 端口已有对应校验可参考。 |
| UCR-02／P1 | `generate-fixtures.py` 只检查 profile 名和 sources 长度；随后直接拼接 connectionId、sourceName、分区键／值到输出路径；SQL 标识符也直接包反引号 | 篡改／误写的 plan 可在 owned 目录之外新建文件，违反独立新 profile 边界；生成的 SQL 也缺标识符校验。应校验冻结 17 身份及唯一性、字段／分区映射；对路径组件严格检查或编码，并检查 resolve／realpath containment 和 symlink；输出前失败。SQL 标识符应使用安全引用。 |
| UCR-03／P1 | `protocol.mjs` assessDenied 只看 toolPayload 选中的一个载体；一个载体为空会遮住另一个载体的事实行 | 已内存复现：isError=true、structuredContent.rows=[]，但 text JSON.rows=[[42]]，仍返回 denied PASS。负控必须检查全部可见载体的事实行及 complete，冲突不能放行；补混合载体和嵌套 text JSON 负例。 |
| UCR-04／P1 | `protocol.mjs` 精确比较接受已解析 Number；现 HTTP 采集使用 JSON.parse，安全整数检查无法识别先前丢失的小数词法（前检本身尚不做数值 oracle，后续复用必须避免此输入链） | 已内存复现：JSON 中的 9007199254740991.1 被解析为安全整数 9007199254740991，作为 decimal(20,1) 与 oracle 的后者比较竟为 full PASS。应保留精确数值词法，或要求 DECIMAL 以无损字符串进入比较；不能证明无损时 BLOCKED／拒绝比较。补“舍入后仍是安全整数”的反例，不能只测超出 MAX_SAFE_INTEGER 的整数。 |
| UCR-05／P1 | `preflight.mjs` source-canary 将 manifest 的 source.status 直接复制到 structure；exact-target-structures 只判断该字符串 verified | manifest 是当前远端／历史 DDL 合同，不是新本地候选的实际结构核验。当前 collect 仅做 SELECT 1／SHOW CATALOGS 和一行 MCP 查询，没对 17 目标本地 DDL／类型／列序／分区证明。应分别记录输入合同已知、local runtime verified；后者须真实结构比对或保持 BLOCKED，不能把上游 verified 文案提升为本地结构已验。 |
| UCR-06／P2 | `protocol.mjs` FetchAccumulator 在检查 this.complete 前接收 VALID_INCOMPLETE | 已内存复现先 complete 后收 unsupported，对象同时出现 complete=true 与 terminalIncomplete=unsupported。终态之后应仅允许完全一致的已知批次重放，其他状态均拒绝。补 completed→incomplete 负例。 |
| UCR-07／P2 | `materialize-plan.mjs` composeFile 只校验 startsWith 与扩展名 | `deploy/compose/../../outside.yml` 可通过“repository Compose”校验。当前只有 dry-run，未直接执行写入；仍建议规范化后要求仓库 deploy/compose 内真实普通文件并拒 symlink／逃逸，防止未来照单执行错误入口。 |

## 已确认的正向设计

- 17 目标来自冻结清单，原默认库和跨 schema 条件保留；snapshot-only 三来源继续 unknown，未伪造精确结构。
- 新 profile 与原基线分开，旧 47＋20 及原回执未覆盖；materialize 当前明确 DRY_RUN_ONLY，无写入实现。
- 任意密码不 trim；48-hex 本地生成凭据的单尾行处理单独限定。
- ORC／Parquet 有本地读回；text 已改为 NOT_VERIFIED 并将 Serde／分隔符／NULL 编码列物化前置，不以 DDL hash 自动证明序列化匹配。
- 固定读视图、native 键约束、DQC 扫描成本和剩余故障矩阵保持未验证，不借合成文件生成宣称运行 UAT PASS。

上述正向项不抵消初审缺口。本页不批准发布，不改变原技术 FAIL；修复完成和新工程检查结果须另行留证。
