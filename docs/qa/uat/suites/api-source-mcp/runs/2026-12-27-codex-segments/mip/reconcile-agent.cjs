const Database=require("/app/webui/node_modules/better-sqlite3");
const db=new Database("/data/lucy/.ktx-ui/audit.sqlite",{readonly:true,fileMustExist:true});
const [start,end]=process.argv.slice(2);
const rows=db.prepare("select ts,tool,outcome,duration_ms as ms from access_log where julianday(ts) between julianday(?) and julianday(?) order by id").all(start,end);
db.close();
if (!rows.length || !rows.every(r=>/^[a-zA-Z0-9_/.-]{1,65}$/.test(r.tool)&&/^[a-z_]{1,48}$/.test(r.outcome))) throw Error("audit mismatch")
console.log(JSON.stringify({start,end,rows}));
