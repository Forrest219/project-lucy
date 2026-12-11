# 固定分区明细取全配置

适用于 REQ-0237 的 Parquet/keyset 和 [REQ-0244](../specs/lucy-20261211-hezhou-detail-gap-closure-spec.md) 新增 ORC 固定视图路径。普通 `lucy_query` 不依赖这份取全配置。配置缺失、资格不满足或视图改变时不能宣称取完，调用者仍可使用获授权预览。

## 准备

先确认实际 MCP 身份、已发布语义与运行执行代一致，来源是获授权的 Doris Hive 外表。Doris Catalog 必须绑定正确 HMS、HDFS authority、只读 reader，且 `file.meta.cache.ttl-second=0`。使用真实 `SHOW CREATE TABLE` 和 SELECT 检查实际格式，不能只凭扩展名。

将目标分区从命名 HDFS 快照导出为专用只读目录；快照和导出文件清单及 SHA256 必须逐项一致。reader 对导出文件、目录及全部父目录均不得有写权限。HMS 分区 LOCATION 必须指向该导出位置。活动分区、直接把快照路径当外表位置，以及仅声明冻结但没有文件证明的目录均不能取全。

配置文件通过 `LUCY_FROZEN_DETAIL_CONFIG` 注入，使用容器内绝对路径。文件仅由运维维护，不向模型提供路径或凭据。示例中的名称、地址、分区与摘要须替换为实际验证值：

```json
{
  "sources": [{
    "connectionId": "doris-hive",
    "sourceName": "detail",
    "hs2ConnectionId": "hive-reader",
    "metastoreUri": "thrift://hms:9083",
    "hdfsAuthority": "hdfs:8020",
    "reader": "detail_reader",
    "nameNode": "http://hdfs:9870",
    "dataNodes": ["http://hdfs:9864"],
    "partitionKey": "dt",
    "format": "orc",
    "pagingMode": "frozen_ordinal",
    "partitions": [{
      "value": "2026-11-03",
      "location": "hdfs://hdfs:8020/exports/v1/detail/dt=2026-11-03",
      "snapshotLocation": "hdfs://hdfs:8020/sources/.snapshot/v1/detail/dt=2026-11-03",
      "files": {"part-00000.orc": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}
    }]
  }]
}
```

`files` 的键是该分区目录内的文件名，值为真实文件 SHA256。来源绑定及每个来源的分区值不得重复，未知配置字段会被拒绝。连接密码使用现有 `file:/absolute/path` 引用，不把密码放进此配置。

## 分页方式

- 省略 `format`、`pagingMode` 仍分别为 `parquet`、`keyset`，已有配置与续取视图摘要保持兼容。keyset 对完整结果验证键非空、唯一及类型资格；语义 grain 不能替代实际验证。
- ORC 使用 `format=orc`。没有真实业务唯一键时可显式选择 `frozen_ordinal`，按全部物理列形成行值排序，保留 NULL 与完全重复行的次数。序号不是业务主键，只对绑定固定视图有效。
- 序号模式还要求调用者有权使用全部排序列；只请求部分输出列不能绕过隐藏列授权。FLOAT/DOUBLE、二进制、复杂类型不具备该模式资格。两级分区取全尚未开放；合法普通分区预览继续可用。
- 大结果通过 `lucy_fetch_detail` 续取；只有 `complete=true` 才算取完。预览的1000/10000围栏仍由服务端身份决定。宽页自动缩批，单行过宽明确未完成，不丢列或跳行。

## 验证与运维

在仓库中执行静态检查：

```sh
node --import ./webui/node_modules/tsx/dist/loader.mjs webui/scripts/check-frozen-detail-config.mts /absolute/path/config.json
```

静态通过仅证明配置形态正确。必须用真实身份执行 `tools/list`、取全首批/续取，再与同范围 Doris SELECT 的实际行数组核对累计行数、列序与多重集。每页重验授权、发布代、HMS位置和文件证明；变化后旧任务必须停止，恢复后建立新任务，不能复用失效视图凭据。

连接配置变化后按环境生命周期重建执行进程；语义重索引不保证上游连接对象已重新读取。字段曝光和角色权限变更必须走正式发布/授权保存路径，不能仅修改磁盘草稿后推断运行态已生效。

本机可复现入口见 [ORC 夹具](../qa/uat/suites/hive-partition-upgrade/fixtures.md#req-0244-orc-持久夹具)。本功能验收不替代全局 UAT-MIP、正式 amd64 制品门禁和实际交付验证。
