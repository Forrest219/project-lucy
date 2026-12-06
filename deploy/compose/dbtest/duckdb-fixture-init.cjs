// dbtest DuckDB fixture 生成脚本（一次性，幂等：文件已存在则跳过）。
// 数据形状与 REQ-0115 D5 冻结真值一致：orders 6 行总额 600.00（East 3 行
// 300.00 / West 2 行 200.00 / North 1 行 100.00，含 note NULL 与冻结时间戳）、
// people 3 行。定位：dbtest 测试环境夹具，非 Spec 交付物。
// 运行环境：project-lucy 镜像内 node + KTX 自带 @duckdb/node-api（绝对路径 require）。
'use strict';

const fs = require('node:fs');
const { DuckDBInstance } = require('/usr/local/lib/node_modules/@kaelio/ktx/node_modules/@duckdb/node-api');

const FILE = '/fixtures/duckdb-dbtest.duckdb';
const TMP_FILE = `${FILE}.tmp`;
const FROZEN_TS = '2026-01-01 00:00:00';

function cleanupTmp() {
  for (const candidate of [TMP_FILE, `${TMP_FILE}.wal`]) {
    if (fs.existsSync(candidate)) {
      fs.rmSync(candidate, { force: true });
    }
  }
}

async function main() {
  if (fs.existsSync(FILE)) {
    console.log('fixture exists, skip generation');
    return;
  }

  cleanupTmp();

  const inst = await DuckDBInstance.create(TMP_FILE);
  const conn = await inst.connect();
  try {
    await conn.run(
      'CREATE TABLE orders(' +
        'order_id BIGINT, region VARCHAR, amount DECIMAL(18,2), ' +
        'note VARCHAR, created_at TIMESTAMP)'
    );
    await conn.run(
      'CREATE TABLE people(' +
        'person_id BIGINT, region VARCHAR, owner_name VARCHAR)'
    );
    const orders = [
      [1, 'East', '100.50', 'regular note', FROZEN_TS],
      [2, 'East', '150.25', null, FROZEN_TS],
      [3, 'East', '49.25', 'another note', FROZEN_TS],
      [4, 'West', '120.75', 'west note', FROZEN_TS],
      [5, 'West', '79.25', null, FROZEN_TS],
      [6, 'North', '100.00', 'north note', FROZEN_TS],
    ];
    for (const [id, region, amount, note, createdAt] of orders) {
      await conn.run(
        'INSERT INTO orders VALUES (?, ?, ?, ?, STRPTIME(?, \'%Y-%m-%d %H:%M:%S\'))',
        [id, region, amount, note, createdAt]
      );
    }
    const people = [
      [1, 'East', 'alice'],
      [2, 'West', 'bob'],
      [3, 'North', 'carol'],
    ];
    for (const row of people) {
      await conn.run('INSERT INTO people VALUES (?, ?, ?)', row);
    }
    const check = await conn.runAndReadAll(
      'SELECT count(*) AS n, sum(amount)::VARCHAR AS total FROM orders'
    );
    // node-api 整数列返回 BigInt，JSON.stringify 需要 replacer 兜底
    const stringify = (v) => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x));
    console.log('fixture check:', stringify(check.getRowObjects()));
  } catch (err) {
    try { conn.closeSync(); } catch {}
    try { inst.closeSync(); } catch {}
    cleanupTmp();
    throw err;
  }
  // @duckdb/node-api：closeSync 落盘 checkpoint 并释放文件锁（async close() 不存在）。
  conn.closeSync();
  inst.closeSync();
  fs.renameSync(TMP_FILE, FILE);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
