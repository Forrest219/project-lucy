# REQ-0339 夹具

按[环境档位](../../scale-baseline.md)选择本机 Docker Compose `lean` 2C/4Gi。用 `deploy/compose/docker-compose.demo.yml` 和独立项目名，预检已授权隔离卷可复用性，身份不可复用则新建小型隔离卷，禁止使用生产身份。一次性命令用 `run --rm`，结束 `down` 保留具名卷。

复用[基线定义](../../../../reviews/2026-12-28-req0339-baseline.md)的 A 订单、B 退货、C 区域人员三源，角色分别授予 A、A+B、A+B+C。B、C 分别按订单号和区域关联 A。补充一份有独立标识的合成关系样本，用不同名称区分语义名、物理名、映射键、仅目标侧出现的列和别名。分角色与收窄样本通过正式管理路径配置。

Hive 使用隔离 Hive demo 同等最小夹具，验证已授权列式返回与零 JDBC。正式发布规则禁止构造的异常定义在投影单测或代理集成测试注入，不在正式栈绕过校验。专项 MIP 按[对应夹具](../mcp-inquiry-performance/fixtures.md)使用既有资源和预检要求，功能档不替代专项档。
