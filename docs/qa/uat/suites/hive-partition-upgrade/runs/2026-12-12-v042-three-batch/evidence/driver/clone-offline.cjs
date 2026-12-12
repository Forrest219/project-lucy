// Only for the offline, read-only fixture volume; destination is a fresh UAT fork.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const Database = require('/app/webui/node_modules/better-sqlite3');
const target = '/data/lucy';
if (!fs.existsSync('/baseline/ktx.yaml')) throw Error('Not a Lucy baseline');
if (fs.readdirSync(target).length) throw Error('Refuse nonempty test destination');
execFileSync('cp', ['-a', '/baseline/.', target]);
const pending = [target];
const checks = [];
while (pending.length) {
  const dir = pending.pop();
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, item.name);
    if (item.isDirectory()) { pending.push(file); continue; }
    if (!item.isFile() || /-(wal|shm)$/.test(file)) continue;
    const header = Buffer.alloc(16);
    const fd = fs.openSync(file, 'r');
    try { fs.readSync(fd, header, 0, 16, 0); } finally { fs.closeSync(fd); }
    if (header.toString() !== 'SQLite format 3\0') continue;
    // WAL replay/checkpoint is performed only on the copied database.
    const db = new Database(file, { fileMustExist: true, timeout: 5000 });
    try {
      const result = db.pragma('quick_check', { simple: true });
      if (result !== 'ok') throw Error('Copied SQLite failed integrity check');
      db.pragma('wal_checkpoint(TRUNCATE)');
      checks.push({ file: path.relative(target, file), quickCheck: result });
    } finally { db.close(); }
  }
}
const marker = path.join(target, '.v042-offline-test-clone');
fs.writeFileSync(marker, JSON.stringify({ at: new Date().toISOString(), checks }) + '\n', { mode: 0o600 });
fs.chownSync(marker, 10001, 10001);
console.log(JSON.stringify({ baselineReadOnly: true, offlineClone: true, checks }));
