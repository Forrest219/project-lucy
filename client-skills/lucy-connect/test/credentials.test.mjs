import test from 'node:test';
import assert from 'node:assert/strict';
import { createCredentialStore, credentialBinding, resolveCredential, validCredentialRef } from '../scripts/lib/credentials.mjs';
const TOKEN='synthetic-keychain-test-only-value';
function fake() {
  const entries=new Map(),calls=[];
  const run=async(args,input)=>{
    calls.push({args,input});
    if(args[0]==='-i'){const account=input.match(/-a "([^"]+)"/)[1],value=input.match(/-w "([^"]+)"/)[1];entries.set(account,value);return{stdout:''};}
    const account=args[args.indexOf('-a')+1];
    if(args[0]==='delete-generic-password'){if(!entries.delete(account))throw{status:44};return{stdout:''};}
    if(!entries.has(account))throw{status:44};return{stdout:entries.get(account)+'\n'};
  };
  return{store:createCredentialStore({platform:'darwin',run}),calls,entries};
}
test('keychain secret is confined to stdin and read pipe, reference has no token, remove is idempotent',async()=>{
  const f=fake(),ref=await f.store.put(TOKEN,'a'.repeat(64));
  assert.ok(validCredentialRef(ref));assert.ok(!JSON.stringify(ref).includes(TOKEN));
  assert.ok(f.calls.every(c=>!JSON.stringify(c.args).includes(TOKEN)));
  assert.ok(f.calls[0].input.includes(TOKEN));assert.equal(f.calls[0].args[0],'-i');
  assert.ok((await f.store.get(ref))===TOKEN);await f.store.remove(ref);await f.store.remove(ref);assert.equal(f.entries.size,0);
});
test('new credentials have independent references even for the same profile binding',async()=>{
  const f=fake(),a=await f.store.put(TOKEN,'b'.repeat(64)),b=await f.store.put(TOKEN,'b'.repeat(64));
  assert.notEqual(a.account,b.account);await f.store.remove(a);assert.ok((await f.store.get(b))===TOKEN);
});
test('profile reference binding prevents silent instance, name or private-root changes',async()=>{
  const f=fake(),meta={endpoint:'https://lucy.example/mcp',clientNamespace:'/private/client/config'};
  const ref=await f.store.put(TOKEN,credentialBinding('/private/state','company',meta));
  const p={...meta,credentialRef:ref};assert.ok((await resolveCredential('/private/state','company',p,f.store)).token===TOKEN);
  for(const [root,name,profile]of[['/private/other','company',p],['/private/state','different',p],['/private/state','company',{...p,endpoint:'https://other.example/mcp'}]])await assert.rejects(resolveCredential(root,name,profile,f.store),{code:'CREDENTIAL_BINDING_CHANGED'});
});
test('legacy profile resolution preserves existing pure MCP connections',async()=>{
  const profile={token:TOKEN,endpoint:'http://127.0.0.1/mcp'};
  assert.equal(await resolveCredential('/private/state','old',profile,{get(){throw new Error('must not use keychain')}}),profile);
});
test('unverified platforms reject new keychain storage with manual recovery',async()=>{
  const s=createCredentialStore({platform:'linux',run(){throw new Error('must not execute')}});
  await assert.rejects(s.put(TOKEN,'a'.repeat(64)),{code:'CREDENTIAL_STORE_UNSUPPORTED'});
});
test('unsafe credential references and token syntax cannot inject a command',async()=>{
  const f=fake();await assert.rejects(f.store.put('bad"\ncommand','a'.repeat(64)),{code:'CREDENTIAL_INPUT'});
  await assert.rejects(f.store.get({provider:'macos-keychain',account:'-other',binding:'a'.repeat(64)}),{code:'CREDENTIAL_REFERENCE_INVALID'});
  assert.equal(f.calls.length,0);
});
test('provider failures and wrong read-back are fixed errors without native content',async()=>{
  let deleted=false;
  const s=createCredentialStore({platform:'darwin',run:async(args)=>{
    if(args[0]==='delete-generic-password'){deleted=true;return{stdout:''};}
    return{stdout:args[0]==='find-generic-password'?'a-different-synthetic-value':''};
  }});
  await assert.rejects(s.put(TOKEN,'a'.repeat(64)),e=>e.code==='CREDENTIAL_STORE_UNAVAILABLE'&&!e.message.includes(TOKEN));assert.ok(deleted);
  const broken=createCredentialStore({platform:'darwin',run:async()=>{throw new Error(TOKEN)}});
  await assert.rejects(broken.get({provider:'macos-keychain',binding:'a'.repeat(64),account:'lcs-'+ 'a'.repeat(32)+'-12345678-1234-1234-1234-123456789abc'}),e=>!e.message.includes(TOKEN));
});

test('allocation ownership is recorded before any OS write and survives cleanup failure',async()=>{
  const order=[];let retained;
  const store=createCredentialStore({platform:'darwin',onAllocate:async ref=>{order.push('record');retained=ref;},onReleased:async()=>{order.push('released');},run:async(args)=>{
    order.push(args[0]);if(args[0]==='-i')return{stdout:''};throw new Error('controlled inaccessible keychain');
  }});
  await assert.rejects(store.put(TOKEN,'c'.repeat(64)),{code:'CREDENTIAL_STORE_UNAVAILABLE'});
  assert.equal(order[0],'record');assert.ok(validCredentialRef(retained));assert.ok(!order.includes('released'));
});

test('allocation journal failure prevents creating any secret',async()=>{
  let writes=0;const store=createCredentialStore({platform:'darwin',onAllocate:async()=>{throw new Error('journal unavailable');},run:async()=>{writes++;return{stdout:''};}});
  await assert.rejects(store.put(TOKEN,'d'.repeat(64)));assert.equal(writes,0);
});
