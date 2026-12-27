import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import { collectBuildSource } from '../release/lucy-build-revision.mjs';

const exec = promisify(execFile);
const root = path.resolve(new URL('../..', import.meta.url).pathname);
const script = path.join(root, 'scripts/upgrade/upgrade-lucy.sh');

// Exercise the real Bash/Node control flow. Only Docker and the expensive MCP
// hook are replaced; no real daemon, package installation or config is mutated.
const fakeDocker = `
const fs=require('node:fs');
const a=process.argv.slice(2), e=process.env;
const record=extra=>fs.appendFileSync(e.TEST_CALLS,JSON.stringify({args:a,host:e.DOCKER_HOST,context:e.DOCKER_CONTEXT,env:{LUCY_VERSION:e.LUCY_VERSION,LUCY_RELEASE_CHANNEL:e.LUCY_RELEASE_CHANNEL,LUCY_GIT_SHA:e.LUCY_GIT_SHA,LUCY_GIT_DIRTY:e.LUCY_GIT_DIRTY},...extra})+'\\n');
record({});
const out=x=>console.log(typeof x==='string'?x:JSON.stringify(x));
const IMAGE_ID='sha256:'+'a'.repeat(64);
const platform=(e.TARGETPLATFORM||'linux/amd64').split('/');
const probe=()=>{
 const v=e.LUCY_VERSION, sha=e.LUCY_GIT_SHA, dirty=e.LUCY_GIT_DIRTY==='1', channel=e.LUCY_RELEASE_CHANNEL||'preview';
 const rev=sha+(dirty?'-dirty':'');
 const info=JSON.stringify({schemaVersion:1,productVersion:v,releaseChannel:channel,gitSha:sha,gitDirty:dirty},null,2)+'\\n';
 const file=c=>({exists:true,type:'file',uid:0,gid:0,mode:420,symlink:false,content:c});
 const dir=m=>({exists:true,type:'dir',uid:0,gid:0,mode:m,symlink:false});
 const buildDir=dir(365);
 return JSON.stringify({
  ancestors:{'/usr':dir(493),'/usr/share':dir(493),'/usr/share/lucy':dir(365),'/usr/share/lucy/build':buildDir},
  identityDir:buildDir,
  files:{'VERSION':file(v+'\\n'),'BUILD_REVISION':file(rev+'\\n'),'BUILD_INFO.json':file(info)},
  compat:{'VERSION':{...file(v+'\\n'),uid:10001,gid:10001,mode:420},'BUILD_REVISION':{...file(rev+'\\n'),uid:10001,gid:10001,mode:420}}
 });
};
if(a[0]==='context'){out(a[1]==='show'?'desktop-linux':'unix:///verified-local/docker.sock');}
else if(a[0]==='info'){if(e.TEST_FAIL_DAEMON)process.exit(9);out('daemon-id');}
else if(a[0]==='buildx'){out('Name: default\\nDriver: docker\\nStatus: running');}
else if(a[0]==='volume'){out([{Name:'compose_test-data',Labels:{'com.docker.compose.volume':'test-data'}}]);}
else if(a[0]==='run'){
 if(a.at(-1).includes('ROOT=/data/lucy')){
  const n=fs.readFileSync(e.TEST_CALLS,'utf8').split('\\n').filter(x=>x.includes('snapshot-marker')).length;
  record({phase:'snapshot-marker'});
  if(e.TEST_FAIL_BEFORE&&!n)process.exit(4);
  if(e.TEST_FAIL_AFTER&&n)process.exit(4);
  const lost=e.TEST_SHRINK&&n||e.TEST_COMPAT_SHRINK&&fs.readFileSync(e.TEST_CALLS,'utf8').includes('"phase":"compatibility-marker"');
  out(e.TEST_EMPTY_SNAPSHOT&&!n?'':'ktx.yaml|file|'+(lost?1:10));
 } else out('3');
}
else if(a[0]==='image'){
 if(a.includes('--format'))out(IMAGE_ID);
 else out([{Id:IMAGE_ID,Os:platform[0],Architecture:platform[1],Config:{Labels:{'io.lucy.build.schema':'1'},User:'10001:10001',Env:['LUCY_VERSION='+(e.LUCY_VERSION||'')]}}]);
}
else if(a[0]==='inspect'){
 const image=e.TEST_WRONG_IMAGE?('sha256:'+'b'.repeat(64)):IMAGE_ID;
 if(a.includes('--format'))out(image+' healthy');
 else out([{Id:'container-id',Image:image,State:{Running:true,Health:{Status:'healthy'}},Mounts:[{Type:'volume',Name:'compose_test-data',Destination:'/data/lucy'}],Config:{User:'10001:10001',Env:[]}}]);
}
else if(a[0]==='exec'){
 out(probe());
}
else if(a[0]==='compose'){
 if(a.includes('config'))out(e.TEST_BAD_CONFIG?'invalid do-not-log-config-secret':{name:'compose',services:{lucy:{image:'project-lucy:test',environment:{PRIVATE:'do-not-log-config-secret'},volumes:[{type:'volume',source:'test-data',target:'/data/lucy'}]}},volumes:{'test-data':{name:'compose_test-data'}}});
 else if(a.includes('build')){
  record({phase:'build-marker'});
  if(e.TEST_HANG_BUILD)setInterval(()=>{},1000);
  else {out('build progress');process.exit(Number(e.TEST_BUILD_EXIT||0));}
 }
 else if(a.includes('up')){record({phase:'recreate-marker'});out('container recreated');}
 else if(a.includes('ps'))out('container-id');
 else process.exit(8);
} else process.exit(8);
`;
const fakeBash = `
const fs=require('node:fs');
if(process.argv[2].endsWith('/mcp-compatibility-hook.sh')){
 fs.appendFileSync(process.env.TEST_CALLS,JSON.stringify({phase:'compatibility-marker'})+'\\n');
 process.exit(Number(process.env.TEST_COMPAT_EXIT||0));
}
process.exit(require('node:child_process').spawnSync('/bin/bash',process.argv.slice(2),{stdio:'inherit'}).status??1);
`;

async function scenario(overrides = {}, args = [], degraded = false) {
  const dir = mkdtempSync(path.join(tmpdir(), 'lucy-upgrade-integration-'));
  const bin = path.join(dir, 'bin');
  const logs = path.join(dir, 'logs');
  mkdirSync(bin); mkdirSync(logs);
  writeFileSync(path.join(bin, 'docker'), `#!${process.execPath}\n${fakeDocker}`, { mode: 0o755 });
  writeFileSync(path.join(bin, 'bash'), `#!${process.execPath}\n${fakeBash}`, { mode: 0o755 });
  if (overrides.TEST_GIT_FAIL) {
    writeFileSync(path.join(bin, 'git'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  }
  const compose = path.join(dir, 'stack.yml');
  writeFileSync(compose, 'services:\n  lucy:\n    image: project-lucy:test\n');
  const calls = path.join(dir, 'calls.jsonl');
  writeFileSync(calls, '');
  const repoSource = collectBuildSource({ repoRoot: root });
  const displayVersion = `${repoSource.productVersion} Preview`;
  const identityData = {
    status: degraded ? 'degraded' : 'ok',
    ktxRuntime: { ready: !degraded },
    productVersion: repoSource.productVersion,
    lucyVersion: repoSource.productVersion,
    gitSha: repoSource.gitSha,
    gitDirty: repoSource.gitDirty,
    bundledKtxVersion: '0.16.0',
    releaseChannel: 'preview',
    candidateVersion: null,
    displayVersion
  };
  const server = createServer((_req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ ok: true, data: identityData }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, TEST_CALLS: calls,
    LUCY_UPGRADE_LOG_DIR: logs, LUCY_WEBUI_HOST_PORT: String(server.address().port),
    LUCY_MCP_COMPAT: '0', ...overrides };
  delete env.DOCKER_HOST; delete env.DOCKER_CONTEXT; delete env.BUILDX_BUILDER;
  delete env.LUCY_VERSION; delete env.LUCY_GIT_SHA; delete env.LUCY_GIT_DIRTY; delete env.LUCY_RELEASE_CHANNEL;
  Object.assign(env, overrides);
  try {
    let result;
    try { result = { ...await exec('/bin/bash', [script, '-f', compose, ...args], { cwd: root, env, timeout: 15_000, maxBuffer: 2_000_000 }), code: 0 }; }
    catch (error) { result = { stdout: error.stdout ?? '', stderr: error.stderr ?? '', code: error.code }; }
    const events = readFileSync(calls, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
    const retained = readdirSync(logs).map(file => readFileSync(path.join(logs, file), 'utf8')).join('\n');
    assert.doesNotMatch(retained, /do-not-log-config-secret/, 'full compose credentials leaked into logs');
    return { ...result, events, retained, logFiles: readdirSync(logs) };
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
}

test('successful upgrade preflights the actual local endpoint, rebuilds once and verifies preservation', async () => {
  const r = await scenario();
  assert.equal(r.code, 0, r.stderr);
  assert.ok(r.events.some(e => e.args?.[0] === 'buildx' && e.host === 'unix:///verified-local/docker.sock'));
  assert.equal(r.events.filter(e => e.phase === 'build-marker').length, 1);
  assert.equal(r.events.filter(e => e.phase === 'recreate-marker').length, 1);
  assert.equal(r.events.filter(e => e.phase === 'snapshot-marker').length, 2);
  assert.match(r.stdout, /core complete/);
  assert.match(r.retained, /container image\/data target verified/);
  assert.match(r.retained, /"ktxRuntimeReady":true/);
});

test('build failure keeps the old container and still verifies the original data volume', async () => {
  const r = await scenario({ TEST_BUILD_EXIT: '42' });
  assert.equal(r.code, 42, r.stderr);
  assert.equal(r.events.some(e => e.phase === 'recreate-marker'), false);
  assert.equal(r.events.filter(e => e.phase === 'snapshot-marker').length, 2);
  assert.match(r.retained, /preserve check ok/);
});

test('the total core budget aborts a hanging build without recreating, then checks preservation', async () => {
  const r = await scenario({ TEST_HANG_BUILD: '1' }, ['--timeout-seconds', '2']);
  assert.equal(r.code, 124, r.stderr);
  assert.equal(r.events.some(e => e.phase === 'recreate-marker'), false);
  assert.equal(r.events.filter(e => e.phase === 'snapshot-marker').length, 2);
  assert.match(r.retained, /timeout/);
});

test('degraded health cannot produce success even with HTTP 200 and top-level ok', async () => {
  const r = await scenario({}, ['--timeout-seconds', '3'], true);
  assert.notEqual(r.code, 0);
  assert.doesNotMatch(r.stdout, /core complete/);
  assert.equal(r.events.filter(e => e.phase === 'snapshot-marker').length, 2);
});

test('a container running the wrong image is rejected before claiming readiness', async () => {
  const r = await scenario({ TEST_WRONG_IMAGE: '1' });
  assert.notEqual(r.code, 0);
  assert.match(r.retained, /container image differs from built image/);
  assert.doesNotMatch(r.stdout, /core complete/);
});

test('preservation is verified before and after a failing compatibility hook and its exit code is retained', async () => {
  const r = await scenario({ LUCY_MCP_COMPAT: '1', TEST_COMPAT_EXIT: '2' });
  assert.equal(r.code, 2, r.stderr);
  const snapshots = r.events.flatMap((e, i) => e.phase === 'snapshot-marker' ? [i] : []);
  const compat = r.events.findIndex(e => e.phase === 'compatibility-marker');
  assert.equal(snapshots.length, 3);
  assert.ok(compat > snapshots[1]);
  assert.ok(compat < snapshots[2]);
  assert.match(r.retained, /preserve check ok/);
});

test('a missing pre-upgrade snapshot fails closed before any image or container mutation', async () => {
  const r = await scenario({ TEST_FAIL_BEFORE: '1' });
  assert.notEqual(r.code, 0);
  assert.equal(r.events.some(e => e.phase === 'build-marker' || e.phase === 'recreate-marker'), false);
});

test('an existing volume without preserve markers can still be initialized and checked', async () => {
  const r = await scenario({ TEST_EMPTY_SNAPSHOT: '1' });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.events.filter(e => e.phase === 'snapshot-marker').length, 2);
  assert.match(r.stdout, /baseline has no existing preserve markers/);
});

test('lost data markers fail the upgrade before compatibility is allowed to run', async () => {
  const r = await scenario({ TEST_SHRINK: '1', LUCY_MCP_COMPAT: '1' });
  assert.notEqual(r.code, 0);
  assert.equal(r.events.some(e => e.phase === 'compatibility-marker'), false);
  assert.match(r.retained, /preserve check failed/);
});

test('an explicit unreachable remote daemon is not replaced by a local socket', async () => {
  const remote = 'tcp://deliberate-remote.invalid:2376';
  const r = await scenario({ DOCKER_HOST: remote, TEST_FAIL_DAEMON: '1' });
  assert.notEqual(r.code, 0);
  assert.ok(r.events.length > 0);
  assert.ok(r.events.every(e => e.host === remote));
  assert.equal(r.events.some(e => e.phase === 'build-marker'), false);
});

test('malformed compose output cannot leak credential-bearing config into retained logs', async () => {
  const r = await scenario({ TEST_BAD_CONFIG: '1' });
  assert.notEqual(r.code, 0);
  assert.match(r.retained, /compose config returned invalid JSON/);
  assert.equal(r.events.some(e => e.phase === 'build-marker'), false);
});

test('data loss during a failing compatibility hook is checked after the hook as well', async () => {
  const r = await scenario({ LUCY_MCP_COMPAT: '1', TEST_COMPAT_EXIT: '2', TEST_COMPAT_SHRINK: '1' });
  assert.equal(r.code, 2);
  assert.match(r.retained, /preserve check failed/);
  assert.match(r.retained, /preserve check ok/);
  assert.equal(r.events.filter(e => e.phase === 'snapshot-marker').length, 3);
});

test('failure to read the post-upgrade snapshot cannot be reported as preserved', async () => {
  const r = await scenario({ TEST_FAIL_AFTER: '1' });
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /preservation is NOT verified/);
  assert.equal(r.events.some(e => e.phase === 'compatibility-marker'), false);
});

test('successful upgrade passes schema1 preview inputs and emits receipt plus install verification', async () => {
  const r = await scenario();
  assert.equal(r.code, 0, r.stderr);
  const build = r.events.find(e => e.phase === 'build-marker');
  assert.ok(build, 'build must have run');
  assert.equal(build.env.LUCY_RELEASE_CHANNEL, 'preview');
  assert.equal(build.env.LUCY_VERSION, readFileSync(path.join(root, 'VERSION'), 'utf8').trim());
  assert.match(build.env.LUCY_GIT_SHA, /^[0-9a-f]{40}$/);
  assert.ok(build.env.LUCY_GIT_DIRTY === '0' || build.env.LUCY_GIT_DIRTY === '1');
  assert.match(r.retained, /"format": "schema1"/);
  assert.match(r.retained, /install verification SKIPPED|"ok": true/);
  const logsIndex = r.stdout.match(/logs=([^\s]+)/);
  assert.ok(logsIndex);
  assert.ok(r.logFiles.includes('build-receipt.json'));
  assert.ok(r.logFiles.includes('install-verify.json'));
});

test('upgrade rejects invalid raw LUCY_GIT_DIRTY and LUCY_GIT_SHA before building', async () => {
  const repoVersion = readFileSync(path.join(root, 'VERSION'), 'utf8').trim();
  const [major, minor, patch] = repoVersion.split('.').map(Number);
  const wrongVersion = `${major}.${minor}.${patch + 1}`;
  for (const overrides of [
    { LUCY_GIT_DIRTY: 'true' },
    { LUCY_GIT_DIRTY: '' },
    { LUCY_GIT_SHA: 'deadbeef' },
    { LUCY_GIT_SHA: '' },
    { LUCY_VERSION: wrongVersion },
    { LUCY_RELEASE_CHANNEL: 'unknown' }
  ]) {
    const r = await scenario(overrides);
    assert.notEqual(r.code, 0, JSON.stringify(overrides));
    assert.equal(r.events.some(e => e.phase === 'build-marker'), false, JSON.stringify(overrides));
  }
});

test('upgrade refuses a git source collection failure before any build', async () => {
  const r = await scenario({ TEST_GIT_FAIL: '1' });
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /cannot collect VERSION\/git state/);
  assert.equal(r.events.some(e => e.phase === 'build-marker'), false);
});
