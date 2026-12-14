import { spawn } from 'node:child_process';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import path from 'node:path';

const SERVICE = 'com.lucy.connect.credentials.v1';
const TOKEN = /^[A-Za-z0-9._~+/=-]{16,16384}$/;
export class CredentialError extends Error {
  constructor(code, message) { super(message); this.name = 'CredentialError'; this.code = code; }
}
const failure = () => new CredentialError('CREDENTIAL_STORE_UNAVAILABLE', '无法访问系统凭据存储；请核对钥匙串解锁状态与宿主执行权限。受限执行环境中可通过宿主标准单次命令审批或本机终端运行同一可信入口，不关闭全局 sandbox、不改用明文存储，也不读取私有凭据文件。');
export function credentialBinding(root, name, profile) {
  return createHash('sha256').update(JSON.stringify([path.resolve(root), name, profile.endpoint, profile.clientNamespace])).digest('hex');
}
export function validCredentialRef(ref) {
  return ref && typeof ref === 'object' && !Array.isArray(ref)
    && Object.keys(ref).sort().join(',') === 'account,binding,provider'
    && ref.provider === 'macos-keychain' && /^[a-f0-9]{64}$/.test(ref.binding)
    && new RegExp(`^lcs-${ref.binding.slice(0,32)}-[a-f0-9-]{36}$`).test(ref.account);
}
// The subprocess authentication pipe is deliberately never forwarded to logs,
// model tools or the parent CLI output. No shell or Token argv is used.
async function security(args, input) {
  return new Promise((resolve, reject) => {
    const child = spawn('/usr/bin/security', args, { stdio: ['pipe','pipe','pipe'] });
    let stdout = '', bytes = 0, settled = false;
    const timer = setTimeout(() => { child.kill(); finish(false); }, 20000);
    function finish(ok, status) { if(settled)return; settled=true; clearTimeout(timer); if(ok)resolve({stdout});else {const error=failure();if(Number.isInteger(status))error.status=status;reject(error);} }
    child.on('error', () => finish(false));
    child.stdout.on('data', chunk => { bytes+=chunk.length; if(bytes>65536){child.kill();finish(false);}else stdout+=chunk; });
    child.stderr.on('data', chunk => { bytes+=chunk.length; if(bytes>65536){child.kill();finish(false);} });
    child.stdin.on('error', () => {});
    child.on('close', code => finish(code===0,code));
    child.stdin.end(input || '');
  });
}
export function createCredentialStore({ platform = process.platform, run = security, onAllocate = async()=>{}, onReleased = async()=>{} } = {}) {
  function supported() { if(platform!=='darwin')throw new CredentialError('CREDENTIAL_STORE_UNSUPPORTED', '此系统尚未认证自动凭据存储；请使用宿主的手工 MCP 私有凭据入口，已有连接可继续使用。'); }
  function check(ref) { supported(); if(!validCredentialRef(ref))throw new CredentialError('CREDENTIAL_REFERENCE_INVALID', '系统凭据引用无效；请核对原接入配置，不读取或复制凭据文件。'); }
  async function get(ref) {
    check(ref);
    try { const {stdout}=await run(['find-generic-password','-s',SERVICE,'-a',ref.account,'-w']); const token=stdout.trim();if(!TOKEN.test(token))throw failure();return token; }
    catch { throw failure(); }
  }
  async function remove(ref) { check(ref);try{await run(['delete-generic-password','-s',SERVICE,'-a',ref.account]);}catch(error){if(error.status!==44)throw failure();}await onReleased(ref); }
  return {
    async put(token,binding) {
      supported();
      if(typeof token!=='string'||!TOKEN.test(token)||typeof binding!=='string'||!/^[a-f0-9]{64}$/.test(binding))throw new CredentialError('CREDENTIAL_INPUT', '个人凭据或实例绑定格式无效。');
      const ref={provider:'macos-keychain',binding,account:`lcs-${binding.slice(0,32)}-${randomUUID()}`};
      await onAllocate(ref);
      // security interactive mode accepts the command on stdin; quotes and
      // control characters are excluded by TOKEN, not escaped through a shell.
      try {
        await run(['-i'],`add-generic-password -s "${SERVICE}" -a "${ref.account}" -w "${token}"\n`);
        const read=await get(ref);
        if(read.length!==token.length||!timingSafeEqual(Buffer.from(read),Buffer.from(token)))throw failure();
        return ref;
      } catch { await remove(ref).catch(()=>{});throw failure(); }
    },
    get,
    remove,
  };
}
export async function resolveCredential(root, name, profile, store = createCredentialStore()) {
  if(profile.credentialRef) {
    if(!validCredentialRef(profile.credentialRef)||profile.credentialRef.binding!==credentialBinding(root,name,profile))throw new CredentialError('CREDENTIAL_BINDING_CHANGED','凭据引用与原实例或配置位置不符；请恢复原配置或重新接入，不复用其他身份的凭据。');
    return {...profile,token:await store.get(profile.credentialRef)};
  }
  // Legacy profiles remain readable so an upgrade cannot strand pure MCP users.
  return profile;
}
