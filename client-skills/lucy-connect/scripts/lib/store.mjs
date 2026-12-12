import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { validCredentialRef, credentialBinding } from './credentials.mjs';
import { AsyncLocalStorage } from 'node:async_hooks';
const transactionScope=new AsyncLocalStorage();

const OWNER = 'lucy-connect';
const MAX_PROFILE_BYTES = 128 * 1024;
const NAME = /^[a-z0-9](?:[a-z0-9-]{0,62})$/;
const VERSION = /^[a-zA-Z0-9][a-zA-Z0-9.-]{0,63}$/;
const PRIVATE_DIRECTORY = 0o700;
const PRIVATE_FILE = 0o600;
const NOFOLLOW = constants.O_NOFOLLOW || 0;

export class StoreError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'StoreError';
    this.code = code;
  }
}

const fail = (code, message) => { throw new StoreError(code, message); };
const digest = (data) => createHash('sha256').update(data).digest('hex');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function defaultStateRoot() {
  return path.join(os.homedir(), '.config', 'lucy-connect');
}

function profileName(name) {
  if (typeof name !== 'string' || !NAME.test(name)) {
    fail('INVALID_NAME', '接入配置名称须为小写字母、数字或连字符，最多 63 个字符。');
  }
  return name;
}

function isOwned(stat) {
  return typeof process.getuid !== 'function' || stat.uid === process.getuid();
}

function checkPrivate(stat, directory = false) {
  if (!isOwned(stat) || (stat.mode & 0o077) !== 0 || (directory ? !stat.isDirectory() : !stat.isFile())) {
    fail('UNSAFE_PERMISSIONS', '接入配置的私有权限或文件类型不符合要求。');
  }
}

async function statOrNull(filename) {
  try { return await fs.lstat(filename); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

// Only tool-owned state paths are mutated. Reject symlink components rather than
// resolving an unexpected destination and writing secrets into it.
async function privateDirectory(directory, { create = false, root = false } = {}) {
  const absolute = path.resolve(directory);
  const parsed = path.parse(absolute);
  let current = parsed.root;
  for (const piece of absolute.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, piece);
    let stat = await statOrNull(current);
    if (!stat && create) {
      await fs.mkdir(current, { mode: PRIVATE_DIRECTORY }).catch((error) => {
        if (error.code !== 'EEXIST') throw error;
      });
      stat = await statOrNull(current);
    }
    if (!stat) return null;
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      fail('UNSAFE_PATH', '接入配置路径含符号链接或非目录，已停止写入。');
    }
  }
  const stat = await fs.lstat(absolute);
  if (!isOwned(stat)) fail('UNSAFE_PERMISSIONS', '接入配置目录不属于当前用户。');
  checkPrivate(await fs.lstat(absolute), true);
  return absolute;
}

async function readPrivate(filename, maxBytes = MAX_PROFILE_BYTES) {
  let handle;
  try {
    handle = await fs.open(filename, constants.O_RDONLY | NOFOLLOW);
    const stat = await handle.stat();
    checkPrivate(stat);
    if (stat.size > maxBytes) fail('INVALID_FILE', '接入配置文件超过允许大小。');
    return await handle.readFile();
  } catch (error) {
    if (error.code === 'ELOOP') fail('UNSAFE_PATH', '接入配置文件不能是符号链接。');
    throw error;
  } finally {
    await handle?.close();
  }
}

async function syncDirectory(directory) {
  let handle;
  try {
    handle = await fs.open(directory, constants.O_RDONLY);
    await handle.sync();
  } catch (error) {
    // Directory fsync is unsupported on some supported filesystems; file fsync
    // and atomic rename still apply. Other I/O failures must remain failures.
    if (!['EINVAL', 'ENOTSUP', 'EISDIR', 'EPERM'].includes(error.code)) throw error;
  } finally { await handle?.close(); }
}

async function atomicWrite(filename, content, { absent = false } = {}) {
  const directory = path.dirname(filename);
  const temp = path.join(directory, `.lucy-${randomUUID()}.tmp`);
  let handle;
  try {
    handle = await fs.open(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NOFOLLOW, PRIVATE_FILE);
    await handle.writeFile(content);
    await handle.sync();
    await handle.close();
    handle = null;
    if (absent) {
      await fs.link(temp, filename);
      await fs.unlink(temp);
    } else {
      const existing = await statOrNull(filename);
      if (existing?.isSymbolicLink() || (existing && !existing.isFile())) {
        fail('UNSAFE_PATH', '接入配置目标不是普通文件。');
      }
      await fs.rename(temp, filename);
    }
    await syncDirectory(directory);
  } finally {
    await handle?.close();
    await fs.unlink(temp).catch((error) => { if (error.code !== 'ENOENT') throw error; });
  }
}

async function rootDirectory(stateRoot, { create = false } = {}) {
  const resolved = await privateDirectory(stateRoot ?? defaultStateRoot(), { create, root: true });
  if (!resolved) return null;
  const marker = path.join(resolved, '.owner.json');
  if (create && !(await statOrNull(marker))) {
    const entries = await fs.readdir(resolved);
    if (entries.some((name) => !/^\.lucy-[a-f0-9-]+\.tmp$/.test(name))) {
      // A racing initializer may have just published its marker.
      if (!(await statOrNull(marker))) fail('UNOWNED_DIRECTORY', '现有目录没有 Lucy 接入归属记录，请选择新的私有目录。');
    }
    try {
      await atomicWrite(marker, JSON.stringify({ owner: OWNER, schemaVersion: 1 }) + '\n', { absent: true });
    } catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  let metadata;
  try { metadata = JSON.parse((await readPrivate(marker)).toString('utf8')); }
  catch (error) {
    if (error instanceof StoreError) throw error;
    fail('INVALID_OWNER', '接入目录归属记录缺失或损坏。');
  }
  if (metadata.owner !== OWNER || metadata.schemaVersion !== 1) {
    fail('INVALID_OWNER', '接入目录归属记录不匹配。');
  }
  return resolved;
}

async function withWriteLock(root, operation, { lockTimeoutMs = 2500 } = {}) {
  if(transactionScope.getStore()===root)return operation();
  const lock = path.join(root, '.write.lock');
  const repair = path.join(root, '.repair.lock');
  const start = performance.now();
  let handle;
  for (;;) {
    const repairStat = await statOrNull(repair);
    if (repairStat) {
      if (repairStat.isSymbolicLink() || !repairStat.isFile()) fail('UNSAFE_PATH', '锁修复记录不是普通文件，已停止写入。');
      checkPrivate(repairStat);
      if (performance.now() - start >= lockTimeoutMs) fail('STORE_BUSY', '锁修复正在进行，请等待修复任务结束后重试；未修改现有配置。');
      await delay(15);
      continue;
    }
    try {
      handle = await fs.open(lock, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NOFOLLOW, PRIVATE_FILE);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const stat = await statOrNull(lock);
      if (!stat) continue;
      if (!stat.isFile() || stat.isSymbolicLink()) fail('UNSAFE_PATH', '接入配置锁不是普通文件。');
      checkPrivate(stat);
      if (performance.now() - start >= lockTimeoutMs) fail('STORE_BUSY', '另一接入任务正在写入，请稍后重试；未修改现有配置。');
      await delay(15);
      continue;
    }
    try {
      await handle.writeFile(JSON.stringify({ owner: OWNER, pid: process.pid }) + '\n');
      await handle.sync();
      break;
    } catch (error) {
      await handle.close();
      await fs.unlink(lock);
      throw error;
    }
  }
  try { return await operation(); }
  finally {
    await handle.close();
    await fs.unlink(lock);
    await syncDirectory(root);
  }
}

// Native configuration and system credentials participate in the same owned
// store operation. Nested profile writes reuse this lock; other async callers
// and other processes still acquire the normal, explicitly repairable lock.
export async function withStoreTransaction(stateRoot, operation, {create=true}={}) {
  const root=await rootDirectory(stateRoot,{create});
  if(!root)return operation();
  return withWriteLock(root,()=>transactionScope.run(root,operation));
}

export async function recordCredentialAllocation(stateRoot,name,ref,metadata) {
  profileName(name);
  if(!validCredentialRef(ref)||ref.binding!==credentialBinding(stateRoot,name,metadata))fail('INVALID_PROFILE','系统凭据分配引用与目标不符。');
  const root=await rootDirectory(stateRoot,{create:true});
  return withWriteLock(root,async()=>{
    await privateDirectory(path.join(root,'credential-allocations'),{create:true});
    await atomicWrite(path.join(root,'credential-allocations',ref.account+'.json'),JSON.stringify({owner:OWNER,schemaVersion:1,name,endpoint:safeEndpoint(metadata.endpoint),clientNamespace:metadata.clientNamespace,credentialRef:ref})+'\n');
  });
}

export async function credentialAllocations(stateRoot,name) {
  profileName(name);const root=await rootDirectory(stateRoot);if(!root)return[];
  const directory=await privateDirectory(path.join(root,'credential-allocations'));if(!directory)return[];
  const records=[];
  for(const file of await fs.readdir(directory)) {
    if(/^\.lucy-[a-f0-9-]{36}\.tmp$/.test(file)) {
      // An interrupted allocation rename cannot have started the OS write:
      // onAllocate must finish before put invokes security. Ignore only our
      // owned private regular staging files, never arbitrary/symlink entries.
      checkPrivate(await fs.lstat(path.join(directory,file)));
      continue;
    }
    if(!/^lcs-[a-f0-9]{32}-[a-f0-9-]{36}\.json$/.test(file))fail('INVALID_PROFILE','系统凭据分配记录含未知条目，请保留目录并核对。');
    let record;try{record=JSON.parse((await readPrivate(path.join(directory,file))).toString('utf8'));}catch{fail('INVALID_PROFILE','系统凭据分配记录损坏；已保留系统凭据，请核对本机状态。');}
    if(record.owner!==OWNER||record.schemaVersion!==1||!NAME.test(record.name)||!validCredentialRef(record.credentialRef)||file!==record.credentialRef.account+'.json'||record.credentialRef.binding!==credentialBinding(root,record.name,record))fail('INVALID_PROFILE','系统凭据分配记录归属无效。');
    if(record.name===name)records.push(record);
  }
  return records;
}

export async function releaseCredentialAllocation(stateRoot,name,ref) {
  if(!validCredentialRef(ref))fail('INVALID_PROFILE','系统凭据清理引用无效。');
  const root=await rootDirectory(stateRoot);if(!root)return;
  return withWriteLock(root,async()=>{
    const records=await credentialAllocations(root,name);
    const owned=records.find(r=>r.credentialRef.account===ref.account);
    if(owned)await fs.unlink(path.join(root,'credential-allocations',ref.account+'.json'));
  });
}

function sameFile(left, right) {
  return left && right && left.dev === right.dev && left.ino === right.ino;
}

function lockOwnerIsDead(pid) {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    if (error.code === 'ESRCH') return true;
    fail('LOCK_OWNER_UNVERIFIED', '无法确认持锁进程是否已退出；请核对进程状态后重试，不要直接删除配置或锁。');
  }
}

// Recovery is explicit: an age or timeout is never proof that a lock is stale.
// The separate repair coordination file prevents cooperating writers/repairers
// from replacing the lock while it is examined. After rename, only the isolated
// old inode is removed; a writer that creates a new .write.lock is not unlinked.
export async function repairLock(stateRoot) {
  let root;
  let coordination;
  let coordinationStat;
  let repairPath;
  try {
    root = await rootDirectory(stateRoot);
    if (!root) return { repaired: false };
    repairPath = path.join(root, '.repair.lock');
    try {
      coordination = await fs.open(repairPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NOFOLLOW, PRIVATE_FILE);
      coordinationStat = await coordination.stat();
      await coordination.writeFile(JSON.stringify({ owner: OWNER, pid: process.pid }) + '\n');
      await coordination.sync();
    } catch (error) {
      if (error.code === 'EEXIST') {
        const existing = await fs.lstat(repairPath);
        if (existing.isSymbolicLink() || !existing.isFile()) fail('UNSAFE_PATH', '锁修复记录不是普通文件，已停止修复。');
        checkPrivate(existing);
        fail('STORE_REPAIR_BUSY', '已有锁修复记录，未改动写锁；请先确认原修复进程已结束，再在私有目录核对 .repair.lock 后重试。');
      }
      throw error;
    }
    const lock = path.join(root, '.write.lock');
    const stat = await statOrNull(lock);
    if (!stat) return { repaired: false };
    if (stat.isSymbolicLink() || !stat.isFile()) fail('UNSAFE_PATH', '写锁不是普通文件，已停止修复；请核对私有目录中的锁类型。');
    checkPrivate(stat);
    const bytes = await readPrivate(lock, 4096);
    let metadata;
    try { metadata = JSON.parse(bytes.toString('utf8')); }
    catch { fail('LOCK_OWNER_UNVERIFIED', '写锁记录损坏，无法证明原任务已退出；请核对锁归属与进程，不要删除接入配置。'); }
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata) || metadata.owner !== OWNER
        || !Number.isSafeInteger(metadata.pid) || metadata.pid <= 0 || metadata.pid > 0x7fffffff
        || Object.keys(metadata).some((key) => !['owner', 'pid'].includes(key))) {
      fail('LOCK_OWNER_UNVERIFIED', '写锁归属或进程记录无法核实；请核对原任务与私有目录，不要直接删除未知锁。');
    }
    if (!lockOwnerIsDead(metadata.pid)) fail('LOCK_OWNER_ALIVE', '持锁进程仍在运行，未修复或删除锁；请等待该接入任务结束后重试。');
    const currentStat = await statOrNull(lock);
    if (!sameFile(stat, currentStat) || !(await readPrivate(lock, 4096)).equals(bytes)) {
      fail('LOCK_CHANGED', '锁已发生变化，未执行修复；请等待当前接入任务完成后重新检查。');
    }
    const quarantine = path.join(root, `.write.lock.quarantine-${randomUUID()}`);
    await fs.rename(lock, quarantine);
    const isolated = await fs.lstat(quarantine);
    const isolatedBytes = await readPrivate(quarantine, 4096);
    if (!sameFile(stat, isolated) || !isolatedBytes.equals(bytes) || !lockOwnerIsDead(metadata.pid)) {
      // Restore only to an absent path. Never overwrite an intervening writer.
      try {
        await fs.link(quarantine, lock);
        await fs.unlink(quarantine);
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
      fail('LOCK_CHANGED', '锁在修复时发生变化，自动清理已停止；请核对私有目录中的写锁及 quarantine 记录。');
    }
    await fs.unlink(quarantine);
    await syncDirectory(root);
    return { repaired: true };
  } catch (error) { throw storeFailure(error); }
  finally {
    if (coordination) {
      await coordination.close();
      const current = await statOrNull(repairPath);
      if (sameFile(coordinationStat, current)) await fs.unlink(repairPath);
      if (root) await syncDirectory(root);
    }
  }
}

function safeEndpoint(endpoint) {
  let url;
  try { url = new URL(endpoint); } catch { fail('INVALID_PROFILE', '接入地址无效。'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash || url.search) {
    fail('INVALID_PROFILE', '接入地址必须是无内嵌凭据或查询参数的 HTTP 地址。');
  }
  return url.href;
}

function validateRegistration(value, token) {
  if (value === undefined) return undefined;
  let json;
  try { json = JSON.stringify(value); } catch { fail('INVALID_PROFILE', '客户端登记信息无效。'); }
  if (!value || Array.isArray(value) || typeof value !== 'object' || json.length > 32 * 1024 || (typeof token === 'string' && json.includes(token))) {
    fail('INVALID_PROFILE', '客户端登记信息不得包含凭据。');
  }
  const inspect = (object) => {
    if (!object || typeof object !== 'object') return;
    for (const [key, item] of Object.entries(object)) {
      if (/token|secret|password|authorization|headers/i.test(key)) fail('INVALID_PROFILE', '客户端登记信息不得包含认证字段。');
      inspect(item);
    }
  };
  inspect(value);
  return JSON.parse(json);
}

function profileData(data) {
  if (!data || typeof data !== 'object') fail('INVALID_PROFILE', '接入配置内容无效。');
  const { token, credentialRef } = data;
  if (credentialRef !== undefined ? (!validCredentialRef(credentialRef) || token !== undefined) : (typeof token !== 'string' || !token || token.length > 16 * 1024 || /[\s\x00-\x1f\x7f]/.test(token))) {
    fail('INVALID_PROFILE', '个人凭据为空或格式无效。');
  }
  const result = { endpoint: safeEndpoint(data.endpoint), ...(credentialRef ? {credentialRef: {...credentialRef}} : {token}) };
  if(data.retiredCredentialRefs !== undefined) {
    if(!Array.isArray(data.retiredCredentialRefs)||data.retiredCredentialRefs.length>64||data.retiredCredentialRefs.some(ref=>!validCredentialRef(ref)))fail('INVALID_PROFILE','系统凭据清理引用格式无效。');
    result.retiredCredentialRefs=data.retiredCredentialRefs.map(ref=>({...ref}));
  }
  for (const key of ['client', 'serverName', 'runtimeDir', 'runtimeVersion', 'clientVersion', 'clientNamespace', 'skillDir', 'skillManifestSha256']) {
    if (data[key] !== undefined) {
      if (typeof data[key] !== 'string' || data[key].length > 4096 || /[\x00-\x1f\x7f]/.test(data[key]) || (typeof token === 'string' && data[key].includes(token))) {
        fail('INVALID_PROFILE', '接入配置元数据无效。');
      }
      result[key] = data[key];
    }
  }
  if (result.skillManifestSha256 !== undefined && !/^[a-f0-9]{64}$/.test(result.skillManifestSha256)) {
    fail('INVALID_PROFILE', 'Skill 清单摘要格式无效。');
  }
  if (result.clientNamespace !== undefined && !path.isAbsolute(result.clientNamespace)) {
    fail('INVALID_PROFILE', '客户端配置命名空间须为绝对路径。');
  }
  result.state = data.state ?? 'configured';
  if (!['registration_pending', 'configured', 'reload_pending', 'removal_requested', 'removal_pending'].includes(result.state)) {
    fail('INVALID_STATE', '本机存储不能把配置写入报告成宿主已就绪或问数已验证。');
  }
  const registration = validateRegistration(data.registration, token);
  if (registration !== undefined) result.registration = registration;
  return result;
}

function decodeProfile(raw, name) {
  let profile;
  try { profile = JSON.parse(raw.toString('utf8')); }
  catch { fail('INVALID_PROFILE', '接入配置损坏，请使用恢复说明处理。'); }
  if (profile.owner !== OWNER || profile.schemaVersion !== (profile.credentialRef ? 2 : 1) || profile.name !== name || typeof profile.revision !== 'string') {
    fail('INVALID_OWNER', '接入配置不属于本工具或格式不受支持。');
  }
  profileData(profile);
  return profile;
}

async function profileAt(root, name) {
  const directory = await privateDirectory(path.join(root, 'profiles'));
  if (!directory) return null;
  const filename = path.join(directory, `${name}.json`);
  try { return decodeProfile(await readPrivate(filename), name); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function storeFailure(error) {
  if (error instanceof StoreError) return error;
  return new StoreError('STORE_IO', '无法安全读取或写入接入配置；请检查私有目录权限后重试。');
}

export function profileSummary(profile) {
  return Object.fromEntries(['name', 'endpoint', 'client', 'serverName', 'state', 'runtimeVersion', 'clientVersion']
    .filter((key) => profile[key] !== undefined).map((key) => [key, key === 'endpoint' ? safeEndpoint(profile[key]) : profile[key]]));
}

export async function saveProfile(stateRoot, name, data, options = {}) {
  profileName(name);
  const validated = profileData(data);
  try {
    const root = await rootDirectory(stateRoot, { create: true });
    return await withWriteLock(root, async () => {
      await privateDirectory(path.join(root, 'profiles'), { create: true });
      const current = await profileAt(root, name);
      if (options.expectedRevision !== undefined && current?.revision !== options.expectedRevision) {
        fail('PROFILE_CONFLICT', '接入配置已被其他任务修改，请重新读取后重试。');
      }
      if (current && isDeepStrictEqual(profileData(current), validated)) return current;
      if (current && !options.replace) fail('PROFILE_EXISTS', '同名接入配置已存在且内容不同，请明确选择替换或使用新名称。');
      const now = new Date().toISOString();
      const profile = { owner: OWNER, schemaVersion: validated.credentialRef ? 2 : 1, name, ...validated, revision: randomUUID(), createdAt: current?.createdAt ?? now, updatedAt: now };
      await atomicWrite(path.join(root, 'profiles', `${name}.json`), JSON.stringify(profile, null, 2) + '\n');
      return profile;
    }, options);
  } catch (error) { throw storeFailure(error); }
}

export async function loadProfile(stateRoot, name) {
  profileName(name);
  try {
    const root = await rootDirectory(stateRoot);
    const profile = root && await profileAt(root, name);
    if (!profile) fail('PROFILE_NOT_FOUND', '指定接入配置不存在，请先完成个人配置。');
    return profile;
  } catch (error) { throw storeFailure(error); }
}

export async function listProfiles(stateRoot) {
  try {
    const root = await rootDirectory(stateRoot);
    if (!root) return [];
    const directory = await privateDirectory(path.join(root, 'profiles'));
    if (!directory) return [];
    const names = (await fs.readdir(directory)).filter((name) => name.endsWith('.json') && NAME.test(name.slice(0, -5))).sort();
    const summaries = [];
    for (const filename of names) summaries.push(profileSummary(await profileAt(root, filename.slice(0, -5))));
    return summaries;
  } catch (error) { throw storeFailure(error); }
}

export async function removeProfile(stateRoot, name, options = {}) {
  profileName(name);
  try {
    const root = await rootDirectory(stateRoot);
    if (!root) return false;
    return await withWriteLock(root, async () => {
      const profile = await profileAt(root, name);
      if (!profile) return false;
      if (options.expectedRevision !== undefined && profile.revision !== options.expectedRevision) {
        fail('PROFILE_CONFLICT', '接入配置已被其他任务修改，未删除现值。');
      }
      await fs.unlink(path.join(root, 'profiles', `${name}.json`));
      await syncDirectory(path.join(root, 'profiles'));
      return true;
    }, options);
  } catch (error) { throw storeFailure(error); }
}

function relativeFile(value) {
  if (typeof value !== 'string' || !value || path.isAbsolute(value) || value.includes('\\') || value.split('/').some((piece) => !piece || piece === '.' || piece === '..')) {
    fail('UNSAFE_PATH', '运行辅助文件路径无效。');
  }
  return value;
}

async function sourceFiles(sourceDir) {
  const scripts = path.join(sourceDir, 'scripts');
  const entries = [];
  async function walk(directory) {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const target = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) fail('UNSAFE_PATH', '运行辅助文件不能包含符号链接。');
      if (entry.isDirectory()) await walk(target);
      else if (entry.isFile() && entry.name.endsWith('.mjs')) entries.push(path.relative(sourceDir, target).split(path.sep).join('/'));
    }
  }
  await walk(scripts);
  return entries.sort();
}

async function readSource(sourceDir, relative) {
  const absolute = path.join(sourceDir, relative);
  let current = sourceDir;
  for (const piece of relative.split('/')) {
    current = path.join(current, piece);
    const stat = await fs.lstat(current);
    if (stat.isSymbolicLink()) fail('UNSAFE_PATH', '运行辅助文件不能包含符号链接。');
  }
  const handle = await fs.open(absolute, constants.O_RDONLY | NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) fail('INVALID_RUNTIME', '运行辅助文件不是支持的普通文件。');
    return await handle.readFile();
  } finally { await handle.close(); }
}

async function verifyRuntime(directory, manifest) {
  await privateDirectory(directory);
  const installed = JSON.parse((await readPrivate(path.join(directory, 'runtime-manifest.json'))).toString('utf8'));
  if (JSON.stringify(installed) !== JSON.stringify(manifest)) fail('RUNTIME_CONFLICT', '现有运行辅助文件的归属或版本不匹配，未覆盖。');
  for (const file of manifest.files) {
    await privateDirectory(path.dirname(path.join(directory, file.path)));
    if (digest(await readPrivate(path.join(directory, file.path), 2 * 1024 * 1024)) !== file.sha256) {
      fail('RUNTIME_CORRUPT', '现有运行辅助文件完整性不匹配，请恢复受信版本。');
    }
  }
}

export async function installRuntime(stateRoot, sourceDir, { version = '0.1.0', files } = {}) {
  if (!VERSION.test(version)) fail('INVALID_RUNTIME', '运行辅助文件版本无效。');
  try {
    const source = path.resolve(sourceDir);
    const sourceStat = await fs.lstat(source);
    if (!sourceStat.isDirectory() || sourceStat.isSymbolicLink()) fail('UNSAFE_PATH', '运行辅助文件来源必须是普通目录。');
    const names = (files ?? await sourceFiles(source)).map(relativeFile).sort();
    if (!names.length || new Set(names).size !== names.length || names.includes('runtime-manifest.json')) fail('INVALID_RUNTIME', '运行辅助文件清单为空或有重复项。');
    const payloads = [];
    for (const name of names) payloads.push({ path: name, content: await readSource(source, name) });
    const list = payloads.map((file) => ({ path: file.path, sha256: digest(file.content) }));
    const runtimeDigest = digest(JSON.stringify({ version, files: list }));
    const manifest = { owner: OWNER, schemaVersion: 1, version, digest: runtimeDigest, files: list };
    const root = await rootDirectory(stateRoot, { create: true });
    return await withWriteLock(root, async () => {
      const runtimeRoot = await privateDirectory(path.join(root, 'runtime'), { create: true });
      const runtimeDir = path.join(runtimeRoot, `${version}-${runtimeDigest}`);
      if (await statOrNull(runtimeDir)) {
        await verifyRuntime(runtimeDir, manifest);
        return { runtimeDir, version, digest: runtimeDigest };
      }
      const staging = path.join(runtimeRoot, `.staging-${randomUUID()}`);
      await fs.mkdir(staging, { mode: PRIVATE_DIRECTORY });
      try {
        for (const file of payloads) {
          await privateDirectory(path.dirname(path.join(staging, file.path)), { create: true });
          await atomicWrite(path.join(staging, file.path), file.content, { absent: true });
        }
        await atomicWrite(path.join(staging, 'runtime-manifest.json'), JSON.stringify(manifest) + '\n', { absent: true });
        await fs.rename(staging, runtimeDir);
        await syncDirectory(runtimeRoot);
      } finally { await fs.rm(staging, { recursive: true, force: true }); }
      return { runtimeDir, version, digest: runtimeDigest };
    });
  } catch (error) { throw storeFailure(error); }
}
