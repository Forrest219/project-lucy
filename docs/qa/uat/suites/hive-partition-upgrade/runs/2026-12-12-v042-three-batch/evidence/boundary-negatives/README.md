# 只读 MCP 核心负控

14个核心工具调用（含3次问询开始），已全部结束；自建短取全任务已完成，无在途调用。未改配置、数据、角色或字段暴露，也未操作root的任务。

按实际回执判读，11项通过，2项因既有夹具缺失阻塞，不能主张整套边界通过。

- denied身份的ORC主表查询拒绝，scoped越表查询拒绝。
- scoped合法主表返回69×9，与独立Doris同分区加group_id=0谓词的完整多重集一致。
- interactive初始化为lucy-integration仍保持1000上限；integration初始化为chatgpt仍保持10000上限；响应披露与实际行数一致。
- 两级分区的合法预览返回17×8，与独立同谓词SQL一致；同范围取全明确unsupported、无行且complete=false。
- 自建interactive任务首批1000行；integration借用其续取凭据返回authorization_changed、无行且不称完成。
- 篡改续取凭据返回isError=true及“取全参数无效。请检查操作、分区过滤和续取凭据。”；原身份随后合法续完，累计1706行并与独立Doris全量多重集一致。

readonly-controls.json保留原始脱敏回执和首版机器断言。首版对篡改凭据的断言只识别英文拒绝词，因中文正确拒绝误报FAIL；assessment.json依据同一回执补充判读为通过，不覆盖原记录，不另发工具调用。此处验证的是本次单字符篡改被拒，未扩展为所有合法编码伪造凭据形态的穷举。

BLOCKED：当前scoped角色只有表/行策略，没有既有列限制身份；声明的ORC夹具没有FLOAT/DOUBLE、二进制或复杂类型列。按本轮不改权限/数据的边界未新建夹具，不能把这两臂记通过。

执行源码保存为executed-runner.py；复跑时需使用本轮inbox目录的driver.py/live_client.py模块，并选择新输出路径。所有凭据、Cookie、续取凭据和行值只驻内存；正式证据仅保留摘要与校验。执行期间root另有只读取全任务，本文不主张独立性能基准。
