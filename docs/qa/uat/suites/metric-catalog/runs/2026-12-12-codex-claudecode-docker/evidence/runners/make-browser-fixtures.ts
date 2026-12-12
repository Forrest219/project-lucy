import { mkdir,writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { zipSync,unzipSync,strToU8,strFromU8 } from '../../webui/node_modules/fflate/esm/index.mjs';
import { buildMetricXlsxTemplate } from '../../webui/src/components/metrics/import/metric-xlsx.ts';
const dir=new URL('./browser-fixtures/',import.meta.url);await mkdir(dir,{recursive:true});
const escape=(value:string)=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const columns=['指标名称','英文标识','业务域','同义词','口径说明','业务公式','负责人'];
const data=Array.from({length:100},(_,index)=>[
  index===0?'00123':`UAT业务指标${String(index+1).padStart(3,'0')}`,
  `uat_metric_${String(index+1).padStart(3,'0')}`,
  index%2?'mcatimports_b':'mcatimports_a',
  index===1?'成交额，交易额;销售金额':`同义词${index+1}`,
  index===2?'包含中文、逗号,引号"与\n第二行说明':`第${index+1}条业务口径，独立确认统计范围。`,
  index===3?'=SUM(收入)-SUM(退款)':'收入减退款',
  '指标UAT'
]);
const rowXml=(row:string[],rowNumber:number,hidden=false)=>`<row r="${rowNumber}"${hidden?' hidden="1"':''}>${row.map((value,column)=>`<c r="${String.fromCharCode(65+column)}${rowNumber}" t="inlineStr" s="1"><is><t xml:space="preserve">${escape(value)}</t></is></c>`).join('')}</row>`;
const files=unzipSync(buildMetricXlsxTemplate([{domain:'mcatimports_a',display_name:'合成域A'},{domain:'mcatimports_b',display_name:'合成域B'}]));
files['xl/worksheets/sheet1.xml']=strToU8(strFromU8(files['xl/worksheets/sheet1.xml']).replace('</sheetData>',data.map((row,i)=>rowXml(row,i+2,i===3)).join('')+'</sheetData><autoFilter ref="A1:G101"/>'));
files['xl/workbook.xml']=strToU8(strFromU8(files['xl/workbook.xml']).replace('</sheets>','<sheet name="另一张数据" sheetId="3" r:id="rId4"/><sheet name="隐藏数据" sheetId="4" r:id="rId5" state="hidden"/></sheets>'));
files['xl/_rels/workbook.xml.rels']=strToU8(strFromU8(files['xl/_rels/workbook.xml.rels']).replace('</Relationships>','<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/><Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet4.xml"/></Relationships>'));
files['[Content_Types].xml']=strToU8(strFromU8(files['[Content_Types].xml']).replace('</Types>','<Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet4.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'));
for(const [number,name]of [[3,'other_should_not_import'],[4,'hidden_should_not_import']] as const){
  files[`xl/worksheets/sheet${number}.xml`]=strToU8(`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowXml(columns,1)}${rowXml(['未选表不导入',name,'mcatimports_a','','不得自动合并其他表','','指标UAT'],2)}</sheetData></worksheet>`);
}
const xlsx=zipSync(files,{level:6});
const csv='\ufeff'+[columns,...data].map(row=>row.map(value=>'"'+value.replaceAll('"','""')+'"').join(',')).join('\r\n')+'\r\n';
await writeFile(new URL('metrics-100.xlsx',dir),xlsx);await writeFile(new URL('metrics-100.csv',dir),csv);
await writeFile(new URL('broken.xlsx',dir),'not a workbook');
const errors=unzipSync(xlsx);errors['xl/worksheets/sheet1.xml']=strToU8(`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowXml(columns,1)}${rowXml(['合法保留','valid_error_batch','mcatnegative','','合法','','指标UAT'],2)}${rowXml(['缺负责人','missing_owner','mcatnegative','','缺负责人','',''],3)}<row r="4"><c r="A4" t="inlineStr"><is><t>公式不能导入</t></is></c><c r="B4" t="inlineStr"><is><t>real_formula</t></is></c><c r="C4" t="inlineStr"><is><t>mcatnegative</t></is></c><c r="E4"><f>SUM(1,2)</f><v>3</v></c><c r="G4" t="inlineStr"><is><t>指标UAT</t></is></c></row></sheetData></worksheet>`);
await writeFile(new URL('errors-and-valid.xlsx',dir),zipSync(errors));
const csv501='\ufeff'+[columns,...Array.from({length:501},(_,i)=>['超限验证',`limit_${i}`,'mcatlimit','','超限不能写','','指标UAT'])].map(row=>row.map(value=>'"'+value+'"').join(',')).join('\r\n');
await writeFile(new URL('rows-501.csv',dir),csv501);
await writeFile(new URL('oracle.json',dir),JSON.stringify({rows:data,columns,count:100,domains:{mcatimports_a:50,mcatimports_b:50},hiddenRows:1,filteredHiddenRows:1,unselectedNames:['other_should_not_import','hidden_should_not_import'],files:{xlsx:{bytes:xlsx.byteLength,sha256:createHash('sha256').update(xlsx).digest('hex')},csv:{bytes:Buffer.byteLength(csv),sha256:createHash('sha256').update(csv).digest('hex')}}},null,2));
console.log(JSON.stringify({fixturesPrepared:true,rows:100,domains:2,xlsxBytes:xlsx.byteLength,csvBytes:Buffer.byteLength(csv),credentialsIncluded:false}));
