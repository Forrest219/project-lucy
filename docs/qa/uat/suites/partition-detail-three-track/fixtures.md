# 三线优化夹具

最低充分档lean；复用现有Docker/OrbStack named volume，保留旧site与ORC控制。仅为17目标准备必要非空/重复/NULL/空分区/限额数据；DQC按扫描量、文件分区、缓存与负载另选最低充分档，不默认万表或重灌。水位SOT见[scale-baseline §0](../../scale-baseline.md#0-环境档位选型leanscale)。

原路由必须保留：hive-1默认hive.dw跨dm/ods/rpt，doris-main显式Doris默认chatbi。原四来源取全资格须有固定读视图、文件/快照SHA、HMS LOCATION、reader无写权限证明，纯语义grain不代替实际键/序号资格。marketingapi原类型未知则记录unknown，不能借合成TIMESTAMP判客户输入错误。

本轮工程入口由`scripts/uat/hezhou-042/`维护；物理manifest与作者可选对账JSON分离生效配置。准备新数据后先重跑旧镜像原语义基线，不覆盖旧快照或旧真值。

本续轮由根协调独立 Compose 项目 lucy-h42-site-v2：15目标已物化35,892行纯合成数据，最终实际结构15/17通过；finance／marketingapi精确DDL仍缺。四来源八分区固定视图物理qualified，未发布或执行六任务MCP。13合同来自当前只读结构，admin_vip／tblu两份为历史DDL。text仅证明绑定六行本地文件，客户文件同构、空串／字面NULL运行覆盖未证明。详见[续轮证据](../../../../reviews/2026-12-12-h42-optimization-round2.md)。

本轮两个owned项目已核零容器、5卷保留、宿主参数恢复；后续保卷恢复并重新取实时证据，不能消费旧receipt宣称ready。临时容器run --rm，会话结束以全部profile的down保卷，不停止用户demo/其他项目。客户现场仅只读取材，不以写现场配置构造测试。
