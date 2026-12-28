import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { ApiSourceError } from "./contract.js";

function hash(value:string) { return createHash("sha256").update(value).digest("hex"); }
function busy(): never { throw new ApiSourceError("source_busy"); }

/** Both split planes spend one instance budget. The ephemeral coordinator
 * contains only opaque capacity leases and token counters. No business data,
 * URLs, credentials, pagination state or active SQLite transaction span I/O. */
async function openBudget() {
  const instance = hash(process.env.LUCY_API_TARGETS_FILE ?? "");
  const folder = join(process.env.LUCY_IPC_RUNTIME_DIR || tmpdir(), "lucy-api-slots-" + instance);
  await mkdir(folder, { recursive:true, mode:0o700 });
  const dir=await lstat(folder);
  if (!dir.isDirectory() || (dir.mode & 0o077)!==0 || dir.uid !== process.getuid?.()) busy();
  return new Database(join(folder,"budget.sqlite"),{timeout:20});
}

export async function acquireLease(connection: string, subject: string, expires: number) {
  let db: Database.Database | undefined;
  const key=randomUUID(), source=hash(connection), principal=hash(subject);
  try {
    db=await openBudget();
    const coordinator=db;
    coordinator.exec(`
      CREATE TABLE IF NOT EXISTS leases (
        id TEXT PRIMARY KEY, source TEXT, principal TEXT, expires INTEGER, UNIQUE(source,principal)
      );
      CREATE TABLE IF NOT EXISTS bucket (source TEXT PRIMARY KEY, balance REAL, seen INTEGER);
    `);
    coordinator.transaction(()=>{
      const now=Date.now();
      coordinator.prepare("DELETE FROM leases WHERE expires<=?").run(now);
      const count=coordinator.prepare("SELECT COUNT(*) AS active, SUM(source=?) AS matching FROM leases")
        .get(source) as {active:number; matching:number};
      if (count.active>=8 || count.matching>=2) busy();
      coordinator.prepare("INSERT INTO leases VALUES(?,?,?,?)").run(key,source,principal,expires);
    }).immediate();
    return {
      charge() {
        try {
          coordinator.transaction(()=>{
            const now=Date.now();
            if (expires <= now) throw new ApiSourceError("source_timeout");
            coordinator.prepare("DELETE FROM bucket WHERE seen<=?").run(now-1000);
            const state=coordinator.prepare("SELECT balance,seen FROM bucket WHERE source=?")
              .get(source) as {balance:number;seen:number} | undefined;
            const available=state ? Math.min(5,state.balance+Math.max(now-state.seen,0)/200) : 5;
            if (available<1) busy();
            coordinator.prepare("INSERT OR REPLACE INTO bucket VALUES(?,?,?)").run(source,available-1,now);
          }).immediate();
        } catch (e) {
          if (e instanceof ApiSourceError) throw e;
          busy();
        }
      },
      release() {
        try {
          coordinator.prepare("DELETE FROM leases WHERE id=?").run(key);
        } catch { /* lease expires by the hard deadline even after a crash */ }
        finally { coordinator.close(); }
      }
    };
  } catch {
    db?.close();
    return busy();
  }
}
