# REQ-0327 独立加密恢复介质接入

配合 [介质规划](media.md) 与 [独立恢复验证器](media_restore.py)，对应 SC-03 和 TQ-04。该工具供独立运维环境在已有设备上核对条件。它不会解锁、格式化、挂载、停用交换空间或修改在服数据。所有结果均保留 switchAuthorized=false。

## 1　只读盘点

在两台已确定身份的 Linux 宿主分别运行。只读模式可以从标准输入执行。

```sh
python3 -I -B media_attach.py inventory
```

- INVENTORY_ONLY 仅说明枚举完成。host 与 encryptedVolumes 分别是主机身份和可识别加密映射的摘要，只在受保护作业内使用。须用可信资产清单另行确认源主机、独立恢复机和各自的卷，不能自动选取首个设备。空集合、查不到映射或无法识别可信卷时没有可接入介质。
- swap.active 是活动交换项数，bytes 为总字节，unverified 为无法核准 dm-crypt 保护的项数。停用或迁移在服 swap 的风险须由宿主运维在独立变更中评估。存在未核验项将阻断接入。崩溃转储、独立管理权限及交换设备的实际加密算法和密钥保管另验。
- 当前配置支持 Linux 可见的直接 dm-crypt 映射。通过 sysfs 核对 CRYPT 前缀和摘要，使用 dmsetup status 核对 crypt 覆盖整个映射；不会请求密钥或设备映射表。追溯分区和映射底盘，拒绝与系统、归档及源数据同一宿主可见底盘的介质。云资源的物理隔离还须由运营方证明。
- macOS FileVault、APFS 加密外接盘、云厂商透明加密、fscrypt、容器共享目录都无法满足当前 Linux 验证器的这组实测接口。不能把原生平台的加密状态折算为通过。若需其他加密平台，须独立提供可验证的隔离、加密、交换空间和恢复身份合同，并同步恢复验真程序。

## 2　由运维预置独立介质

使用同一轮 media_preflight.inventory 与 capacity 的规划值。每台主机给归档预留 archiveFsNeededBytes，独立加密临时盘各预留 scratchFsNeededBytes 及至少 files + directories + 8 个可用 inode，并为数据变化及快照单独留余量。准备目录时需要额外一个 inode。源机归档与 scratch 分开，异机也分开。恢复机不得运行或挂载在服实例。卷和工作根均要求 root 私有 0700。

|角色|已有工作根|运维提供的专用加密读写挂载|
|---|---|---|
|source|/var/lib/lucy-daily|直接挂载到工作根的 scratch 目录，卷根必须为空|
|source 的 ext4 兼容方案|同上|直接挂载到 /var/lib/lucy-daily-source，使用该卷的私有 scratch 子目录，由运维将此子目录单独绑定至工作根的 scratch。仅此别名允许，禁止用它充当独立冻结快照|
|recovery|/var/lib/lucy-daily-recovery|直接挂载到工作根的 volume，使用该卷的私有 scratch 子目录，禁止其他别名|

准备子目录时卷上只能已有私有空 scratch 或私有空 lost+found。不得为了通过检查删除原卷内容。既有私有空 scratch 会原样复用。

## 3　配置与复验

由受信运维在 /opt/lucy-daily 预装审查后的程序，当前主机未具备条件时仅执行盘点。下例中的角色为 source 或 recovery。卷摘要按角色分别填入。命令参数来自独立核定清单，不含密钥。

```sh
python3 -I -B /opt/lucy-daily/media_attach.py inspect "$ROLE" \
  --source-host "$SOURCE_HOST" --volume "$VOLUME_ID" \
  --bytes "$SCRATCH_BYTES" --inodes "$SCRATCH_INODES"
```

仅当已授权准备、返回 scratch-not-prepared 且确认是上表使用子目录的专用挂载时，使用相同参数将 inspect 改为 prepare。唯一写入是通过已核对的目录描述符新建 0700 的 scratch 子目录。若 source-bind-required，须由运维在既定源端完成该私有子目录的绑定，然后再次 inspect。其他失败保留现场。命令不清理未知目录。

SCRATCH_CHECKED 仅说明此次介质检查通过。归档前、还原前和操作完成后均需重验主机及卷。异机的 scratchIdentity 须与 media_restore.py inspect 对应。后续仍须在独立恢复机取回受托密钥、实测已签名归档和增量恢复，核实权限、外部效果、源服务停机预算与异机签名。仅有介质检查不得放行升级。

本地隔离测试使用临时目录和模拟的块设备、挂载表、交换空间及身份。命令为 `python3 -B -m unittest discover -s scripts/qa/daily -p 'test_media*.py' -v`。
