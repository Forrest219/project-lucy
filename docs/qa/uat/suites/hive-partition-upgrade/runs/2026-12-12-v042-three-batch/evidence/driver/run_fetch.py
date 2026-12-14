import argparse,copy,json,time
from pathlib import Path
import driver as d
import live_client as m

def main():
    p=argparse.ArgumentParser();p.add_argument('--profile',choices=['site','boundary'],required=True);p.add_argument('--out',type=Path,required=True);p.add_argument('--only');a=p.parse_args()
    if a.out.exists():raise SystemExit('Refuse overwrite')
    prepared=json.loads((Path(__file__).parent/'prepared-matrix.json').read_text());secret=m.credentials()
    report={'profile':a.profile,'at':time.strftime('%Y-%m-%dT%H:%M:%S%z'),'cases':[]}
    a.out.parent.mkdir(parents=True,exist_ok=True)
    for case in prepared['cases']:
        if 'fetchExtension' not in case:continue
        if a.only and case['key'].split('/')[1] not in a.only.split(','):continue
        route=case['sourceRoute'].get(a.profile)
        for identity in ['integration','interactive']:
            entry={'key':case['key'],'profile':a.profile,'identity':identity,'pages':[],'verdict':'BLOCKED'}
            if route is None:entry['reason']='No mapped boundary source'
            else:
                client=m.Client(secret['tokens'][identity],'v042-fetch-'+identity)
                listed=client.call('tools/list',{});names=[t['name'] for t in listed.get('body',{}).get('result',{}).get('tools',[])]
                if 'lucy_fetch_detail' not in names:entry['reason']='lucy_fetch_detail not visible to actual identity'
                else:
                    if 'lucy_begin_question' in names:client.begin('Complete detail regression '+case['key'])
                    args=copy.deepcopy(case['fetchExtension']['originalBase'])
                    if a.profile=='boundary':args['connectionId']=route['connectionId']
                    request_id='v042-'+case['key'].split('/')[1]+'-'+identity+'-'+str(time.time_ns())
                    entry['request']={'action':'start','clientRequestId':request_id,**args}
                    response=client.tool('lucy_fetch_detail',entry['request']);value=m.payload(response)
                    entry['initialResponse']=m.sanitize(response)
                    began=time.monotonic();all_rows=[];seen=set();headers=[]
                    if not m.failed(response) and isinstance(value.get('rows'),list):
                        replay=client.tool('lucy_fetch_detail',entry['request']);replayed=m.payload(replay)
                        entry['replaySameBatch']=not m.failed(replay) and replayed.get('batchId')==value.get('batchId') and replayed.get('rows')==value.get('rows')
                        try:
                            for _ in range(100):
                                if m.failed(response) or not isinstance(value.get('rows'),list):raise RuntimeError('Continuation returned no successful row array')
                                if value.get('batchId') in seen:raise RuntimeError('Repeated batch without replay request')
                                seen.add(value.get('batchId'))
                                headers=value.get('headers',[])
                                rows=value['rows'];batch=[[r.get(h) for h in headers] if isinstance(r,dict) else r for r in rows]
                                if value.get('batchRowCount')!=len(batch):raise RuntimeError('Batch count differs from actual row array')
                                all_rows.extend(batch)
                                if value.get('cumulativeRowCount')!=len(all_rows):raise RuntimeError('Cumulative count mismatch')
                                entry['pages'].append({'ms':response['ms'],'rows':len(batch),'complete':value.get('complete'),'status':value.get('status'),'response':m.sanitize(response)})
                                if value.get('complete') is True:break
                                if not value.get('resumeToken'):raise RuntimeError('No continuation token before completion')
                                response=client.tool('lucy_fetch_detail',{'action':'continue','clientRequestId':request_id,'resumeToken':value['resumeToken']});value=m.payload(response)
                            else:raise RuntimeError('Exceeded bounded 100-page test budget')
                            gold=d.run_oracle(case['oracles'][a.profile]['full'],19130)
                            entry['comparison']=d.compare_in_memory(all_rows,headers,gold['rows'],gold['headers'],route,full=True)
                            comp=entry['comparison'];entry['complete']=value.get('complete') is True
                            entry['verdict']='PASS' if entry['complete'] and entry.get('replaySameBatch') and comp['headersMatch'] and comp['fullMultisetEqual'] else 'FAIL'
                        except Exception as e:entry.update(verdict='FAIL',error=type(e).__name__+': '+str(e)[:700])
                    else:entry.update(verdict='FAIL',reason='Original complete-detail task did not return rows; see protocol reason')
                    entry['totalMs']=round((time.monotonic()-began)*1000,2)
            report['cases'].append(entry);a.out.write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
            print(json.dumps({'key':entry['key'],'identity':identity,'verdict':entry['verdict'],'pages':len(entry['pages']),'rows':entry.get('comparison',{}).get('actualSummary',{}).get('rowCount'),'error':entry.get('error')},ensure_ascii=False),flush=True)

if __name__=='__main__':main()
