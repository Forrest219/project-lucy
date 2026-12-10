# Doris 编译与标识符引用探针

日期：2026-12-10。仅编译验证，**不代表 API-15 修复或业务 UAT 通过**。

镜像 `project-lucy:uat-0124-0237-compile-poc`，ID `sha256:9d58a19f3e560027dc837747eb58140bcd77b6ce8d99655b03e4a9c418a76486`；原候选上叠加 MySQL 编译桥与标识符引用模块，源码未提交。通过 `docker compose run --rm` 在 OrbStack 调用镜像内未修改的 `ktx-daemon semantic-query`，输入为自造单表语义定义与无敏感值请求。编译桥将方言固定为 MySQL，KTX 输出的 `orders.duplicate AS duplicate` 确实未经引用；Lucy 引用转换产生 ``orders.`duplicate` AS `duplicate` ``，并保留已引用的 `update`。实际 SQL 见 [探针结果](result.json)。

目标 MySQL 编译方言、请求限额和不匹配方言拒绝及 Hive 既有编译路径单测通过。引用转换测试覆盖保留字、字符串、CAST、注释／多语句拒绝，以及独立来源检查的一个简单 SQL 子集。仅编译不执行，没有验证数据库数据、权限／行策略及生产请求上下文；MySQL SQL 的完整 AST 支持、授权闭包、强制行过滤、数值精度、回执和运行接入仍须验证。工具当前未接入 `lucy_query`，API-15 上次实际复测仍失败。

后续在 `project-lucy:uat-0124-0237-compile-poc2`（`sha256:8dfbb5ec3984c54524d6a973bf0213e35bbbb4cf8df6f5c1ea3260ebcc7169f7`）执行受控编译探针：[回执](checked-result.json)。对自造查询，编译、标识符引用和来源／输出／限额 AST 检查连续通过；单测额外覆盖来源不符、投影变化、超限及强制行策略缺失。探针不执行数据库、不验证字段暴露或分区守卫，不代表已接入 MCP。
