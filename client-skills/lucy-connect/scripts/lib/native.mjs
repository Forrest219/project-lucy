import { execFile } from 'node:child_process';
import { promisify, isDeepStrictEqual } from 'node:util';
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const exec = promisify(execFile);
const SERVER_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;

export class NativeError extends Error {
  constructor(code, message) { super(message); this.name = 'NativeError'; this.code = code; }
}

export function clientBinary(client) {
  if (client === 'codex') return 'codex';
  if (client === 'claude-code') return 'claude';
  throw new NativeError('UNSUPPORTED_CLIENT', '该客户端请使用手工 MCP 接入路径。');
}

function validateName(name) {
  if (typeof name !== 'string' || !SERVER_NAME.test(name)) throw new NativeError('INVALID_SERVER_NAME', '客户端连接名称格式无效。');
}

function validateRegistration(registration) {
  if (!registration || typeof registration.command !== 'string' || !registration.command
      || /[\x00-\x1f\x7f]/.test(registration.command) || !Array.isArray(registration.args)
      || registration.args.some((arg) => typeof arg !== 'string' || /[\x00-\x1f\x7f]/.test(arg))
      || Object.keys(registration).some((key) => !['command', 'args'].includes(key))) {
    throw new NativeError('INVALID_REGISTRATION', '客户端登记须仅包含无凭据的命令与参数。');
  }
}

async function run(client, args, options = {}) {
  clientBinary(client);
  try {
    if (options.run) return await options.run(client, args);
    return await exec(clientBinary(client), args, {
      timeout: 20000, maxBuffer: 1024 * 1024, windowsHide: true,
      ...(options.env ? { env: options.env } : {}), ...(options.cwd ? { cwd: options.cwd } : {}),
    });
  } catch (error) {
    if (error.code === 'ENOENT') throw new NativeError('CLIENT_MISSING', '未找到客户端命令；请安装客户端，或按手工接入说明配置。');
    // Native output may contain unrelated credentials; never reflect it.
    throw new NativeError('CLIENT_COMMAND_FAILED', '客户端配置命令未完成；请检查客户端状态后重试。');
  }
}

export async function clientVersion(client, options = {}) {
  const result = await run(client, ['--version'], options);
  return (result.stdout.match(/\d+\.\d+\.\d+(?:[-.][\w.]+)?/) || ['unknown'])[0];
}

async function readClaudeConfig(file) {
  let handle;
  try {
    handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 16 * 1024 * 1024) throw new Error('unsafe');
    return JSON.parse(await handle.readFile('utf8'));
  } finally { await handle?.close(); }
}

export async function inspectConnection(client, name, options = {}) {
  clientBinary(client);
  validateName(name);
  if (client === 'claude-code') {
    const env = options.env || process.env;
    // Verified against Claude Code 2.1.317: CLAUDE_CONFIG_DIR relocates the
    // user-scope .claude.json to that directory. Staging variants are not inferred.
    if (!options.claudeConfigFile && (env.USE_STAGING_OAUTH || env.USE_LOCAL_OAUTH)) {
      throw new NativeError('CLIENT_CONFIG_UNREADABLE', '当前客户端采用非默认配置变体，请明确配置位置或使用手工接入。');
    }
    if (env.CLAUDE_CONFIG_DIR && !path.isAbsolute(env.CLAUDE_CONFIG_DIR)) throw new NativeError('CLIENT_CONFIG_UNREADABLE', '客户端配置目录须为明确的绝对路径。');
    const file = options.claudeConfigFile || (env.CLAUDE_CONFIG_DIR ? path.join(env.CLAUDE_CONFIG_DIR, '.claude.json') : path.join(os.homedir(), '.claude.json'));
    try {
      const value = options.readConfig ? await options.readConfig(file) : await readClaudeConfig(file);
      if (!value || typeof value !== 'object' || Array.isArray(value)
          || (value.mcpServers !== undefined && (!value.mcpServers || typeof value.mcpServers !== 'object' || Array.isArray(value.mcpServers)))) throw new Error('shape');
      return value.mcpServers?.[name] ?? null;
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw new NativeError('CLIENT_CONFIG_UNREADABLE', '客户端私有配置无法安全读取；请在客户端修复后重试。');
    }
  }
  // Unlike health-checking get in some clients, list does not launch servers.
  const result = await run(client, ['mcp', 'list', '--json'], options);
  try {
    const entries = JSON.parse(result.stdout);
    if (!Array.isArray(entries) || entries.some((item) => !item || typeof item !== 'object' || typeof item.name !== 'string')) throw new Error('shape');
    const matches = entries.filter((item) => item.name === name);
    if (matches.length > 1) throw new Error('ambiguous');
    return matches[0] ?? null;
  } catch { throw new NativeError('CLIENT_CONFIG_UNREADABLE', '无法识别该版本客户端配置；请使用手工接入路径。'); }
}

function ownsKeys(object, names) { return Object.keys(object).every((key) => names.includes(key)); }

export function matchesRegistration(value, registration) {
  try { validateRegistration(registration); } catch { return false; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const codex = Object.hasOwn(value, 'transport');
  const item = codex ? value.transport : value;
  if (!item || typeof item !== 'object' || Array.isArray(item)
      || !ownsKeys(item, codex ? ['type', 'command', 'args', 'env', 'env_vars', 'cwd'] : ['type', 'command', 'args', 'env'])
      || item.type !== 'stdio' || item.command !== registration.command
      || !isDeepStrictEqual(item.args ?? [], registration.args)
      || (item.env != null && (typeof item.env !== 'object' || Array.isArray(item.env) || Object.keys(item.env).length !== 0))
      || (item.env_vars != null && (!Array.isArray(item.env_vars) || item.env_vars.length !== 0)) || item.cwd != null) return false;
  if (!codex) return true;
  if (!ownsKeys(value, ['name', 'enabled', 'disabled_reason', 'transport', 'startup_timeout_sec', 'tool_timeout_sec', 'auth_status'])) return false;
  if (value.enabled !== true || value.disabled_reason != null || value.startup_timeout_sec != null || value.tool_timeout_sec != null) return false;
  return value.auth_status === undefined || value.auth_status === 'unsupported';
}

function addArgs(client, name, registration) {
  return client === 'codex' ? ['mcp', 'add', name, '--', registration.command, ...registration.args]
    : ['mcp', 'add', '--transport', 'stdio', '--scope', 'user', name, '--', registration.command, ...registration.args];
}

export async function addConnection(client, name, registration, options = {}) {
  validateName(name); validateRegistration(registration);
  const existing = await inspectConnection(client, name, options);
  if (existing) {
    if (matchesRegistration(existing, registration)) return { reused: true };
    throw new NativeError('CONNECTION_CONFLICT', '该连接名称已存在且配置不同；请使用新的接入配置名称，现值已保留。');
  }
  await run(client, addArgs(client, name, registration), options);
  if (!matchesRegistration(await inspectConnection(client, name, options), registration)) throw new NativeError('REGISTRATION_PENDING', '连接登记结果尚未核实；请检查客户端配置，勿重复覆盖同名连接。');
  return { reused: false };
}

export async function removeConnection(client, name, registration, options = {}) {
  validateName(name); validateRegistration(registration);
  const existing = await inspectConnection(client, name, options);
  if (!existing) return { absent: true };
  if (!matchesRegistration(existing, registration)) throw new NativeError('CONNECTION_CONFLICT', '连接已被修改，自动删除已停止；请在客户端核对并手工移除。');
  await run(client, client === 'codex' ? ['mcp', 'remove', name] : ['mcp', 'remove', '--scope', 'user', name], options);
  if (await inspectConnection(client, name, options)) throw new NativeError('REMOVAL_PENDING', '客户端仍保留该连接；私有运行文件已保留，请核对后重试。');
  return { absent: true };
}

// Native client commands do not provide compare-and-swap. Callers establish a
// documented quiescent configuration window; inspections detect observable
// conflicts without claiming atomicity against arbitrary external editors.
export async function replaceConnection(client, name, oldRegistration, newRegistration, options = {}) {
  validateName(name); validateRegistration(oldRegistration); validateRegistration(newRegistration);
  const original = await inspectConnection(client, name, options);
  if (!original || !matchesRegistration(original, oldRegistration)) throw new NativeError('CONNECTION_CONFLICT', '原连接缺失或已被修改，自动更换已停止；现值已保留。');
  if (matchesRegistration(original, newRegistration)) return { reused: true, replaced: false };
  try {
    await removeConnection(client, name, oldRegistration, options);
    await addConnection(client, name, newRegistration, options);
    return { reused: false, replaced: true };
  } catch {
    let current;
    try { current = await inspectConnection(client, name, options); }
    catch { throw new NativeError('REGISTRATION_RECOVERY_REQUIRED', '更换结果无法核实，自动回退已停止；请核对客户端配置，私有运行文件已保留。'); }
    // A native command can write successfully and then exit non-zero; the
    // inspected installed state is authoritative, not its textual output.
    if (current && matchesRegistration(current, newRegistration)) return { reused: false, replaced: true };
    if (current && matchesRegistration(current, oldRegistration)) throw new NativeError('REGISTRATION_FAILED_ROLLED_BACK', '更换未完成，旧连接仍可用；未覆盖现有配置。');
    if (current) throw new NativeError('CONNECTION_CONFLICT', '检测到同名连接外部变更，自动回退已停止；请核对客户端配置。');
    try { await addConnection(client, name, oldRegistration, options); }
    catch {
      // Never remove an intervening external connection to force restoration.
      const restored = await inspectConnection(client, name, options).catch(() => null);
      if (restored && matchesRegistration(restored, oldRegistration)) throw new NativeError('REGISTRATION_FAILED_ROLLED_BACK', '更换未完成，旧连接已恢复；请核对候选版本后重试。');
      throw new NativeError('REGISTRATION_RECOVERY_REQUIRED', '新连接未登记且旧连接未能安全恢复；请在客户端核对，运行文件和凭据已保留。');
    }
    throw new NativeError('REGISTRATION_FAILED_ROLLED_BACK', '更换未完成，旧连接已恢复；请核对候选版本后重试。');
  }
}
