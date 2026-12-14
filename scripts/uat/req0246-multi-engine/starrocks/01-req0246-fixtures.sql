-- REQ-0246 UAT fixtures (StarRocks all-in-one, linux/amd64).
--
-- Chinese / whitespace column names are intentional: they exercise the
-- `dialectHint.nonAsciiColumns` contract. `身份证号` is the sensitive column
-- excluded by the field-exposure ledger; it must never appear in any hint.
--
-- `wide_cn` has 55 non-ASCII columns to prove the <=50 / <=4 KiB truncation
-- contract. Rows are intentionally empty; only metadata is under test.

CREATE DATABASE IF NOT EXISTS `lucy_demo`;
USE `lucy_demo`;

DROP TABLE IF EXISTS `orders`;
CREATE TABLE `orders` (
  `id` INT NOT NULL,
  `region` VARCHAR(32) NOT NULL,
  `amount` DECIMAL(18, 2) NOT NULL,
  `中文列名` VARCHAR(64) NULL,
  `含 空格列` VARCHAR(64) NULL,
  `身份证号` VARCHAR(64) NULL
) ENGINE=OLAP
DUPLICATE KEY(`id`)
DISTRIBUTED BY HASH(`id`) BUCKETS 1
PROPERTIES ("replication_num" = "1");

INSERT INTO `orders` (`id`, `region`, `amount`, `中文列名`, `含 空格列`, `身份证号`)
VALUES
  (1, 'East', 100.00, '甲', 'A B', '110101199001010011'),
  (2, 'West', 200.00, '乙', 'C D', '110101199001010022');

DROP TABLE IF EXISTS `wide_cn`;
CREATE TABLE `wide_cn` (
  `id` INT NOT NULL,
  `中文列_1` VARCHAR(64) NULL,
  `中文列_2` VARCHAR(64) NULL,
  `中文列_3` VARCHAR(64) NULL,
  `中文列_4` VARCHAR(64) NULL,
  `中文列_5` VARCHAR(64) NULL,
  `中文列_6` VARCHAR(64) NULL,
  `中文列_7` VARCHAR(64) NULL,
  `中文列_8` VARCHAR(64) NULL,
  `中文列_9` VARCHAR(64) NULL,
  `中文列_10` VARCHAR(64) NULL,
  `中文列_11` VARCHAR(64) NULL,
  `中文列_12` VARCHAR(64) NULL,
  `中文列_13` VARCHAR(64) NULL,
  `中文列_14` VARCHAR(64) NULL,
  `中文列_15` VARCHAR(64) NULL,
  `中文列_16` VARCHAR(64) NULL,
  `中文列_17` VARCHAR(64) NULL,
  `中文列_18` VARCHAR(64) NULL,
  `中文列_19` VARCHAR(64) NULL,
  `中文列_20` VARCHAR(64) NULL,
  `中文列_21` VARCHAR(64) NULL,
  `中文列_22` VARCHAR(64) NULL,
  `中文列_23` VARCHAR(64) NULL,
  `中文列_24` VARCHAR(64) NULL,
  `中文列_25` VARCHAR(64) NULL,
  `中文列_26` VARCHAR(64) NULL,
  `中文列_27` VARCHAR(64) NULL,
  `中文列_28` VARCHAR(64) NULL,
  `中文列_29` VARCHAR(64) NULL,
  `中文列_30` VARCHAR(64) NULL,
  `中文列_31` VARCHAR(64) NULL,
  `中文列_32` VARCHAR(64) NULL,
  `中文列_33` VARCHAR(64) NULL,
  `中文列_34` VARCHAR(64) NULL,
  `中文列_35` VARCHAR(64) NULL,
  `中文列_36` VARCHAR(64) NULL,
  `中文列_37` VARCHAR(64) NULL,
  `中文列_38` VARCHAR(64) NULL,
  `中文列_39` VARCHAR(64) NULL,
  `中文列_40` VARCHAR(64) NULL,
  `中文列_41` VARCHAR(64) NULL,
  `中文列_42` VARCHAR(64) NULL,
  `中文列_43` VARCHAR(64) NULL,
  `中文列_44` VARCHAR(64) NULL,
  `中文列_45` VARCHAR(64) NULL,
  `中文列_46` VARCHAR(64) NULL,
  `中文列_47` VARCHAR(64) NULL,
  `中文列_48` VARCHAR(64) NULL,
  `中文列_49` VARCHAR(64) NULL,
  `中文列_50` VARCHAR(64) NULL,
  `中文列_51` VARCHAR(64) NULL,
  `中文列_52` VARCHAR(64) NULL,
  `中文列_53` VARCHAR(64) NULL,
  `中文列_54` VARCHAR(64) NULL,
  `中文列_55` VARCHAR(64) NULL
) ENGINE=OLAP
DUPLICATE KEY(`id`)
DISTRIBUTED BY HASH(`id`) BUCKETS 1
PROPERTIES ("replication_num" = "1");

CREATE USER IF NOT EXISTS 'lucy_ro'@'%' IDENTIFIED BY 'LucySr!Req0246Uat9';
GRANT SELECT ON `lucy_demo`.* TO 'lucy_ro'@'%';

-- Keep an explicit probe row so a simple SELECT proves the account works.
SELECT COUNT(*) AS orders_rows FROM `lucy_demo`.`orders`;
