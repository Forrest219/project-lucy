/**
 * FIX-ADPP-WIDE-TABLE. Emit SQL for a fresh, disposable lean database.
 * No connection, credential, DROP or overwrite. Keep the row oracle independent
 * of the profiling implementation. The extra text cells force the payload cap
 * even after every cell has been trimmed to 512 bytes.
 */
import { pathToFileURL } from "node:url";

export function fixtureSql(engine) {
  if (!["mysql", "postgres", "sqlite"].includes(engine)) throw new Error("Expected mysql, postgres or sqlite");
  const padding = Array.from({ length: 6 }, (_, i) => "memo_" + (i + 1));
  const columns = [
    "order_id INTEGER NOT NULL PRIMARY KEY",
    "customer_id INTEGER NOT NULL",
    "region VARCHAR(12) NOT NULL",
    "order_amount INTEGER NOT NULL",
    "empty_col INTEGER",
    "const_flag INTEGER NOT NULL",
    "raw_etl_batch_id INTEGER NOT NULL",
    "is_deleted INTEGER NOT NULL",
    "long_memo TEXT NOT NULL",
    ...padding.map(name => name + " TEXT NOT NULL")
  ];
  const memo = engine === "sqlite"
    ? "replace(hex(zeroblob(512)), '0', '界')"
    : "repeat('界', 1024)";
  const longMemo = engine === "sqlite"
    ? "replace(hex(zeroblob(1024)), '0', 'X')"
    : "repeat('X', 2048)";
  // Three 10-row sets and one 6-row set, with no engine-specific sequence.
  const seq = (n, alias) => "(" + Array.from({ length: n }, (_, i) => "SELECT " + i + " AS d").join(" UNION ALL ") + ") AS " + alias;
  const series = [seq(10,"u"), seq(10,"t"), seq(10,"h"), seq(6,"k")].join(" CROSS JOIN ");
  const expressions = [
    "n", "(n - 1) % 60 + 1",
    "CASE WHEN n % 2 = 0 THEN 'East' ELSE 'West' END",
    "n * 10", "NULL", "1", "n % 10", "n % 2", longMemo,
    ...padding.map(() => memo)
  ];
  return [
    ...["wide_orders_profile", "empty_orders_profile"].map(table =>
      "CREATE TABLE " + table + " (\n  " + columns.join(",\n  ") + "\n);"),
    "INSERT INTO wide_orders_profile SELECT " + expressions.join(", ") +
      "\nFROM (SELECT 1 + u.d + t.d*10 + h.d*100 + k.d*1000 AS n FROM " + series + ") AS orders_seed;",
    ""
  ].join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.write(fixtureSql(process.argv[2]));
}
