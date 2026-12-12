import {readDirectConnectionConfig} from '/app/webui/server/catalog-show.ts';
import {createConnection} from '/app/webui/node_modules/mysql2/promise.js';
(async()=>{
  const records=[];
  for(const id of ['hive-jd','finance']){
    let config;
    try{config=await readDirectConnectionConfig('/data/lucy',id);}catch(e){records.push({connectionId:id,configurationReadable:false,errorCode:(e as {code?:string}).code||'CONFIGURATION_ERROR'});continue;}
    const results=[];
    for(const [variant,password] of [['as_copied',config.password],['single_line_ending_removed',config.password.replace(/\r?\n$/,'')]]){
      let c;
      try{c=await createConnection({host:config.host,port:config.port,user:config.user,password,connectTimeout:5000});await c.query('SELECT 1');results.push({variant,authenticated:true});}
      catch(e){results.push({variant,authenticated:false,errorCode:(e as {code?:string}).code||'CONNECTION_ERROR'});}
      finally{if(c)await c.end();}
    }
    records.push({connectionId:id,configurationReadable:true,generatedFixtureHasSingleTrailingLineEnding:/^[a-f0-9]{48}\r?\n$/.test(config.password),results});
  }
  console.log(JSON.stringify({purpose:'Read-only local SELECT 1; credential bytes never emitted',records}));
})();
