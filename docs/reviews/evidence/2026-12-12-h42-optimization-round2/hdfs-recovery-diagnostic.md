# HDFS v5单服务诊断

既有卷VERSION和owner预检通过后，仅启动同项目HDFS一次，未执行format。当前running/healthy、safe mode OFF、既有owner/live可读；NameNode从既有17块恢复，32秒后离开safe mode。cgroup1Gi、peak699265024、oom/oom_kill均0。容器留运行交回根，其他服务未启、kernel未改。

此前255不能复现；旧失败容器在自动down时已移除且未保留NameNode日志，所以确切原因保留unknown。当前没有支持“卷损坏/需重格式化/1Gi不足”的证据。WIP启动脚本在异步启动NameNode后，以set-e执行单次dfsadmin客户端，RPC未ready可直接255，是候选readiness因素；不可当成已证明根因。

建议直接保留healthy HDFS、顺序起其余服务；将来startup失败先保存inspect/health/stdout/NameNode日志，再down保卷。原有文件仍需后续apply逐字SHA和独立multiset读回，不由本诊断宣布数据已通过。
