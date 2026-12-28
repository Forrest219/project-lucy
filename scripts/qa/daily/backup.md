# REQ-0327 加密预备份与静止点增量恢复

对应 [SC-03](../../../docs/specs/lucy-20261227-tencent-daily-deploy-continuous-qa-spec.md) 和 [TQ-04](../../../docs/qa/uat/suites/req0327-tencent-daily-qa/cases.md)。仅受信控制器可调用。程序不连接 Lucy 或外部数据库，不启动服务，不向现服写入。成功时 `switchAuthorized` 仍为 false。

## 准备条件

- 受审独立工具环境运行 Linux、Python ≥3.9 和 cryptography ≥42。保管 32 字节随机密钥，每次调用重新传递一个只读 FD，密钥不能放在参数、日志或归档目录中。两阶段用同一个密钥，另一个事务换新密钥。
- 宿主提供两个独立冻结的只读来源。旧服务运行时取得存储快照。保护入口、等待在途写终态、核实排空与旧服务正常退出后，取得静止点快照。快照来源的绝对路径必须由可信宿主登记。脚本校验设备号、根 inode、只读挂载、同设备可写别名、嵌套挂载和两遍清单。拒绝直接读取活跃 bind，普通只读 bind 不能证明其他入口停止写入。Linux 挂载检查只覆盖当前挂载命名空间，冻结必须由独立设施证明。
- 私有归档父目录和单次空白、独立加密的恢复目录均须属本账号、权限 0700。不得在源目录内存放。恢复空间按**还原后总量**的两倍另加 256 MiB，另计小文件、临时 SQLite、系统余量、镜像、两期归档和其他恢复点。例，逻辑量 4.8 GiB 时恢复目录至少约 9.85 GiB，预备份和最坏增量各需约 4.8 GiB，不能仅凭同一磁盘剩余 18 GiB 放行。工具限制单期逻辑量和单包各 16 GiB，最多 18 万记录。
- 策略独立保管，沿用 restore_guard.py 的 `validate_policy` 和 `anchor_identity`。按真实快照指定 `sourcePathHash`，增设 `snapshot` 对象，字段为 `device`、`inode`、`frozen`、`encryptedScratch`。前两项来自已核对来源，后两项必须有可信宿主证明且均为 true。程序不自行启用存储加密。配置、授权、密钥引用由独立清单提供摘要和属主权限。所有 SQLite 均需入册，逐表冻结对应审计、持久任务等业务摘要和行数。外部水位、镜像可恢复性及旧版本读写兼容性还须按 restore_guard.check_receipt 校验独立签名。
- `prestop` 产生全量归档。第二份 `stopped` 策略指定前一次 `archiveSha256` 为 `baseArchiveSha256`，使用全新 challenge，同一事务、实例、版本、配置、外部依赖和控制对象。重新核验静止点业务摘要。脚本拒绝静默删除控制项、替换表或审计总行数回退。核对授权变化和业务历史连续性由可信控制器独立进行。

## 执行次序

每条命令示例的 FD 3 均由控制器单独继承。不要用 shell 明文传密钥。参数为审定的绝对路径。

```sh
python3 -B backup.py create --policy "$P0" --key-fd 3 --source "$RO0" \
  --archive "$A0" --scratch "$SCRATCH"
python3 -B backup.py create --policy "$P1" --key-fd 3 --source "$RO1" \
  --archive "$A1" --scratch "$SCRATCH" --base-policy "$P0" --base-archive "$A0"
python3 -B backup.py verify --policy "$P1" --key-fd 3 --archive "$A1" \
  --scratch "$SCRATCH" --base-policy "$P0" --base-archive "$A0"
```

每次 create 都先验完整隔离还原，再以不可覆盖的硬链接发布并同步目录。脚本读完整来源，按文件内最多 1 MiB 的块复用已加密的基线数据，只写新增块和有序索引。增量包含整份新目录结构，删除文件不会复活。使用 cryptography AESGCM，索引和块均绑定独立策略摘要。先验索引、基线摘要和各块，再解包到隔离目录。保留全量与增量两包及对应的独立策略和密钥，缺任一项应阻断。格式与旧单包不同，使用 backup.verify 复核，原 restore_guard.check_receipt 接收实测结果。

验证阶段检查全部恢复文件、权限、WAL、SQLite 完整性、外键和指定业务表。Python 的 `with backup.isolated_restore(archive, scratch, key, policy, base_archive=..., base_policy=...) as root` 仅在验证后暴露临时副本，退出时清场。需要试写时只在已授权隔离环境关闭外部连接、限制权限，并在退出前终止所有打开副本的客户端。禁止用副本覆盖现服。中断残留目录须隔离，不能自动删掉再签发成功。

增量减少归档写入，完整遍历和数据库复核仍有成本。切换前须用实际规模校准，计入 180/300 秒共同预算、恢复预留和计时中断处理。无法证明时间或容量须保持旧服务。主机仅有 ext4 可写 bind、cryptography 41、缺独立冻结源或密钥托管时，本工具不能签发实机恢复证明。

## 离线验收

运行 `python3 -B -m unittest discover -s scripts/qa/daily -p 'test_*.py' -v`。新增用例在临时合成 SQLite/WAL 夹具上还原、试读和试写，仅替换只读挂载观察，不替换实际加密、恢复和业务核验。另有未替换观察的真实写目录拒绝测试及模拟 Linux 嵌套挂载与别名负控。主控签名测试使用合成观察器，不能据此判定云端可切换。
