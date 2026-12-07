import collections,json,re,sys
from pathlib import Path
p=Path(sys.argv[1])
suffix=sys.argv[2] if len(sys.argv)>2 else ''
def tests(file):
    data=json.loads(file.read_text())
    index={}
    for entry in data['testResults']:
        path=entry['name'].split('/webui/',1)[1]
        for test in entry['assertionResults']:
            key=(path,test['fullName'])
            assert key not in index, key
            failure=[]
            for message in test.get('failureMessages',[]):
                first=message.splitlines()[0]
                first=re.sub(r'/var/folders/[^ ]+/T/[\w-]+', '<tmp>', first)
                first=re.sub(r'/Users/zhangxingchen/\.codex/worktrees/fix67-(?:control|compare)/project-lucy','<worktree>',first)
                failure.append(first)
            index[key]=(test['status'],' / '.join(failure))
    return index
base=tests(p/f'control{suffix}.json')
candidate=tests(p/f'compare{suffix}.json')
results=[]
for raw in (p/'unique-41.txt').read_text().splitlines():
    path,*title=raw.split(' > ')
    pair=(path,' '.join(title))
    a, am=base.get(pair,('not_run',''))
    b, bm=candidate.get(pair,('not_run',''))
    verdict={'passed passed':'both-pass','failed failed':'both-fail','passed failed':'candidate-fail','failed passed':'control-fail'}.get(a+' '+b,'unresolved')
    results.append({'file':path,'test':' > '.join(title),'control':a,'candidate':b,'verdict':verdict,'controlFailure':am,'candidateFailure':bm})
extra=[(key,base.get(key),b) for key,b in candidate.items() if b[0]=='failed' and base.get(key,('not_run',''))[0]!='failed']
different=[r for r in results if r['verdict']=='both-fail' and r['controlFailure']!=r['candidateFailure']]
summary={'originalUnique':len(results),'verdicts':dict(collections.Counter(x['verdict'] for x in results)),
         'allSelectedFiles':{'testsControl':len(base),'testsCandidate':len(candidate),'controlStatuses':dict(collections.Counter(x[0] for x in base.values())),'candidateStatuses':dict(collections.Counter(x[0] for x in candidate.values()))},'extraCandidateFailures':extra,'failureMessageDifferences':different}
(p/f'comparison-summary{suffix}.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n')
(p/f'comparison-41{suffix}.tsv').write_text('编号\t文件\t用例\t对照\tfix6／fix7\t结果\t对照首行\t候选首行\n'+'\n'.join(
    '\t'.join([str(i),*(str(v).replace('\t',' ') for v in r.values())]) for i,r in enumerate(results,1))+'\n')
print(json.dumps(summary,ensure_ascii=False,indent=2))
