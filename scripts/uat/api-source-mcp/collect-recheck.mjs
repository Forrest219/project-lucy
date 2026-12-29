// Aggregate only the fixture's deterministic, redacted observations. Never include raw errors or logs.
import {readFileSync,writeFileSync,mkdirSync} from "node:fs";
import {join} from "node:path";
const out=process.argv[2];
if (!out) throw Error("output directory required");
const fixture="inbox/uat-api-source-mcp/";
const read=path=>readFileSync(path,"utf8");
const secrets=["qa-key","webui-bootstrap-token","trial-only-key","service-key"].map(n=>read(fixture+n).trim());
secrets.push(JSON.parse(read(fixture+"owner.json")).password,...Object.values(JSON.parse(read(fixture+"tokens.json"))));
const groups={
  "upgrade":["db1","gate0","db_upgrade_off","db_upgrade_enabled","db_active","gate1","db_c6off","c6off","c6gateoff","db_c6restored","c6restored","db_c6suppressed","db_c6split","db_c6splitactive","c6splitgate","splitwal0","splitwarm","splitwal1","db_splitoff","splitoff","db_splitrestore","splitrestore","splitwarm2","splitwal2"],
  "c5":["trial1","governance0","matrix0","stale0","nullable1","journey0","audit0","export0"],
  "c6-ordinary":["c6trial","c6ordinary","c6matrix","c6stale","c6nullable","c6journey","c6audit","c6markers","c6retention","c6export","c6suppressed","c6offretention","c6offexport"],
  "c6-split":["c6splitexport","c6split","splittrial","splitmatrix","splitstale","splitnullable2","splitjourney","splitaudit","splitmarkers","splitretention","splitexport","splitrepeat","splitrepeatretention"],
};
mkdirSync(out,{recursive:true});
for(const [group,names] of Object.entries(groups)){
  const lines=[];
  for(const name of names){
    const records=read("observations/"+name+".log").trim().split("\n").map(s=>JSON.parse(s));
    if(!records.length || records.some(r=>r.ok===false || r.verified===false))throw Error("unexpected result "+name);
    for(const row of records.filter(item=>item.locations)){
      const repeat=name==="splitrepeatretention";
      const allowed=repeat?1:0;
      if(row.hits.credential || row.hits.hidden || row.hits.cursor || row.hits.suppressed ||
        row.hits.visible!==allowed || row.hits.repeat!==allowed ||
        !row.locations.input?.["access_log.args_exec"] || !row.locations.question?.["conversation_turns.question_text"] ||
        (repeat && row.locations.visible?.["conversation_turns.question_text"]!==1) ||
        (name==="c6offretention" && (row.previewOn || !row.suppression)))throw Error("retention "+name);
    }
    for(const item of records)lines.push(JSON.stringify({run:name,...item}));
  }
  const data=lines.join("\n")+"\n";
  if(secrets.some(secret=>!secret||data.includes(secret)))throw Error("redaction");
  writeFileSync(join(out,group+".jsonl"),data);
  console.log(group,lines.length);
}
