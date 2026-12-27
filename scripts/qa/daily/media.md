# REQ-0327 恢复介质规划与异机数据复核

对应 SC-03、TQ-03、TQ-04。使用 [归档与策略格式](backup.md) 和 [控制器](host.md)。本工具只检查数据层。所有输出均不授予切换许可。实机还须证明存储快照一致、业务权限可用、外部依赖可逆、旧程序兼容和时间预算充足。

## 在服机只读预检

受审运维环境通过 `python3 -I -B media_preflight.py` 执行，可经只读 SSH 作业把文件作为 Python 程序传入标准输入。使用 Linux 系统 Python，不安装包。退出 2 表示阻断，0 仅表示可见元数据符合预期。枚举 /home/ubuntu/lucy/customer-config 的目录、大小、权限及扩展属性，不打开客户文件读取内容，不输出文件名。快照检查点约定为 /mnt/lucy-daily/prestop。另查 /var/lib/lucy-daily 及其 scratch、/etc/lucy-daily/backup.key 的元数据和系统 cryptography 版本。缺目标目录时用最近的已存在父目录估算容量，同时保留缺目录阻断。工具未证明数据冻结、临时卷加密、密钥托管或独立恢复结果。

单 ext4 根分区尚未提供原子快照。不能冻结在服根盘，不能把只读 bind、活库复制或多次扫描当作独立恢复点。可在维护前由存储管理方提供受审的独立只读快照，并校验同设备无可写别名、无嵌套挂载、快照与外部依赖水位一致。服务停止后的第二个静止点仍需单独获得，提前实测其生成、挂载和增量恢复耗时。不可在预算内完成则保留原服务。不要额外运行一套 Lucy。

## 规划数值

- 按当前清单、无去重和最终规模不增长估算。每阶段计入逻辑数据、归档头、每块加密开销和完整索引。scratch 按 2 倍逻辑量加目录项分配余量。两目标同盘只加一次 256 MiB 预留，分盘时各留一份。还要另计源快照、旧镜像、未来增长、文件系统开销与服务运行余量。
- 单包最坏估算 `oneArchiveUpperBytes`。同盘总规划 `sharedFsNeededBytes`，分盘分别参考 `archiveFsNeededBytes` 和 `scratchFsNeededBytes`。这些是规划量，无权证明现场容量充足，也不代表实际最小占用。若 scratch 放在独立加密盘，运行前在真实挂载后重测即可。
- 已有实测全量归档时，可用 `project_after_baseline(final_sizes, archive_fs, scratch_fs, measured, changed_bytes)` 估计后续增量。文件系统空闲空间须在全量归档落盘后重新读取。changed_bytes 是新增或改变的明文块总量，含元数据块。额外空间按该量加全部记录开销和索引，再加最终恢复空间，已分配的实测基线无需第二次扣减。历史增量不保证未来上界。结果固定 ESTIMATE_ONLY，不改变原保守阻断项。

## 受信独立恢复机

在隔离的 Linux 恢复机上预置专用工作区，禁止连接客户数据源或挂载在服数据。仅接收已授权的加密归档和独立控制清单。主机与签名公钥通过独立渠道登记。机器标识摘要只用于检测错机，不能独立抵抗被攻破的宿主。使用不同的 32 字节归档密钥和独立 Ed25519 签名种子。禁止拿测试密钥或候选主机的本地备份密钥代替托管取回演练。

1. 在 /opt/lucy-daily 安装已审查的 media_restore.py、media_preflight.py、backup.py 和 restore_guard.py。要求 Python ≥3.9、cryptography ≥42。程序、配置及工作目录由 root 管理，目录 0700，配置与密钥文件 0600。
2. 工作区 /var/lib/lucy-daily-recovery 的 volume 是独立直接挂载的 dm-crypt 文件系统，禁止其他挂载别名。其 scratch 子目录必须私有且空白。只支持该明确验证过的 Linux 介质配置。关闭或加密交换与崩溃转储，核验隔离与磁盘保管责任。不得用符号链接替代卷或把 scratch 指向在服路径。
3. 执行 `python3 -I -B /opt/lucy-daily/media_restore.py inspect`，将 recoveryHost 和 scratchIdentity 交独立保管者核准。主机摘要为 SHA-256 对去掉首尾空白的 /etc/machine-id 原始字节计算。恢复机必须不同于源机，且两端身份与公钥固定在受信登记中。
4. 工作区 prestop 是全量加密归档。复核增量时额外提供 stopped。/etc/lucy-daily 的 media-policy.json 是当期完整受审策略，增量时 media-base.json 是同轮全量策略。recovery.key 和 recovery.pub 是恢复机独立 Ed25519 原始密钥。media-restore.json 由独立方提供 sourceHost、recoveryHost、scratchIdentity、policySha256、archiveSha256。摘要来源必须和归档传送渠道独立。
5. 由保管者通过只读 FD 3 传入从托管取回的 32 字节归档密钥，运行 `python3 -I -B /opt/lucy-daily/media_restore.py verify`。独占锁下解密实际归档，按 backup.verify 核对 SQLite/WAL、完整性、外键、关键表、配置与授权文件摘要及属主权限。验证清场和介质身份不变后签发 OFFLINE_DATA_RESTORED。失败或中断保全现场，禁止自动清理后补签。
6. 原机用 `media_restore.verify_receipt(envelope, policy, archive_sha, verifier_public, expected_host, now_ms)` 校验签名、原机与异机身份、完整策略和挑战、基线、归档摘要以及 300 秒有效期。公钥为独立预置的原始公钥。只对本次归档有效。运行期应用级角色权限、业务写兼容与外部系统副作用另验。

离线测试执行 `python3 -B -m unittest discover -s scripts/qa/daily -p test_media.py -v`。测试实际执行加密全量和增量恢复及签名校验，主机身份、密钥托管和加密挂载为隔离夹具。不得据此签收 TQ-04。
