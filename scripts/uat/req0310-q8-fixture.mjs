// Executed by Node inside a disposable SQLite Compose project. No writes to
// the repository fixture, customer data, or an existing Q8 database.
import { DatabaseSync } from "node:sqlite";
import { closeSync, openSync, writeFileSync } from "node:fs";

if (process.env.LUCY_WEBUI_TEST_PROFILE !== "1" || process.env.LUCY_TEMPLATE_ROOT !== "/app/examples/sqlite-demo/project-template") {
  throw new Error("SQLite demo required");
}
const file = "/data/lucy/data/req0310.sqlite";
function table(i) { return "rs_source_" + String(i).padStart(4, "0"); }

if (process.argv[2] === "overlays") {
  const dir = "/data/lucy/config/semantic-layer/sqlite-demo";
  for (let i = 0; i < 3438; i++) {
    const name = table(i);
    writeFileSync(dir + "/" + name + ".yaml",
      "name: " + name + "\ngrain: [id]\nmeasures:\n  - name: row_count\n    expr: count(distinct id)\n",
      { flag: "wx" });
  }
} else if (process.argv[2] === "seed") {
  closeSync(openSync(file, "wx", 0o600));
  const db = new DatabaseSync(file);
  db.exec(`BEGIN;
    CREATE TABLE orders(order_id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL,
      region TEXT NOT NULL, amount INTEGER NOT NULL, note TEXT);
    CREATE TABLE people(region TEXT PRIMARY KEY, manager TEXT NOT NULL);
    INSERT INTO people VALUES ('East', 'Manager-East');
    WITH RECURSIVE
      batches(part,n) AS (VALUES (1,714),(2,874),(3,959),(4,955),(5,707),(6,201)),
      ids(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM ids WHERE i<959)
    INSERT INTO orders SELECT part*10000+i, part, printf('Group%02d', i%18), i%13+1,
      CASE WHEN i%11=0 THEN NULL ELSE replace(hex(zeroblob(20+part*3)), '0', 'x') END
      FROM batches JOIN ids ON i<=n;
    COMMIT;`);
  db.exec("BEGIN");
  const cols = Array.from({ length: 11 }, (_, n) => "col_" + n + " TEXT").join(",");
  for (let i = 0; i < 3438; i++) {
    db.exec("CREATE TABLE " + table(i) + "(id INTEGER PRIMARY KEY," + cols + ")");
  }
  db.exec("COMMIT");
  const truth = db.prepare("SELECT count(*) AS n, sum(amount) AS total FROM orders").get();
  if (truth.n !== 4410 || truth.total !== 30814) throw new Error("unexpected SQLite truth");
  db.close();
} else {
  throw new Error("Expected seed or overlays");
}
