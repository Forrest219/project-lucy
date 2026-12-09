// RWD-12 step 2 consistent snapshot: run inside the Lucy container via `node - <dir>` (stdin),
// cwd /app/webui. Online backup of the audit DB and the WAL access authority at one asOf.
const Database = require("/app/webui/node_modules/better-sqlite3");
const fs = require("node:fs");
const dir = process.argv[2];
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
(async () => {
  const asOf = new Date().toISOString();
  const pairs = [["/data/lucy/.ktx-ui/audit.sqlite", `${dir}/audit.sqlite`], ["/data/lucy/.lucy-access/access.sqlite", `${dir}/access.sqlite`]];
  const out = { asOf, files: [] };
  for (const [src, dst] of pairs) {
    const db = new Database(src, { readonly: true, fileMustExist: true });
    await db.backup(dst);
    db.close();
    out.files.push({ src, dst, bytes: fs.statSync(dst).size });
  }
  fs.writeFileSync(`${dir}/snapshot.json`, JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out));
})().catch((e) => { console.error(e.message); process.exit(1); });
