# 分区明细作者合同（Lucy 0.42 目标）

分区明细、NULL／重复、取全或固定视图任务需要本引用；普通指标配置只读相关段落。此材料指导生成候选，不授权改运行环境、客户配置、权限或密码。

## 三种任务分开

- **原始明细**：保留物理记录的多重集及重复次数，不添加业务度量、不用 COUNT／MAX／DISTINCT／GROUP BY 代替用户要的原始行。来源 grain 是业务粒度，不是唯一键证明。
- **预览**：以真实身份和 rowCap 的实际限额执行。1000／10000 是当前两类身份的预览围栏，不是累计取全上限；按回执披露已知边界。
- **取全**：只在工具可见且原来源具备稳定读视图资格时执行。按 resumeToken 续取、按 batchId 去重重放，只有 complete=true 称已取完。unsupported 时合法预览仍可用，原取全目标保持未完成。

## 作者应取得的依据

| 事实 | 合法依据／未知处理 |
|---|---|
| 物理表与列 | 实际 DDL／扫描，保留精确 connection、Catalog、schema、table、列序、类型、nullable；未知不由同名表或样本推断 |
| 连接默认库与来源 schema | 两者分别登记；同 Catalog 下已授权的跨 schema 来源可以合法使用，不以改默认库消除路由失败，也不把二者相等当成语义规范前提 |
| 物理分区 | DDL 的分区声明、值格式和已核对范围；日期字段名不证明分区 |
| 来源 grain | Owner 确认的事实粒度，统计值不为“凑唯一”入键；NULL／空串可属于合法业务桶 |
| 游标资格 | 在完整明确范围验证非空唯一及支持排序类型，grain 声明不代替真实验证 |
| 单位／时间／范围 | 业务日与快照日、时区、累计与日值、比例和可加性、停更／迁移覆盖分别说明；缺业务确认列待办 |

普通 overlay 按 Manifest 合成；带 table 的 standalone 上传文件必须自带全部物理列。维护既有工程先保留 effective Before、摘要和最小 diff，不因新模板批量加 row_count 或改 grain。

## 取全资产由运维证明

稳定视图要有实际格式、HMS LOCATION、HDFS 快照与只读导出文件的 SHA 一致、reader 对导出及父目录无写权限，以及对应来源／分区的配置绑定。作者不能通过写 grain、描述或 immutable=true 声明产生资格。

已验证非空唯一键可走 keyset；无业务唯一键的 ORC 仅在已验证固定视图上使用 frozen_ordinal。内部序号不是业务主键。隐藏排序列授权、FLOAT／DOUBLE、二进制／复杂类型、两级分区等限制按当前支持合同如实处理；不删列、跳行、改物理字段或放宽权限取得通过。

运维密码路径、HMS／HDFS 地址和固定读配置不写进模型可见的业务语义。仓库维护时以 docs/runbooks/frozen-detail-config.md 为配置正文；这份引用不代替该 Runbook 的真实验证。

## 物理材料静态对账

从本 Skill 实际目录运行 scripts/lint-semantic-yaml.py <候选目录> --physical-manifest <JSON> --connection-id <id> --json。默认模式 upload；既有工程候选用 --mode project，不要求普通 overlay 带 table 或新增 row_count。

JSON 是独立审阅输入，不是产品语义字段：

```json
{
  "schemaVersion": 1,
  "evidenceScope": "historical-source-ddl-not-current-runtime",
  "sources": [{
    "connectionId": "example-connection",
    "sourceName": "example_detail",
    "physicalTable": "example.example_detail",
    "status": "verified",
    "columns": [
      {"name": "dt", "type": "date", "nullable": false, "ordinal": 1},
      {"name": "amount", "type": "decimal(18,2)", "nullable": true, "ordinal": 2}
    ],
    "partitionKeys": ["dt"]
  }]
}
```

verified 只表示材料提供者声明已取得对应证据，并不证明今天运行态。脚本比较可知物理列和可映射类型；同名多连接需消歧，未提供契约或 status=unknown 时明确 WARN／coverage。静态报告不能证明实际 DDL、唯一性、行数、固定视图或客户端消费。

## 交付出口与恢复

依次分列静态检查、引用／物理材料覆盖、业务确认、正式发布读回、执行代一致、原问数身份实际结果。静态 0 或 reindex 成功不等于用户可用。已知输入按建议修正；发布和运维问题按 recovery 的 owner／action／phase／executionStatus 处理，结果未知不假称完成，不无限重试确定性错误。

Wiki 用 allowed_roles，业务 Skill 用 roles_allowed，两者都需要实际发布状态和同一 Role 的工具通道。原请求拒绝与建议成功分列，不将建议路径回填为原请求成功。
