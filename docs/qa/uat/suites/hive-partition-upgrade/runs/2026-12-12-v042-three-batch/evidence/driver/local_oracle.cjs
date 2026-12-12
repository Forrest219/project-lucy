// Local-only, single read-only query transport. Raw rows stay on the private pipe
// to driver.py and must never be redirected into a report.
const fs = require('node:fs');
const path = require('node:path');

(async () => {
  const sql = fs.readFileSync(0, 'utf8').trim();
  if (!/^SELECT\b/i.test(sql) || /;|\b(?:INTO|OUTFILE|DUMPFILE|LOAD_FILE|SLEEP|BENCHMARK)\b/i.test(sql)) {
    throw new Error('Only one bounded SELECT is accepted');
  }
  const repo = path.resolve(__dirname, '../..');
  const mysql = require(path.join(repo, 'webui/node_modules/mysql2/promise'));
  const port = Number(process.env.LUCY_LOCAL_DORIS_PORT || '19130');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid local port');
  // The retained synthetic local FE uses the existing local root/no-password
  // transport. No customer credential store is read.
  const connection = await mysql.createConnection({
    host: '127.0.0.1', port, user: 'root', connectTimeout: 5000,
    supportBigNumbers: true, bigNumberStrings: true, dateStrings: true,
    decimalNumbers: false, rowsAsArray: true, multipleStatements: false,
  });
  try {
    const [rows, fields] = await connection.query({sql, timeout: 25000});
    process.stdout.write(JSON.stringify({rows, headers: fields.map(f => f.name),
      wireTypes: fields.map(f => ({name: f.name, type: f.columnType, decimals: f.decimals}))}));
  } finally { await connection.end(); }
})().catch(error => {
  // Only the explicitly selected local synthetic endpoint is reachable. Retain
  // useful engine diagnostics while excluding credential-like fragments.
  const message = String(error.sqlMessage || error.message || '')
    .replace(/(password|passwd|secret|token|authorization|access[_ -]?key)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]')
    .replace(/(https?:\/\/)[^\s/@:]+:[^\s/@]+@/gi, '$1[REDACTED]@')
    .slice(0, 2500);
  process.stderr.write(JSON.stringify({errorType: error.name, code: error.code || 'LOCAL_ORACLE_ERROR',
    errno: error.errno ?? null, sqlState: error.sqlState ?? null, message}));
  process.exitCode = 1;
});
