# 行级策略 SQL 条件夹具

按[环境档位 §0](../../scale-baseline.md)选 lean，复用已有隔离 named volume，小批量自建。显式使用 `docker compose -f deploy/compose/<file>.yml -p <project>` 管理本次会话，一次性任务用 `run --rm`，结束用相同文件和项目名 `down`，保留卷。不得接入业务库。MIP 依其自身套件选档。

## 独立真值

在 MySQL 与 Hive 分别准备单表，主夹具为下列维度的笛卡尔积。按所列顺序从 0 编号，最后一列变化最快，每个组合一行。有唯一整数 id 与常量 1 用于计数。Hive 将 batch 映射为实际可验证的字符串分区键，查询单独指定分区。主夹具不使用大小写碰撞或尾随空格。

| 字段 | 按顺序排列的值 |
|---|---|
| channel_name | GDT、OCEAN、NEW、NULL、空字符串 |
| account_id | xxxxx、other、NULL |
| region | CN、US |
| team | A、B |
| batch | '1'、'2' |

共 120 行，id 从 1 起。按下式在测试端生成期望集合，禁止复用待测解析器或从返回结果倒推。

```text
id = 1 + ((((channelIndex * 3 + accountIndex) * 2 + regionIndex) * 2 + teamIndex) * 2 + batchIndex)
granted = (channelIndex in {2, 4}) or (accountIndex == 0)
expected = granted and regionIndex == 0 and teamIndex == 0 and batchIndex == 0
```

| 条件 | 可见行数 | 关键断言 |
|---|---:|---|
| 仅示例策略 | 72 | 独立全表参考，Hive 按两个显式分区分别查询再合计 |
| 再加模板 CN | 36 | 包括例外账号也受地区限制 |
| 再加个人限制 A | 18 | 例外不能绕过团队限制 |
| 再筛第 1 批 | 9 | id 为 1、25、49、57、65、73、97、105、113，例外账号占 5 行 |
| 上一行再筛 GDT | 1 | 只剩 id 1。再加账号 other 后没有可见行 |
| 同时获授另一全部行角色，仍限 A 和第 1 批 | 30 | 地区模板随原角色被并集吸收，个人限制继续生效 |

## 对照身份与边界数据

- 分离治理写、治理只读、目标问数、无表权限、其他全行角色和仅旧策略身份。报告使用既有执行身份。串行变更时记录每步授权版本及重置动作。
- 在另一连接或 Schema 的同名来源放置不同哨兵 id，验证身份隔离。另建边界表覆盖单引号、反斜杠、前导零、空白、大小写、重复投影值与数据类型。引擎差异以独立只读基准查询记录，不能混入 120 行主夹具。
- 准备单组正向、带模板的两组策略、仅排除、不可转换策略和撤权后检查点。证据仅保留合成值、摘要和脱敏回执，不记录令牌。
