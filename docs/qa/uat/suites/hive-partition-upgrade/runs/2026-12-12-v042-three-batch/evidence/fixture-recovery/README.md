# 本轮 ORC 边界夹具最小补缺

恢复完成。本子任务只补本机合成ORC数据源，不构成Lucy MCP回归通过。

首轮缺失证据保留：site-before仅有hive/hive_jd/internal，原orc_fixture不可达；initial-check.log记录ORC live文件不存在。当前裸卷为doris-fe-meta/hive-metastore/hdfs-data，旧lucy-orc-uat_*卷仍保留但未挂载复用；详见volume-fingerprint.json。

复用维护项目`lucy-uat-mj/20-datasets/orc-raw-detail`的现存生成文件，20个ORC文件全部SHA校验一致，没有重新造数或重灌site。维护02-seed.py只读保留源哈希；restricted-seed-wrapper.py省略共享/warehouse、/tmp、/tmp/hive的mkdir/chmod，并把两个独立ORC数据库LOCATION约束到/fixtures/hezhou-orc-v1/databases。

首轮受限setup补齐live、v1快照和fixed后，因Hive不能创建专属数据库路径失败（setup.log）；原wrapper已冻结为restricted-seed-wrapper-v1.py。重试只为两个专属数据库目录准备hive:hive所有权和755权限，保留所有已存在文件并逐个复核哈希，然后继续登记两个ORC库和orc_fixture。没有修改site catalog/库/表或Lucy运行配置，也没有启停共享服务。

setup-retry.log为维护脚本内置完整检查结果：20个ORC文件的live/fixed/snapshot三份SHA匹配、fixed文件对fixture_reader不可写、11张表在live/fixed共22个视图的实际SELECT行列/分区/多重集一致。HDFS三处均为21文件、811856字节（包含Parquet正控）；fixed目录555，快照v1可读，详见hdfs-proof.json。无需重复执行同一完整检查。

独立于维护脚本，six-full-oracles.json按冻结原题的六类范围实际SELECT，依次取得1706、3411、205、14、8458、15254行，全部投影匹配且未触护栏。first-oracle-after-registration另证明单分区1706×9、205条pkg=NULL和1条完全重复行。原始结果行只在内存计算后丢弃。

site-before.json与site-after.json的两个代表对象DDL哈希、行数、列和多重集哈希完全一致；site原名主表同日为3行，注册ODS指定两日为0行。此为代表对象保护证据，不冒称完整3034表逐一重新验收。原名site小样本与ORC边界大样本仍须分开判定。

结束清理由root统一负责：本子任务未down共享项目，保留named volumes，不down -v。
