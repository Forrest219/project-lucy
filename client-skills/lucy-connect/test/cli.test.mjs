import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { PassThrough } from 'node:stream';
import { main } from '../scripts/lucy-connect.mjs';
import { buildPackage } from '../scripts/package.mjs';
import { loadProfile } from '../scripts/lib/store.mjs';
import { matchesRegistration } from '../scripts/lib/native.mjs';

const SOURCE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TOKEN = 'synthetic-lucy-token-for-tests-only';
async function fixture(t) {
  const temporary = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'lucy-connect-cli-')));
  t.after(() => fs.rm(temporary, { recursive: true, force: true }));
  const sourceDir = path.join(temporary, 'package');
  const built = await buildPackage({ sourceDir: SOURCE, outDir: sourceDir });
  const root = path.join(temporary, 'private');
  const skill = path.join(temporary, 'skills/lucy-connect');
  const credential = path.join(temporary, '个人 token.txt');
  await fs.writeFile(credential, TOKEN + '\n', { mode: 0o600 });
  const entries = new Map();
  const calls = [];
  const native = {
    clientBinary: c => { if (!['codex', 'claude-code'].includes(c)) throw new Error('unsupported'); return c; },
    clientVersion: async () => '0.175.0',
    inspectConnection: async (_c, name) => entries.get(name) || null,
    matchesRegistration,
    addConnection: async (c, name, registration) => { calls.push({ c, name, registration }); entries.set(name, { type: 'stdio', ...registration }); },
    removeConnection: async (_c, name, registration) => {
      if (!matchesRegistration(entries.get(name), registration)) throw new Error('conflict');
      entries.delete(name);
    },
    replaceConnection: async (_c, name, previous, next) => {
      assert.ok(matchesRegistration(entries.get(name), previous));
      entries.set(name, { type: 'stdio', ...next });
    }
  };
  let stdout = '';
  const context = { credentialStoreMode: 'private-file', sourceDir, native, output: { write: text => { stdout += text; } }, error: { write() {} } };
  const digestOf = async () => {
    const { verifyPackage } = await import('../scripts/package.mjs');
    return (await verifyPackage({ dir: context.sourceDir || sourceDir })).manifestSha256;
  };
  const run = async args => {
    const next = [...args];
    if (next[0] === 'install' && !next.includes('--manifest-sha256')) next.push('--manifest-sha256', await digestOf());
    return main([...next, '--state-dir', root], context);
  };
  const install = extra => run(['install', '--client', 'codex', '--profile', 'personal', '--endpoint', 'http://127.0.0.1:7879/mcp', '--token-file', credential, '--skill-dir', skill, ...(extra || [])]);
  return { temporary, sourceDir, root, skill, credential, entries, calls, context, run, install, digestOf, built, output: () => stdout };
}

test('install registers an independent credential-free runtime and reports only pending host state', async t => {
  const f = await fixture(t);
  await f.install();
  const profile = await loadProfile(f.root, 'personal');
  assert.equal(profile.state, 'reload_pending');
  assert.equal(profile.token, TOKEN);
  assert.ok(profile.runtimeDir.startsWith(f.root));
  assert.equal(await fs.readFile(path.join(f.skill, 'SKILL.md'), 'utf8').then(s => s.includes('lucy-connect')), true);
  assert.ok(!JSON.stringify(f.calls).includes(TOKEN));
  assert.ok(!f.output().includes(TOKEN));
  assert.ok(!f.output().includes('query_verified'));
  assert.ok(f.output().includes('reload_pending'));
  await f.install();
  assert.equal(f.entries.size, 1);
});

test('existing foreign registration, instance change and ambiguous credentials are preserved', async t => {
  const f = await fixture(t);
  f.entries.set('lucy-personal', { command: 'unrelated', args: [] });
  await assert.rejects(f.install(), { code: 'CONNECTION_CONFLICT' });
  assert.equal(f.entries.get('lucy-personal').command, 'unrelated');
  f.entries.clear();
  await f.install();
  await assert.rejects(f.run(['install', '--client', 'codex', '--profile', 'personal', '--endpoint', 'https://other.example/mcp', '--token-file', f.credential, '--skill-dir', f.skill]), { code: 'PROFILE_CONFLICT' });
  await fs.writeFile(f.credential, TOKEN + '\nsecond-private-value');
  await assert.rejects(f.install(), { code: 'CREDENTIAL_INPUT' });
  assert.equal((await loadProfile(f.root, 'personal')).token, TOKEN);
});

test('system credential profile stores only bound references, reuses and rotates without plaintext downgrade', async t => {
  const f=await fixture(t),secrets=new Map();let puts=0;
  const {credentialBinding}=await import('../scripts/lib/credentials.mjs');
  f.context.credentialStoreMode='keychain';
  f.context.credentials={
    async put(token,binding){puts++;const account=`lcs-${binding.slice(0,32)}-00000000-0000-0000-0000-${String(puts).padStart(12,'0')}`;secrets.set(account,token);return{provider:'macos-keychain',account,binding};},
    async get(ref){return secrets.get(ref.account);},async remove(ref){secrets.delete(ref.account);}
  };
  await f.install();let p=await loadProfile(f.root,'personal');assert.equal(p.schemaVersion,2);assert.equal(p.token,undefined);
  assert.equal(p.credentialRef.binding,credentialBinding(f.root,'personal',p));
  assert.ok(!(await fs.readFile(path.join(f.root,'profiles/personal.json'),'utf8')).includes(TOKEN));
  await f.install();assert.equal(puts,1);
  await assert.rejects(f.install(['--credential-store','private-file']),{code:'CREDENTIAL_DOWNGRADE_BLOCKED'});
  await fs.writeFile(f.credential,'synthetic-keychain-rotated-value');await f.install(['--replace-credential']);p=await loadProfile(f.root,'personal');
  assert.equal(puts,2);assert.equal(p.retiredCredentialRefs.length,1);assert.ok(!f.output().includes(TOKEN));
  await f.run(['uninstall','--profile','personal']);assert.equal(secrets.size,2);
  await f.run(['uninstall','--profile','personal','--remove-connection']);assert.equal(secrets.size,0);
});

test('doctor exposes structured safe authentication failure with nonzero exit and no fake host success', async t=>{
  const f=await fixture(t);await f.install();const {BridgeError}=await import('../scripts/lib/bridge.mjs');let exit;
  f.context.setExitCode=code=>exit=code;
  f.context.transportFactory=()=>({async send(){throw new BridgeError(-32001,TOKEN,'authentication');},async close(){}});
  await f.run(['doctor','--profile','personal']);assert.equal(exit,1);assert.ok(f.output().includes('DIAG_AUTHENTICATION_FAILED'));assert.ok(f.output().includes('rotate-credential'));assert.ok(!f.output().includes(TOKEN));assert.ok(f.output().includes('"hostVerified":false'));
});

test('credential deletion and a concurrent reinstall cannot publish a reference to the deleted secret',async t=>{
  const f=await fixture(t),secrets=new Map();let count=0,announce,release;
  const deleting=new Promise(resolve=>announce=resolve),gate=new Promise(resolve=>release=resolve);
  f.context.credentialStoreMode='keychain';
  f.context.credentials={async put(token,binding){const account=`lcs-${binding.slice(0,32)}-00000000-0000-0000-0000-${String(++count).padStart(12,'0')}`;secrets.set(account,token);return{provider:'macos-keychain',binding,account};},async get(ref){return secrets.get(ref.account);},async remove(ref){announce();await gate;secrets.delete(ref.account);}};
  await f.install();const first=(await loadProfile(f.root,'personal')).credentialRef.account;
  const removal=f.run(['uninstall','--profile','personal','--remove-connection']);await deleting;
  const reinstall=f.install();await new Promise(resolve=>setTimeout(resolve,40));release();
  await Promise.all([removal,reinstall]);const profile=await loadProfile(f.root,'personal');
  assert.notEqual(profile.credentialRef.account,first);assert.ok(secrets.has(profile.credentialRef.account));assert.ok(f.entries.has('lucy-personal'));
});

test('only removing Skill preserves a cold-startable runtime and connection; removing connection is scoped', async t => {
  const f = await fixture(t);
  await f.install();
  const profile = await loadProfile(f.root, 'personal');
  f.entries.set('unrelated', { command: 'keep', args: [] });
  await f.run(['uninstall', '--profile', 'personal']);
  await assert.rejects(fs.stat(f.skill), { code: 'ENOENT' });
  await fs.stat(profile.registration.args[0]);
  assert.ok(f.entries.has('lucy-personal'));
  // New process imports the retained private runtime after the Skill directory is gone.
  const result = await new Promise(resolve => {
    const child = spawn(process.execPath, [profile.registration.args[0], 'status', '--profile', 'personal', '--state-dir', f.root], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; let err = '';
    child.stdout.on('data', chunk => { out += chunk; }); child.stderr.on('data', chunk => { err += chunk; });
    child.on('close', code => resolve({ code, out, err }));
  });
  assert.equal(result.code, 0, result.err);
  assert.ok(!result.out.includes(TOKEN));
  await f.run(['uninstall', '--profile', 'personal', '--remove-connection']);
  assert.ok(f.entries.has('unrelated'));
  assert.ok(!f.entries.has('lucy-personal'));
});

test('uninstall refuses modified Skill files and leaves the connection intact', async t => {
  const f = await fixture(t);
  await f.install();
  await fs.appendFile(path.join(f.skill, 'SKILL.md'), '\nuser addition\n');
  await assert.rejects(f.run(['uninstall', '--profile', 'personal']));
  assert.ok(f.entries.has('lucy-personal'));
  assert.ok((await fs.readFile(path.join(f.skill, 'SKILL.md'), 'utf8')).includes('user addition'));
});

test('rejected CLI options never include the supplied credential in the error', async t => {
  const f = await fixture(t);
  await assert.rejects(f.run(['install', '--token', TOKEN]), error => !error.message.includes(TOKEN));
  await assert.rejects(f.run(['install', '--profile', '../escape']), { code: 'INVALID_PROFILE' });
  await f.run(['manual', '--endpoint', 'http://localhost:7879/mcp']);
  assert.ok(!f.output().includes(TOKEN));
});

test('a world-readable input credential is refused before any personal profile is created',async t=>{
  const f=await fixture(t);await fs.chmod(f.credential,0o644);
  await assert.rejects(f.install(),{code:'CREDENTIAL_INPUT'});assert.equal(f.entries.size,0);
  await assert.rejects(loadProfile(f.root,'personal'),{code:'PROFILE_NOT_FOUND'});
});

test('doctor missing profile remains structured and never claims a remote authentication failure',async t=>{
  const f=await fixture(t);let exit;f.context.setExitCode=code=>exit=code;
  await f.run(['doctor','--profile','missing']);const result=JSON.parse(f.output());
  assert.equal(result.category,'configuration');assert.equal(result.phase,'local_configuration');assert.equal(result.hostVerified,false);assert.equal(exit,1);
});

test('orphan credential repair uses durable ownership and preserves live and rollback references',async t=>{
  const f=await fixture(t);const {credentialBinding}=await import('../scripts/lib/credentials.mjs');
  const {recordCredentialAllocation,credentialAllocations,saveProfile}=await import('../scripts/lib/store.mjs');
  await f.install();const p=await loadProfile(f.root,'personal'),binding=credentialBinding(f.root,'personal',p);
  const ref={provider:'macos-keychain',binding,account:`lcs-${binding.slice(0,32)}-00000000-0000-0000-0000-123456789012`};
  const live={...ref,account:ref.account.slice(0,-12)+'123456789013'},rollback={...ref,account:ref.account.slice(0,-12)+'123456789014'};
  const {token:unused,...metadata}=p;
  const saved=await saveProfile(f.root,'personal',{...metadata,credentialRef:live,retiredCredentialRefs:[rollback]},{replace:true,expectedRevision:p.revision});
  await recordCredentialAllocation(f.root,'personal',live,p);await recordCredentialAllocation(f.root,'personal',rollback,p);
  await recordCredentialAllocation(f.root,'personal',ref,p);
  assert.equal((await credentialAllocations(f.root,'personal')).length,3);
  const removed=[];
  f.context.credentials={async remove(item){removed.push(item.account);const{releaseCredentialAllocation}=await import('../scripts/lib/store.mjs');await releaseCredentialAllocation(f.root,'personal',item);}};
  await f.run(['repair-credentials','--profile','personal']);assert.deepEqual(removed,[ref.account]);
  assert.equal((await credentialAllocations(f.root,'personal')).length,2);assert.equal((await loadProfile(f.root,'personal')).revision,saved.revision);
  assert.ok(f.entries.has('lucy-personal'));assert.ok(f.output().includes('"protectedReferencesPreserved":2'));
  assert.ok(!f.output().includes(TOKEN));
});

test('failed system-credential cleanup reports removed connection and pending removal, then retries safely',async t=>{
  const f=await fixture(t),{saveProfile}=await import('../scripts/lib/store.mjs'),{credentialBinding}=await import('../scripts/lib/credentials.mjs');
  await f.install();const p=await loadProfile(f.root,'personal'),{token:unused,...metadata}=p,binding=credentialBinding(f.root,'personal',p);
  await saveProfile(f.root,'personal',{...metadata,credentialRef:{provider:'macos-keychain',binding,account:`lcs-${binding.slice(0,32)}-00000000-0000-0000-0000-123456789012`}},{replace:true,expectedRevision:p.revision});
  let fail=true;f.context.credentials={async remove(){if(fail)throw new Error('system access denied');}};
  const remove=f.context.native.removeConnection;f.context.native.removeConnection=async(c,n,r)=>{if(f.entries.has(n))await remove(c,n,r);};
  await f.run(['uninstall','--profile','personal','--remove-connection']);
  assert.ok(!f.entries.has('lucy-personal'));assert.equal((await loadProfile(f.root,'personal')).state,'removal_pending');
  await assert.rejects(f.install(),{code:'CONNECTION_REMOVAL_PENDING'});
  let exit;f.context.setExitCode=code=>exit=code;await f.run(['doctor','--profile','personal']);assert.equal(exit,1);assert.ok(f.output().includes('finish-removal'));
  fail=false;await f.run(['uninstall','--profile','personal','--remove-connection']);await assert.rejects(loadProfile(f.root,'personal'),{code:'PROFILE_NOT_FOUND'});
});

test('a mismatched credential binding stops removal before changing native configuration',async t=>{
  const f=await fixture(t),{saveProfile}=await import('../scripts/lib/store.mjs');await f.install();
  const p=await loadProfile(f.root,'personal'),{token:unused,...metadata}=p,binding='a'.repeat(64);
  await saveProfile(f.root,'personal',{...metadata,credentialRef:{provider:'macos-keychain',binding,account:`lcs-${binding.slice(0,32)}-00000000-0000-0000-0000-123456789012`}},{replace:true,expectedRevision:p.revision});
  let deleted=0;f.context.credentials={async remove(){deleted++;}};
  await assert.rejects(f.run(['uninstall','--profile','personal','--remove-connection']),{code:'CREDENTIAL_BINDING_CHANGED'});
  assert.equal(deleted,0);assert.ok(f.entries.has('lucy-personal'));
});

test('an interrupted allocation staging file does not block another profile repair',async t=>{
  const f=await fixture(t),{credentialBinding}=await import('../scripts/lib/credentials.mjs'),{recordCredentialAllocation,releaseCredentialAllocation}=await import('../scripts/lib/store.mjs');
  await f.install();const p=await loadProfile(f.root,'personal'),binding=credentialBinding(f.root,'personal',p),ref={provider:'macos-keychain',binding,account:`lcs-${binding.slice(0,32)}-00000000-0000-0000-0000-123456789012`};
  await recordCredentialAllocation(f.root,'personal',ref,p);
  await fs.writeFile(path.join(f.root,'credential-allocations','.lucy-11111111-1111-1111-1111-111111111111.tmp'),'{partial',{mode:0o600});
  let removed=0;f.context.credentials={async remove(r){removed++;await releaseCredentialAllocation(f.root,'personal',r);}};
  await f.run(['repair-credentials','--profile','personal']);assert.equal(removed,1);assert.ok(f.entries.has('lucy-personal'));
});

test('rotation beyond 64 old references succeeds and older owned allocations remain explicitly repairable',async t=>{
  const f=await fixture(t),{saveProfile,recordCredentialAllocation,releaseCredentialAllocation,credentialAllocations}=await import('../scripts/lib/store.mjs'),{credentialBinding}=await import('../scripts/lib/credentials.mjs');await f.install();
  const p=await loadProfile(f.root,'personal'),{token:unused,...metadata}=p,binding=credentialBinding(f.root,'personal',p);
  const ref=i=>({provider:'macos-keychain',binding,account:`lcs-${binding.slice(0,32)}-00000000-0000-0000-0000-${String(i).padStart(12,'0')}`});
  const current=ref(100),newRef=ref(101);await saveProfile(f.root,'personal',{...metadata,credentialRef:current,retiredCredentialRefs:Array.from({length:64},(_,i)=>ref(i))},{replace:true,expectedRevision:p.revision});
  const removed=[];f.context.credentialStoreMode='keychain';f.context.credentials={async get(){return TOKEN;},async put(){await recordCredentialAllocation(f.root,'personal',newRef,p);return newRef;},async remove(r){removed.push(r.account);await releaseCredentialAllocation(f.root,'personal',r);}};
  await f.install(['--replace-credential']);const next=await loadProfile(f.root,'personal');assert.equal(next.credentialRef.account,newRef.account);assert.deepEqual(next.retiredCredentialRefs,[current]);
  assert.equal((await credentialAllocations(f.root,'personal')).length,66);
  await f.run(['repair-credentials','--profile','personal']);assert.equal(removed.length,64);assert.ok(!removed.includes(current.account)&&!removed.includes(newRef.account));assert.ok(f.entries.has('lucy-personal'));
});

test('removal intent is durable before native mutation and resumes after an interrupted native command',async t=>{
  const f=await fixture(t);await f.install();const original=f.context.native.removeConnection;
  f.context.native.removeConnection=async()=>{assert.equal((await loadProfile(f.root,'personal')).state,'removal_requested');throw new Error('controlled native interruption');};
  await assert.rejects(f.run(['uninstall','--profile','personal','--remove-connection']));assert.equal((await loadProfile(f.root,'personal')).state,'removal_requested');assert.ok(f.entries.has('lucy-personal'));
  let exit;f.context.setExitCode=c=>exit=c;await f.run(['doctor','--profile','personal']);assert.equal(exit,1);assert.ok(f.output().includes('原生连接移除结果待核实'));
  f.context.native.removeConnection=original;await f.run(['uninstall','--profile','personal','--remove-connection']);await assert.rejects(loadProfile(f.root,'personal'),{code:'PROFILE_NOT_FOUND'});
});

test('ownership comparison refuses changed commands, arguments, environment and disabled entries', () => {
  const expected = { command: '/node', args: ['/private/runtime/bridge.mjs'] };
  assert.equal(matchesRegistration({ type: 'stdio', ...expected }, expected), true);
  assert.equal(matchesRegistration({ name: 'lucy', transport: { type: 'stdio', ...expected, env: null, env_vars: [], cwd: null }, enabled: true, disabled_reason: null, startup_timeout_sec: null, tool_timeout_sec: null, auth_status: 'unsupported' }, expected), true);
  for (const changed of [{ ...expected, command: '/other' }, { ...expected, args: [] }, { ...expected, env: { CUSTOM: 'keep' } }, { ...expected, enabled: false }, { ...expected, custom: 'user-edit' }]) assert.equal(matchesRegistration(changed, expected), false);
});

test('native registration failure remains pending and retry reuses the private credential', async t => {
  const f = await fixture(t);
  const add = f.context.native.addConnection;
  f.context.native.addConnection = async () => { throw new Error('synthetic native failure'); };
  await assert.rejects(f.install());
  assert.equal((await loadProfile(f.root, 'personal')).state, 'registration_pending');
  f.context.native.addConnection = add;
  await f.run(['install', '--client', 'codex', '--profile', 'personal', '--endpoint', 'http://127.0.0.1:7879/mcp', '--skill-dir', f.skill]);
  assert.equal((await loadProfile(f.root, 'personal')).state, 'reload_pending');
  assert.ok(!f.output().includes(TOKEN));
});

test('upgrade switches the owned runtime and restores the previous profile when native replacement fails', async t => {
  const f = await fixture(t);
  await f.install();
  const original = await loadProfile(f.root, 'personal');
  const upgradeSource = path.join(f.temporary, 'upgrade-source');
  await fs.cp(SOURCE, upgradeSource, { recursive: true });
  const metadata = JSON.parse(await fs.readFile(path.join(upgradeSource, 'release.json'), 'utf8'));
  const [major, minor, patch] = metadata.version.split('.');
  const upgradeVersion = `${major}.${minor}.${Number.parseInt(patch, 10) + 1}-test`;
  metadata.version = upgradeVersion;
  await fs.writeFile(path.join(upgradeSource, 'release.json'), JSON.stringify(metadata));
  const upgraded = path.join(f.temporary, 'upgrade-package');
  await buildPackage({ sourceDir: upgradeSource, outDir: upgraded });
  f.context.sourceDir = upgraded;
  const replace = f.context.native.replaceConnection;
  f.context.native.replaceConnection = async () => { throw new Error('upgrade rejected'); };
  await assert.rejects(f.install());
  assert.equal((await loadProfile(f.root, 'personal')).runtimeDir, original.runtimeDir);
  assert.ok(matchesRegistration(f.entries.get('lucy-personal'), original.registration));
  // The old connection is restored, while the actual upgraded Skill remains
  // owned. Its digest must describe that real directory, and the retained
  // runtime must contain the package verifier needed to remove it safely.
  const manifest=await fs.readFile(path.join(f.skill,'release.json'));
  const {createHash}=await import('node:crypto');
  assert.equal((await loadProfile(f.root,'personal')).skillManifestSha256,createHash('sha256').update(manifest).digest('hex'));
  const {execFile}=await import('node:child_process');const {promisify}=await import('node:util');
  const removal=await promisify(execFile)(process.execPath,[original.registration.args[0],'uninstall','--profile','personal','--state-dir',f.root]);
  assert.equal(JSON.parse(removal.stdout).connectionRetained,true);
  f.context.native.replaceConnection = replace;
  await f.install();
  const current = await loadProfile(f.root, 'personal');
  assert.equal(current.runtimeVersion, upgradeVersion);
  assert.notEqual(current.runtimeDir, original.runtimeDir);
  assert.ok(matchesRegistration(f.entries.get('lucy-personal'), current.registration));
  await fs.stat(original.registration.args[0]);
});

test('changed native configuration namespace cannot remove a still-referenced credential', async t => {
  const f = await fixture(t);
  f.context.clientNamespace = path.join(f.temporary, 'client-A/config.toml');
  await f.install();
  f.context.clientNamespace = path.join(f.temporary, 'client-B/config.toml');
  await assert.rejects(f.run(['uninstall', '--profile', 'personal', '--remove-connection']), { code: 'CLIENT_NAMESPACE_CHANGED' });
  await assert.rejects(f.install(), { code: 'CLIENT_NAMESPACE_CHANGED' });
  assert.equal((await loadProfile(f.root, 'personal')).token, TOKEN);
  assert.ok(f.entries.has('lucy-personal'));
});

test('explicit hidden-input rotation reads a replacement instead of silently reusing the old credential', async t => {
  const f = await fixture(t);
  await f.install();
  const replacement = 'synthetic-replacement-token-for-tests';
  const tty = new PassThrough();
  tty.isTTY = true;
  let prompted = 0;
  tty.setRawMode = raw => { if (raw) { prompted++; setImmediate(() => tty.write(replacement + '\r')); } };
  f.context.input = tty;
  await f.run(['install', '--client', 'codex', '--profile', 'personal', '--endpoint', 'http://127.0.0.1:7879/mcp', '--skill-dir', f.skill, '--replace-credential']);
  assert.equal(prompted, 1);
  assert.equal((await loadProfile(f.root, 'personal')).token, replacement);
  assert.ok(!f.output().includes(replacement));
});

test('self-invoked uninstall compares the recorded ownership digest, not the current package against itself', async t => {
  const f = await fixture(t);
  await f.install();
  const source = path.join(f.temporary, 'repacked-source');
  await fs.cp(SOURCE, source, { recursive: true });
  const file = path.join(source, 'release.json');
  const metadata = JSON.parse(await fs.readFile(file, 'utf8'));
  const [major, minor, patch] = metadata.version.split('.');
  const repackedVersion = `${major}.${minor}.${Number.parseInt(patch, 10) + 1}-test`;
  metadata.version = repackedVersion;
  await fs.writeFile(file, JSON.stringify(metadata));
  await fs.rm(f.skill, { recursive: true });
  await buildPackage({ sourceDir: source, outDir: f.skill });
  f.context.sourceDir = f.skill;
  await assert.rejects(f.run(['uninstall', '--profile', 'personal']), { code: 'PACKAGE_TRUST_DIGEST_MISMATCH' });
  assert.ok(f.entries.has('lucy-personal'));
  assert.equal(JSON.parse(await fs.readFile(path.join(f.skill, 'release.json'), 'utf8')).version, repackedVersion);
});

test('SC-21 installs into a neutral directory with packageKind and external digest, custom server name, and refuses foreign dirs', async t => {
  const f = await fixture(t);
  const digest = await f.digestOf();
  await assert.rejects(
    main(['install', '--client', 'codex', '--profile', 'personal', '--endpoint', 'http://127.0.0.1:7879/mcp', '--token-file', f.credential, '--skill-dir', f.skill, '--state-dir', f.root], f.context),
    { code: 'PACKAGE_TRUST_DIGEST_REQUIRED' }
  );
  await assert.rejects(
    main(['install', '--client', 'codex', '--profile', 'personal', '--endpoint', 'http://127.0.0.1:7879/mcp', '--token-file', f.credential, '--skill-dir', f.skill, '--state-dir', f.root, '--manifest-sha256', '0'.repeat(64)], f.context),
    { code: 'PACKAGE_TRUST_DIGEST_MISMATCH' }
  );

  const foreign = path.join(f.temporary, 'skills', 'customer-connect');
  await fs.mkdir(foreign, { recursive: true });
  await fs.writeFile(path.join(foreign, 'keep.txt'), 'sentinel');
  const installAt = dir => f.run(['install', '--client', 'codex', '--profile', 'personal', '--endpoint', 'http://127.0.0.1:7879/mcp', '--token-file', f.credential, '--skill-dir', dir, '--server-name', 'customer-gateway']);
  await assert.rejects(installAt(foreign), { code: 'SKILL_CONFLICT' });
  assert.equal(await fs.readFile(path.join(foreign, 'keep.txt'), 'utf8'), 'sentinel');
  assert.equal(f.entries.size, 0);

  const neutral = path.join(f.temporary, 'skills', 'customer-connect-owned');
  await installAt(neutral);
  const profile = await loadProfile(f.root, 'personal');
  assert.equal(profile.serverName, 'customer-gateway');
  assert.ok(f.entries.has('customer-gateway'));
  assert.equal(JSON.parse(await fs.readFile(path.join(neutral, 'release.json'), 'utf8')).packageKind, 'mcp-client-connect-skill');
  await f.run(['install', '--client', 'codex', '--profile', 'personal', '--endpoint', 'http://127.0.0.1:7879/mcp', '--token-file', f.credential, '--skill-dir', neutral]);
  assert.equal((await loadProfile(f.root, 'personal')).serverName, 'customer-gateway');
  assert.ok(f.entries.has('customer-gateway'));
  await assert.rejects(
    f.run(['install', '--client', 'codex', '--profile', 'personal', '--endpoint', 'http://127.0.0.1:7879/mcp', '--token-file', f.credential, '--skill-dir', neutral, '--server-name', 'other-gateway']),
    { code: 'PROFILE_CONFLICT' }
  );
  assert.equal((await loadProfile(f.root, 'personal')).serverName, 'customer-gateway');
  assert.equal(f.entries.has('other-gateway'), false);
  await installAt(neutral);
  let doctorExit;
  f.context.setExitCode = code => { doctorExit = code; };
  f.context.transportFactory = () => ({
    async send(message) {
      if (message.method === 'initialize') return [{ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-03-26', capabilities: {}, serverInfo: { name: 'test', version: '1' } } }];
      if (message.method === 'notifications/initialized') return [];
      if (message.method === 'tools/list') return [{ jsonrpc: '2.0', id: 2, result: { tools: [{ name: 'lucy_query', inputSchema: { type: 'object' } }] } }];
      throw new Error(`unexpected method ${message.method}`);
    },
    async close() {}
  });
  await f.run(['doctor', '--profile', 'personal']);
  assert.equal(doctorExit, undefined);
  assert.match(f.output(), /DIAG_REACHABLE/);
  await f.run(['uninstall', '--profile', 'personal']);
  await assert.rejects(fs.stat(neutral), { code: 'ENOENT' });
  await f.run(['uninstall', '--profile', 'personal', '--remove-connection']);
  assert.equal(f.entries.has('customer-gateway'), false);

  const original = await fixture(t);
  await original.install();
  assert.equal((await loadProfile(original.root, 'personal')).serverName, 'lucy-personal');
  await original.install();
  assert.equal((await loadProfile(original.root, 'personal')).serverName, 'lucy-personal');
  assert.ok(original.entries.has('lucy-personal'));
});
