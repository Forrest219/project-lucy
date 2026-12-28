# 受控正向夹具的 active_rows 旁证

原题和原始判定不变。启用[受控只读定义夹具](mip-schema-fixture.md)后，工具可以发现[订单语义定义](../../../examples/docker-demo/project-template/semantic-layer/demo-mysql/superstore_orders.yaml)的 `active_rows` 分段。[条件聚合](../../../webui/server/proxy/segment-null-row-guard.ts)可将该分段编译为 `SUM(CASE WHEN superstore_orders.is_deleted = 0 THEN superstore_orders.sales END)` 等表达式，旧复核器只识别直接 SUM。

从仓库根目录先执行[原始复核](mip-agent-replay.md)，保留其判定与初判文件。再运行以下命令，三个参数依次为脱敏跑次日志、逐样本开始时间和完整初判 JSON。

```sh
dir=scripts/uat/api-source-mcp
node --test "$dir/mip-agent-active-segment.test.mjs"
node "$dir/mip-agent-active-segment.mjs" "$run" "$progress" "$initialReplay" > "$sidecar"
```

脚本只读取本机已绑定会话。必须使用已核验的新夹具指纹，原复核结果须逐项一致。独立在合成种子的内存副本上执行七条固定聚合并核验退货状态域，使用 `WHERE o.is_deleted=0` 计算真值。绝不执行宿主 SQL。逐组比对实际回执中的所有投影字段，指标需匹配条件聚合，订单计数须保留 DISTINCT，利润率使用 SUM/SUM。负责人唯一对应区域是按负责人和退货状态分组时的前置条件。两条声明关联必须同时存在。若返回两种状态，核对已退货和未退货的全部八组及 SQL NULL。若仅返回已退货的四组，须先证明退货表全为有效退货，再核验查询以退货表为锚点或显式要求匹配退货。所有组的金额、可见订单数和额外投影的去重行数都要一致，别名必须绑定完整聚合表达式。

各题 `equivalents` 列出可独立解释的初判项，`unresolved` 保留未满足的检查。只对有符号或明确方向的环比百分数额外检查一位小数舍入和仓库数值容差。脚本成功退出只表示完成旁证计算。旁证不会改写初判、原始 BLOCKED、工具失败或性能门禁。

## P8 退货关联的独立复核

[结构校验](mip-agent-return-proof.mjs)只补 QB-FOLLOW-03 第二轮的查询证据。执行 [equivalence](mip-agent-equivalence.mjs) 前先冻结原回放。依据相同种子，使用 EXISTS 独立计算有效订单销售额、去重订单数，核对有效退货、订单覆盖及一单一条退货记录。重复键、混合状态、逻辑删除或孤立退货均阻断此证明。

仅接受两种已取证结构。按退货状态和删除标记分组时，核对唯一有效组及两项指标。分别预聚合订单和退货时，核对两个子查询、两侧关联、排重条件、全部投影和两种去重计数。仅折叠空白并检查正整数 LIMIT。禁止执行宿主 SQL、根据返回数值推断关联或将多组剪成一组。第三轮的查询与回答仍独立判定，不能按夹具补写缺失区域。原始执行器、原独立复核和新增旁证分别留档。
