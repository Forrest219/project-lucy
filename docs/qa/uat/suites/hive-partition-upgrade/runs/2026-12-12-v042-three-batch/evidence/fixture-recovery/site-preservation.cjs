// Metadata and synthetic row digests only. Never persist result rows.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const mysql = require(path.join(process.cwd(), 'webui/node_modules/mysql2/promise'));
const output = process.argv[2];
if (!output || fs.existsSync(output)) throw new Error('Select a new output path');
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
(async () => {
  const connection = await mysql.createConnection({host:'127.0.0.1',port:19130,user:'root',
    supportBigNumbers:true,bigNumberStrings:true,dateStrings:true,rowsAsArray:true});
  const result = {capturedAt:new Date().toISOString(),localEndpoint:'127.0.0.1:19130',rawRowsPersisted:false,objects:[]};
  try {
    const [catalogs, fields] = await connection.query('SHOW CATALOGS');
    const names = fields.map(f=>f.name);
    result.catalogs = catalogs.map(row=>({name:row[names.indexOf('CatalogName')],type:row[names.indexOf('Type')]}));
    for (const [table, projection, filter] of [
      ['hive_jd.app.app_user_tail_dau_new_i_d','platform,pkg,group_id,dau,new_dau,start_pv,dt',"dt='2026-11-03'"],
      ['hive.ods.ods_ocpx_register','uid,clickid,registertime,stat_date',"stat_date IN ('2026-12-08','2026-12-09')"],
    ]) {
      const object={table};
      try {
        const [ddl]=await connection.query({sql:'SHOW CREATE TABLE '+table,timeout:15000});
        object.ddlSha256=sha(JSON.stringify(ddl));
        const [rows, meta]=await connection.query({sql:'SELECT '+projection+' FROM '+table+' WHERE '+filter+' LIMIT 100001',timeout:25000});
        object.rowCount=rows.length;object.headers=meta.map(f=>f.name);
        object.multisetSha256=sha(rows.map(row=>JSON.stringify(row)).sort().join('\n'));
        object.readable=true;
      } catch(error) {object.readable=false;object.error={code:error.code||null,errno:error.errno,sqlState:error.sqlState,message:String(error.sqlMessage||error.message).slice(0,1500)};}
      result.objects.push(object);
    }
  } finally {await connection.end();}
  fs.writeFileSync(output,JSON.stringify(result,null,2)+'\n');
  process.stdout.write(JSON.stringify({output,catalogs:result.catalogs,objects:result.objects})+'\n');
})().catch(error=>{process.stderr.write(JSON.stringify({errorType:error.name,code:error.code||null,message:String(error.message).slice(0,1000)}));process.exitCode=1});
