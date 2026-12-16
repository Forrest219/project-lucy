#!/usr/bin/env node
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { defaultStateRoot, saveProfile, loadProfile, listProfiles, removeProfile, installRuntime, profileSummary, StoreError, repairLock, withStoreTransaction, recordCredentialAllocation, credentialAllocations, releaseCredentialAllocation } from './lib/store.mjs';
import { validateEndpoint, createHttpTransport, runBridge, BridgeError } from './lib/bridge.mjs';
import * as native from './lib/native.mjs';
import { createCredentialStore, resolveCredential, credentialBinding, CredentialError } from './lib/credentials.mjs';
import { diagnoseConnection } from './lib/diagnostics.mjs';

const SOURCE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUNTIME_FILES = ['scripts/lucy-connect.mjs', 'scripts/package.mjs', 'scripts/lib/store.mjs', 'scripts/lib/bridge.mjs', 'scripts/lib/native.mjs', 'scripts/lib/credentials.mjs', 'scripts/lib/diagnostics.mjs'];
const COMMANDS = new Set(['install', 'status', 'list', 'doctor', 'manual', 'uninstall', 'bridge', 'repair-lock', 'repair-credentials', 'help']);
const TRANSACTION=Symbol('owned store transaction');
class InputError extends Error { constructor(code, message) { super(message); this.code = code; } }
async function canonicalLocation(file) {
  try { return await fs.realpath(file); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const parent = path.dirname(file);
    if (parent === file) throw error;
    return path.join(await canonicalLocation(parent), path.basename(file));
  }
}
async function clientNamespace(client) {
  const file = client === 'codex' ? path.resolve(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'config.toml')
    : process.env.CLAUDE_CONFIG_DIR ? path.resolve(process.env.CLAUDE_CONFIG_DIR, '.claude.json') : path.join(os.homedir(), '.claude.json');
  return canonicalLocation(file);
}
function parse(argv) {
  const command = argv[0] || 'help';
  if (!COMMANDS.has(command)) throw new InputError('INVALID_COMMAND', '未知命令；运行 help 查看接入步骤。');
  const opts = {};
  const allowed = new Set(['client', 'profile', 'endpoint', 'token-file', 'state-dir', 'skill-dir', 'server-name', 'manifest-sha256', 'remove-connection', 'replace-credential', 'credential-store']);
  for (let i = 1; i < argv.length; i++) {
    const key = argv[i].startsWith('--') ? argv[i].slice(2) : '';
    if (!allowed.has(key) || Object.hasOwn(opts, key)) throw new InputError('INVALID_OPTION', '存在未知或重复参数；凭据不能通过命令参数传入。');
    if (['remove-connection', 'replace-credential'].includes(key)) opts[key] = true;
    else {
      if (!argv[i + 1] || argv[i + 1].startsWith('--')) throw new InputError('INVALID_OPTION', '缺少参数值。');
      opts[key] = argv[++i];
    }
  }
  if (opts.profile && !/^[a-z][a-z0-9-]{0,47}$/.test(opts.profile)) throw new InputError('INVALID_PROFILE', '接入配置名称须为小写字母开头的字母、数字或连字符，最长48字符。');
  if (opts['server-name'] && !/^[A-Za-z][A-Za-z0-9._-]{0,63}$/.test(opts['server-name'])) throw new InputError('INVALID_SERVER_NAME', '服务登记名须为 ASCII 标识，以字母开头，最长64字符。');
  if (opts['manifest-sha256'] && !/^[a-f0-9]{64}$/.test(opts['manifest-sha256'])) throw new InputError('PACKAGE_TRUST_DIGEST_INVALID', '清单摘要须为 64 位小写十六进制。');
  return { command, opts };
}
async function readCredential(file, input, errorOutput) {
  let token;
  if (file) {
    let handle;
    try {
      handle=await fs.open(file,constants.O_RDONLY|(constants.O_NOFOLLOW||0));
      const info=await handle.stat();
      if (!info.isFile() || info.size > 16384 || (info.mode&0o077) || (typeof process.getuid==='function'&&info.uid!==process.getuid())) throw new InputError('CREDENTIAL_INPUT', '凭据文件须为当前用户私有的普通小文件（0600），不能使用符号链接。');
      token=(await handle.readFile('utf8')).trim();
    } catch(error) {
      if(error instanceof InputError)throw error;
      throw new InputError('CREDENTIAL_INPUT','无法安全读取指定凭据文件；请核对私有权限、归属及文件位置。');
    } finally {await handle?.close();}
  } else {
    if (!input.isTTY || !input.setRawMode) throw new InputError('CREDENTIAL_INPUT', '请通过 --token-file 指定只包含个人 Token 的文件；不要将 Token 贴入聊天或命令参数。');
    errorOutput.write('输入个人 Lucy Token（不回显）：');
    token = await new Promise((resolve, reject) => {
      let text = '';
      const cleanup = () => { input.off('data', onData); input.setRawMode(false); input.pause(); errorOutput.write('\n'); };
      const onData = chunk => {
        for (const char of String(chunk)) {
          if (char === '\u0003') { cleanup(); reject(new InputError('CANCELLED', '接入已取消。')); return; }
          if (char === '\r' || char === '\n') { cleanup(); resolve(text); return; }
          if (char === '\u007f') text = text.slice(0, -1);
          else if (char >= ' ' && char <= '~') text += char;
          if (text.length > 16384) { cleanup(); reject(new InputError('CREDENTIAL_INPUT', '凭据长度不符合要求。')); return; }
        }
      };
      input.setRawMode(true); input.resume(); input.on('data', onData);
    });
  }
  if (!/^[A-Za-z0-9._~+/=-]{16,16384}$/.test(token)) throw new InputError('CREDENTIAL_INPUT', '凭据输入不唯一或格式不正确；文件仅保留个人 Token，不包含说明或其他密钥。');
  return token;
}
async function maybeLoad(root, name) {
  try { return await loadProfile(root, name); }
  catch (error) { if (['ENOENT', 'PROFILE_NOT_FOUND', 'NOT_FOUND'].includes(error.code)) return null; throw error; }
}
async function installSkillCopy(source, destination, verifyPackage, ownedDigest, expectedManifestSha256) {
  destination = path.resolve(destination);
  const root = path.parse(destination).root;
  if (destination === root || destination === path.dirname(destination)) throw new InputError('SKILL_PATH', 'Skill 安装目录不能是文件系统根目录。');
  // Refuse symlink ancestors rather than writing through an unrelated location.
  let current = destination;
  while (current !== path.dirname(current)) {
    try { if ((await fs.lstat(current)).isSymbolicLink()) throw new InputError('SKILL_PATH', 'Skill 安装路径不能经过符号链接。'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    current = path.dirname(current);
  }
  let previous;
  const incoming = await verifyPackage({ dir: source, expectedManifestSha256 });
  try {
    const existingStat = await fs.lstat(destination);
    if (!existingStat.isDirectory() || existingStat.isSymbolicLink()) throw new InputError('SKILL_CONFLICT', 'Skill 安装路径不是本工具拥有的目录，已保留原文件。');
    const entries = await fs.readdir(destination);
    if (entries.length === 0) {
      /* empty directory may receive a first install */
    } else {
      let existing;
      try { existing = await verifyPackage({ dir: destination }); }
      catch { throw new InputError('SKILL_CONFLICT', '目标目录不属于本接入包，已保留原文件。'); }
      if (existing.manifestSha256 === incoming.manifestSha256) return incoming;
      if (existing.manifestSha256 !== ownedDigest) throw new InputError('SKILL_CONFLICT', '现有 Skill 版本或内容不同，已保留；请先核对旧指导目录，已有 MCP 运行文件不会删除。');
      previous = existing;
    }
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const parent = path.dirname(destination);
  await fs.mkdir(parent, { recursive: true });
  const temp = await fs.mkdtemp(path.join(parent, '.lucy-connect-'));
  const staged = path.join(temp, 'payload');
  const backup = path.join(temp, 'previous');
  let retainRecovery = false;
  try {
    await fs.cp(source, staged, { recursive: true, force: false, errorOnExist: true });
    await verifyPackage({ dir: staged, expectedManifestSha256: incoming.manifestSha256 });
    if (previous) {
      const current = await verifyPackage({ dir: destination, expectedManifestSha256: ownedDigest });
      if (!current.trusted) throw new InputError('SKILL_CONFLICT', 'Skill 内容发生变化，升级已停止。');
      await fs.rename(destination, backup);
    }
    try {
      const existing = await fs.lstat(destination).catch(() => null);
      if (existing) {
        if (!existing.isDirectory() || existing.isSymbolicLink() || (await fs.readdir(destination)).length !== 0) {
          throw new InputError('SKILL_CONFLICT', '目标目录不属于本接入包，已保留原文件。');
        }
        await fs.rmdir(destination);
      }
      await fs.mkdir(destination); // Claim a previously absent name, without overwriting another install.
      await fs.rename(staged, destination);
    } catch (error) {
      if (previous) {
        const contents = await fs.readdir(destination).catch(() => null);
        if (contents?.length === 0) await fs.rmdir(destination);
        if (!await fs.lstat(destination).catch(() => null)) await fs.rename(backup, destination);
        else { retainRecovery = true; throw new InputError('SKILL_RECOVERY_NEEDED', '升级期间安装目录被其他任务修改；旧指导保留在同级 .lucy-connect 恢复目录，请核对后恢复。'); }
      }
      throw new InputError('SKILL_INSTALL_PENDING', 'Skill 复制尚未完成；请核对安装目录后重试，未删除其他配置。');
    }
    return incoming;
  } finally { if (!retainRecovery) await fs.rm(temp, { recursive: true, force: true }); }
}
export async function main(argv = process.argv.slice(2), context = {}) {
  const input = context.input || process.stdin;
  const output = context.output || process.stdout;
  const errorOutput = context.error || process.stderr;
  const clients = context.native || native;
  const { command, opts } = parse(argv);
  const root = path.resolve(opts['state-dir'] || defaultStateRoot());
  if(['install','uninstall','repair-credentials'].includes(command)&&!context[TRANSACTION]) {
    if(command==='install') {
      validateEndpoint(opts.endpoint);
      if (!opts['manifest-sha256']) throw new InputError('PACKAGE_TRUST_DIGEST_REQUIRED', '安装须提供供应方外部转交的 --manifest-sha256。');
      const {verifyPackage}=await import('./package.mjs');
      await verifyPackage({dir:context.sourceDir||SOURCE, expectedManifestSha256: opts['manifest-sha256']});
    }
    return withStoreTransaction(root,()=>main(argv,{...context,[TRANSACTION]:true}),{create:command==='install'});
  }
  const credentials = context.credentials || createCredentialStore({
    onAllocate:async ref=>recordCredentialAllocation(root,opts.profile,ref,{endpoint:validateEndpoint(opts.endpoint),clientNamespace:context.clientNamespace||await clientNamespace(opts.client)}),
    onReleased:async ref=>releaseCredentialAllocation(root,opts.profile,ref),
  });
  const credentialMode = opts['credential-store'] || context.credentialStoreMode || 'keychain';
  if (!['keychain', 'private-file'].includes(credentialMode)) throw new InputError('CREDENTIAL_STORE_INVALID', '凭据存储方式无效。');
  const say = value => output.write(JSON.stringify(value) + '\n');
  if (command === 'help') {
    output.write('接入：install --client codex|claude-code --profile 名称 --endpoint URL --manifest-sha256 摘要 [--token-file 路径] [--server-name 登记名]\nstatus|doctor|uninstall --profile 名称；list；manual --client 客户端 --endpoint URL\nrepair-lock 核对已退出写进程并修复遗留锁；repair-credentials --profile 名称只清理未引用的本工具系统凭据。\n默认使用 macOS 系统钥匙串；--credential-store private-file 是显式明文兼容模式，不提供模型读取隔离。其他未认证系统使用 manual。\n可选 --state-dir 私有目录；未传 --server-name 时保持 lucy-<profile> 占位；uninstall 默认只移除 Skill，--remove-connection 明确移除本连接。\n'); return;
  }
  if (Number(process.versions.node.split('.')[0]) < 22) throw new InputError('NODE_VERSION', '接入工具需要 Node.js 22 或更高版本；也可使用客户端原有的手工 MCP 配置。');
  if (command === 'list') { say(await listProfiles(root)); return; }
  if (command === 'repair-lock') { say(await repairLock(root)); return; }
  if (command === 'manual') {
    const endpoint = validateEndpoint(opts.endpoint);
    if (!['codex', 'claude-code', 'cursor', 'generic'].includes(opts.client || 'generic')) throw new InputError('UNSUPPORTED_CLIENT', '请明确使用 codex、claude-code、cursor 或 generic。');
    const client = opts.client || 'generic';
    const config = client === 'codex'
      ? `[mcp_servers.lucy]\nurl = ${JSON.stringify(endpoint)}\nbearer_token_env_var = "LUCY_PERSONAL_TOKEN"\n`
      : { mcpServers: { lucy: { type: 'http', url: endpoint, headers: { Authorization: 'Bearer <在宿主私有配置中填写个人Token>' } } } };
    say({ mode: 'manual', client, endpoint, config, location: client === 'codex' ? '~/.codex/config.toml（用户配置）' : client === 'cursor' ? '~/.cursor/mcp.json（用户配置）' : '客户端原有 MCP 私有配置入口', next: client === 'codex' ? '通过本机安全凭据流程设置 LUCY_PERSONAL_TOKEN，并确认新启动的客户端进程实际继承；不要只在安装子进程中设置。新开会话后验证工具及真实首问。' : '把模板中的个人凭据占位在宿主私有配置入口填写，保留其他 MCP 连接；含真实密钥的 JSON 不放入命令参数或聊天。若有本机 Node 环境，优先使用本工具 install 的无密钥原生登记路径。重载后验证工具及真实首问。' }); return;
  }
  if (!opts.profile) throw new InputError('INVALID_PROFILE', '请明确指定 --profile 接入配置名称。');
  if(command==='repair-credentials') {
    const current=await maybeLoad(root,opts.profile);
    const active=new Set([...(current?.credentialRef?[current.credentialRef]:[]),...(current?.retiredCredentialRefs||[])].map(ref=>ref.account));
    let removed=0,retained=0;
    for(const record of await credentialAllocations(root,opts.profile)) {
      if(active.has(record.credentialRef.account)){retained++;continue;}
      try{await credentials.remove(record.credentialRef);removed++;}catch{retained++;break;}
    }
    retained=(await credentialAllocations(root,opts.profile)).length;
    say({removedOrphans:removed,protectedReferencesPreserved:active.size,retained,next:'只清理有本工具分配记录且未被当前profile或回滚记录引用的系统项；未更改连接或服务端Token。'});return;
  }
  if (command === 'bridge') { await runBridge({ profile: await resolveCredential(root,opts.profile,await loadProfile(root, opts.profile),credentials), input, output, error: errorOutput }); return; }
  if (command === 'install') {
    if (!['darwin', 'linux'].includes(context.platform || process.platform)) throw new InputError('UNSUPPORTED_PLATFORM', '该系统尚未实现自动接入；请运行 manual 并在客户端原有 MCP 入口配置个人凭据。');
    clients.clientBinary(opts.client);
    const endpoint = validateEndpoint(opts.endpoint);
    const source = context.sourceDir || SOURCE;
    const { verifyPackage } = await import('./package.mjs');
    if (!opts['manifest-sha256']) throw new InputError('PACKAGE_TRUST_DIGEST_REQUIRED', '安装须提供供应方外部转交的 --manifest-sha256。');
    const release = await verifyPackage({ dir: source, expectedManifestSha256: opts['manifest-sha256'] });
    const old = await maybeLoad(root, opts.profile);
    const namespace = context.clientNamespace || await clientNamespace(opts.client);
    if (old && old.clientNamespace !== namespace) throw new InputError('CLIENT_NAMESPACE_CHANGED', '客户端配置位置与最初登记不同；请恢复原 CODEX_HOME／CLAUDE_CONFIG_DIR 后重试，或为新位置使用新的接入配置名称。');
    if (old && (old.endpoint !== endpoint || old.client !== opts.client)) throw new InputError('PROFILE_CONFLICT', '该名称绑定了其他实例或客户端；请使用新的接入配置名称。');
    if(['removal_requested','removal_pending'].includes(old?.state)&&!opts['replace-credential'])throw new InputError('CONNECTION_REMOVAL_PENDING','已有未完成的移除请求；先重跑uninstall --remove-connection核实并完成清理，或明确提供个人凭据并使用--replace-credential重新接入。');
    const oldToken = old && !opts['replace-credential'] ? (await resolveCredential(root,opts.profile,old,credentials)).token : undefined;
    const token = old && !opts['token-file'] && !opts['replace-credential'] ? oldToken : await readCredential(opts['token-file'], input, errorOutput);
    if (old && oldToken !== token && !opts['replace-credential']) throw new InputError('PROFILE_CONFLICT', '凭据与现有配置不同；如需轮换，请明确使用 --replace-credential。');
    if (old?.credentialRef && credentialMode === 'private-file') throw new InputError('CREDENTIAL_DOWNGRADE_BLOCKED','现有系统凭据不可静默降级为明文文件；请保留原存储方式。');
    const version = await clients.clientVersion(opts.client);
    const runtime = await installRuntime(root, source, { version: release.version, files: RUNTIME_FILES });
    const registration = { command: process.execPath, args: [path.join(runtime.runtimeDir, 'scripts/lucy-connect.mjs'), 'bridge', '--profile', opts.profile, '--state-dir', root] };
    if (old?.serverName && opts['server-name'] && opts['server-name'] !== old.serverName) throw new InputError('PROFILE_CONFLICT', '该接入配置已登记其他服务名；不会静默改写既有宿主登记。');
    const serverName = opts['server-name'] || old?.serverName || `lucy-${opts.profile}`;
    const existing = await clients.inspectConnection(opts.client, serverName);
    if (existing && !clients.matchesRegistration(existing, registration) && !clients.matchesRegistration(existing, old?.registration)) throw new InputError('CONNECTION_CONFLICT', '同名连接不属于当前接入配置，现值已保留；请使用新的名称。');
    const skillDir = path.resolve(opts['skill-dir'] || (opts.client === 'codex' ? path.join(os.homedir(), '.agents/skills/lucy-connect') : path.join(os.homedir(), '.claude/skills/lucy-connect')));
    await installSkillCopy(source, skillDir, verifyPackage, old?.skillManifestSha256, opts['manifest-sha256']);
    const binding = credentialBinding(root,opts.profile,{endpoint,clientNamespace:namespace});
    for(const ref of [...(old?.credentialRef?[old.credentialRef]:[]),...(old?.retiredCredentialRefs||[])])await recordCredentialAllocation(root,opts.profile,ref,{endpoint,clientNamespace:namespace});
    const credentialRef = credentialMode === 'keychain' ? (old?.credentialRef && !opts['replace-credential'] ? old.credentialRef : await credentials.put(token,binding)) : undefined;
    // Protect only the immediate rollback reference. Older allocations remain
    // durably owned in the journal and can be explicitly repaired; they must
    // not accumulate into a permanent rotation limit in the live profile.
    const retiredCredentialRefs=old?.credentialRef&&old.credentialRef.account!==credentialRef?.account?[old.credentialRef]:(old?.retiredCredentialRefs||[]).filter(ref=>ref.account!==credentialRef?.account).slice(0,1);
    let saved;
    try {
      saved = await saveProfile(root, opts.profile, { endpoint, ...(credentialRef ? {credentialRef} : {token}), ...(retiredCredentialRefs.length ? {retiredCredentialRefs}:{}), client: opts.client, clientNamespace: namespace, serverName, state: 'registration_pending', runtimeDir: runtime.runtimeDir, runtimeVersion: release.version, skillDir, skillManifestSha256: release.manifestSha256, registration, clientVersion: version }, { replace: Boolean(old), expectedRevision: old?.revision });
    } catch(error) {
      if(credentialRef && credentialRef.account !== old?.credentialRef?.account) {
        try { const current=await maybeLoad(root,opts.profile);if(current?.credentialRef?.account!==credentialRef.account)await credentials.remove(credentialRef); } catch { /* Unknown commit: preserve the credential rather than strand a connection. */ }
      }
      throw error;
    }
    try {
      if (existing && !clients.matchesRegistration(existing, registration)) await clients.replaceConnection(opts.client, serverName, old.registration, registration);
      else await clients.addConnection(opts.client, serverName, registration);
    } catch (error) {
      if (old) {
        // Keep newly allocated references in the recovery metadata until an
        // explicit connection removal; never lose ownership on rollback.
        const retired=credentialRef&&credentialRef.account!==old.credentialRef?.account?[credentialRef]:(old.retiredCredentialRefs||[]).slice(0,1);
        await saveProfile(root, opts.profile, {...old,...(old.skillDir===skillDir?{skillManifestSha256:release.manifestSha256}:{}),...(retired.length?{retiredCredentialRefs:retired}:{})}, { replace: true, expectedRevision: saved.revision });
      }
      throw error;
    }
    const pending = await saveProfile(root, opts.profile, { ...saved, state: 'reload_pending' }, { replace: true, expectedRevision: saved.revision });
    say({ ...profileSummary(pending), credentialStorage: credentialRef ? 'system-keychain' : 'private-file-explicit', ...(credentialRef ? {} : {warning:'此显式兼容方式保存明文凭据；宿主须限制模型读取私有目录，不能视为系统凭据隔离。'}), next: 'Skill 与 MCP 配置分别检查生效；在目标客户端重载或新开会话，调用实际 Lucy 工具并完成一条有来源的授权问答。当前尚未证明宿主工具就绪或首问成功。' });
    return;
  }
  let profile;
  try {profile=await loadProfile(root,opts.profile);}
  catch(error) {
    if(command!=='doctor'||!(error instanceof StoreError))throw error;
    say({diagnostic:'failed',phase:'local_configuration',category:'configuration',code:error.code,message:error.message,nextAction:'check-managed-profile',next:'请核对原配置名称和私有目录，通过status/list查看非敏感摘要；不要读取或粘贴私有凭据文件。',hostVerified:false});
    if(context.setExitCode)context.setExitCode(1);else process.exitCode=1;
    return;
  }
  if (command === 'status') { say({ ...profileSummary(profile), next: profile.state==='removal_requested'?'移除意图已记录，原生连接移除结果待核实；请重跑同一uninstall --remove-connection，不把本机旧状态当作连接仍在。':profile.state==='removal_pending'?'原MCP连接已移除，系统凭据待清理；请处理系统访问权限后重跑同一uninstall --remove-connection。':'本机状态不是宿主首问证据；请在目标客户端验证。' }); return; }
  if (command === 'doctor') {
    if(['removal_requested','removal_pending'].includes(profile.state)) {
      say({diagnostic:'failed',phase:'local_configuration',category:'configuration',code:'CONNECTION_REMOVAL_PENDING',message:profile.state==='removal_requested'?'移除意图已记录，原生连接移除结果待核实。':'原MCP连接已移除，系统凭据清理尚未完成。',nextAction:'finish-removal',next:'请处理本机权限后重跑同一uninstall --remove-connection核实并完成移除；不要把旧本机状态当作已连接。',hostVerified:false,hostState:profile.state});
      if(context.setExitCode)context.setExitCode(1);else process.exitCode=1;return;
    }
    let resolved;
    try {
      resolved=await resolveCredential(root,opts.profile,profile,credentials);
    } catch(error) {
      if(!(error instanceof CredentialError)) throw error;
      say({diagnostic:'failed',phase:'credential',category:'credential',code:error.code,message:error.message,nextAction:'check-system-credential-access',next:'请核对系统凭据解锁状态和宿主执行权限；必要时仅为同一可信诊断命令使用宿主标准单次审批，不关闭全局sandbox或改读私有凭据。',hostVerified:false,hostState:profile.state});
      if(context.setExitCode)context.setExitCode(1);else process.exitCode=1;
      return;
    }
    const result=await diagnoseConnection({profile:resolved,...(context.transportFactory ? {transportFactory:context.transportFactory}:{})});
    say({...result,hostState:profile.state});
    if(result.diagnostic==='failed'){if(context.setExitCode)context.setExitCode(1);else process.exitCode=1;}
    return;
  }
  if (command === 'uninstall') {
    if (opts['remove-connection']) {
      if (profile.clientNamespace !== (context.clientNamespace || await clientNamespace(profile.client))) throw new InputError('CLIENT_NAMESPACE_CHANGED', '当前客户端配置位置不是最初登记的位置；已保留凭据和运行文件，请恢复原配置位置后再移除连接。');
      const allocated=(await credentialAllocations(root,opts.profile)).map(r=>r.credentialRef);
      const ownedRefs=[...new Map([...(profile.credentialRef?[profile.credentialRef]:[]),...(profile.retiredCredentialRefs||[]),...allocated].map(ref=>[ref.account,ref])).values()];
      if(ownedRefs.some(ref=>ref.binding!==credentialBinding(root,opts.profile,profile)))throw new CredentialError('CREDENTIAL_BINDING_CHANGED','凭据清理引用与原实例或配置位置不符，已停止移除连接；请恢复原配置后重试，不删除其他身份的系统凭据。');
      profile=await saveProfile(root,opts.profile,{...profile,state:'removal_requested'},{replace:true,expectedRevision:profile.revision});
      await clients.removeConnection(profile.client, profile.serverName, profile.registration);
      profile=await saveProfile(root,opts.profile,{...profile,state:'removal_pending'},{replace:true,expectedRevision:profile.revision});
      let credentialRetained = false;
      for(const ref of ownedRefs) {
        try{await credentials.remove(ref);}catch{credentialRetained=true;}
      }
      if(!credentialRetained)await removeProfile(root, opts.profile, { expectedRevision: profile.revision });
      say({ connectionRemoved: true, runtimeRetained: true, credentialRetained, profileRetained:credentialRetained, next: credentialRetained ? '连接已移除，系统凭据清理未完成；原profile保留清理引用，处理系统凭据权限后重跑同一移除命令。不影响其他连接。' : '仅移除了本接入配置；其他连接与服务端 Token 保留。共享运行文件留存，避免破坏其他连接引用。' });
    } else {
      try { await fs.lstat(profile.skillDir); }
      catch (error) {
        if (error.code !== 'ENOENT') throw error;
        say({ skillRemoved: true, alreadyAbsent: true, connectionRetained: true, runtimeRetained: true });
        return;
      }
      const { verifyPackage } = await import('./package.mjs');
      if (!profile.skillManifestSha256) throw new InputError('SKILL_CONFLICT', '缺少最初安装的归属摘要，自动删除已停止；请手工核对指导目录。');
      await verifyPackage({ dir: profile.skillDir, expectedManifestSha256: profile.skillManifestSha256 });
      await fs.rm(profile.skillDir, { recursive: true });
      say({ skillRemoved: true, connectionRetained: true, runtimeRetained: true, next: '原 MCP 连接继续引用独立运行目录；新开宿主会话验证问数。' });
    }
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    const known = error instanceof InputError || error instanceof StoreError || error instanceof native.NativeError || error instanceof BridgeError || error instanceof CredentialError;
    const code = error instanceof BridgeError ? `MCP_${String(error.kind).toUpperCase()}` : error.code;
    const packageFailure = typeof code === 'string' && /^PACKAGE_[A-Z_]+$/.test(code);
    process.stderr.write(JSON.stringify({ error: known || packageFailure ? code : 'LOCAL_SETUP_FAILED', message: packageFailure ? '接入包完整性或来源校验未通过；请重新取得可信版本并核对外部清单摘要。' : known ? error.message : '本机接入步骤未完成；请检查文件权限、配置名称和客户端状态后重试。' }) + '\n');
    process.exitCode = 1;
  });
}
