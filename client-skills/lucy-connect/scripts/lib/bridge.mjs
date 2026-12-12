/**
 * A per-client MCP stdio to Streamable HTTP bridge. No credentials are accepted
 * on the command line, persisted here, or sent outside the selected endpoint.
 */
import { isIP } from 'node:net';

const DEFAULT_TIMEOUT_MS = 120_000;
const DEFAULT_MAX_BODY_BYTES = 32 * 1024 * 1024;
const DEFAULT_MAX_LINE_BYTES = 2 * 1024 * 1024;
const TIMEOUT = Symbol('request timeout');

export class BridgeError extends Error {
  constructor(code, message, kind = 'transport') {
    super(message);
    this.name = 'BridgeError';
    this.code = code;
    this.kind = kind;
  }
}

const failure = (kind) => {
  const errors = {
    endpoint: [-32602, 'Lucy 地址无效；请使用明确的 /mcp 地址及 HTTPS，或本机回环 HTTP。'],
    credential: [-32602, 'Lucy 个人凭据无效；请通过私有配置重新设置。'],
    authentication: [-32001, 'Lucy 凭据已失效；请更新个人凭据后重新连接。'],
    permission: [-32003, 'Lucy 拒绝了当前身份的请求；请确认所需权限。'],
    session: [-32002, 'Lucy 会话不可用；请重新连接客户端并完成初始化。'],
    network: [-32000, 'Lucy 连接失败；请检查实例地址、网络及证书后重试。'],
    tls: [-32004, 'Lucy 证书校验失败；请修复服务端证书或核对实例地址后重试，不要关闭证书校验。'],
    redirect: [-32006, 'Lucy 目标发生重定向，已停止发送凭据；请管理员核对明确的原实例地址后重新配置。'],
    target: [-32007, '目标未找到 Lucy 主 MCP 入口；请核对管理员给出的 /mcp 地址，不要猜测备用目标。'],
    timeout: [-32000, 'Lucy 请求超时；请检查连接，确认请求结果后再决定是否重试。'],
    cancelled: [-32800, 'Lucy 请求已取消。'],
    response: [-32603, 'Lucy 返回了无效或超出大小限制的 MCP 响应。'],
    rate: [-32005, 'Lucy 请求暂时受限；请等待现有请求完成后重试。'],
    closed: [-32000, 'Lucy 连接已关闭；请重新连接客户端。'],
  };
  const [code, message] = errors[kind] ?? errors.network;
  return new BridgeError(code, message, kind);
};

/** Normalize only the explicit endpoint; never discover a different host. */
export function validateEndpoint(endpoint) {
  try {
    if (typeof endpoint !== 'string' || endpoint.length > 4096 || /[\r\n\0]/u.test(endpoint)) throw 0;
    const url = new URL(endpoint);
    const hostname = url.hostname.replace(/^\[|\]$/gu, '').toLowerCase();
    const loopback = hostname === 'localhost' || hostname === '::1'
      || (isIP(hostname) === 4 && hostname.startsWith('127.'));
    if (url.username || url.password || url.search || url.hash) throw 0;
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) throw 0;
    const pathname = url.pathname.replace(/\/+$/u, '');
    if (!pathname.endsWith('/mcp') || /%2f|%5c|%00/iu.test(pathname)) throw 0;
    url.pathname = pathname;
    return url.href;
  } catch {
    throw failure('endpoint');
  }
}

function validId(id) {
  return typeof id === 'string' || (typeof id === 'number' && Number.isSafeInteger(id));
}

function validateMessage(message) {
  if (!message || typeof message !== 'object' || Array.isArray(message) || message.jsonrpc !== '2.0') return false;
  if (typeof message.method === 'string' && message.method.length > 0) {
    return !Object.hasOwn(message, 'id') || validId(message.id);
  }
  if (!validId(message.id) && message.id !== null) return false;
  const hasResult = Object.hasOwn(message, 'result');
  const hasError = Object.hasOwn(message, 'error');
  if (hasResult === hasError) return false;
  return !hasError || (message.error && typeof message.error === 'object'
    && Number.isSafeInteger(message.error.code) && typeof message.error.message === 'string');
}

function limitNumber(value, fallback, max) {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value <= 0 || value > max) throw new BridgeError(-32602, '桥接运行限制无效。', 'configuration');
  return value;
}

function redact(value, token) {
  if (typeof value === 'string') return value.replaceAll(token, '[REDACTED]');
  if (Array.isArray(value)) return value.map((item) => redact(item, token));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key.replaceAll(token, '[REDACTED]'), redact(item, token)]));
  }
  return value;
}

function rpcFailure(message, error) {
  const safe = error instanceof BridgeError ? error : failure('network');
  return {
    jsonrpc: '2.0',
    id: validId(message?.id) ? message.id : null,
    error: { code: safe.code, message: safe.message, data: { kind: safe.kind } },
  };
}

/**
 * Isolated transport. send() returns received messages and optionally streams
 * them to onMessage; a caller using onMessage must not emit the result again.
 */
export function createHttpTransport({ profile, fetchImpl = globalThis.fetch, requestTimeoutMs, maxResponseBytes } = {}) {
  const endpoint = validateEndpoint(profile?.endpoint);
  const token = profile?.token;
  if (typeof token !== 'string' || token.length < 1 || token.length > 8192 || /\s|[\0-\x1f\x7f]/u.test(token)) throw failure('credential');
  const timeoutMs = limitNumber(requestTimeoutMs, DEFAULT_TIMEOUT_MS, 86_400_000);
  const maxBytes = limitNumber(maxResponseBytes, DEFAULT_MAX_BODY_BYTES, 256 * 1024 * 1024);
  let sessionId;
  let protocolVersion;
  let initialized = false;
  let initializing = false;
  let closed = false;
  const active = new Set();

  async function send(message, { signal, onMessage } = {}) {
    if (closed) throw failure('closed');
    if (!validateMessage(message)) throw new BridgeError(-32600, 'MCP 消息格式无效。', 'message');
    const isInitialize = message.method === 'initialize';
    if (isInitialize && initializing) throw failure('session');
    if (!isInitialize && !initialized) throw failure('session');
    if (isInitialize && !validId(message.id)) throw new BridgeError(-32600, 'MCP 初始化须包含请求 ID。', 'message');
    if (isInitialize) {
      initializing = true;
      initialized = false;
      sessionId = undefined;
      protocolVersion = undefined;
    }
    const controller = new AbortController();
    active.add(controller);
    const abortSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    const timer = setTimeout(() => controller.abort(TIMEOUT), timeoutMs);
    const messages = [];
    const expectsReply = typeof message.method === 'string' && Object.hasOwn(message, 'id');
    let matchedReply = false;
    let response;
    let reader;
    const accept = async (received) => {
      if (!validateMessage(received)) throw failure('response');
      const isResponse = !Object.hasOwn(received, 'method');
      if (isResponse && expectsReply && received.id !== message.id) throw failure('response');
      if (isResponse && expectsReply) {
        matchedReply = true;
        if (isInitialize && !received.error) {
          if (!received.result || typeof received.result.protocolVersion !== 'string') throw failure('response');
          const version = received.result.protocolVersion;
          if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/u.test(version)) throw failure('response');
          protocolVersion = version;
          sessionId = response.headers.get('mcp-session-id') ?? undefined;
          if (sessionId && (sessionId.length > 4096 || /[\x00-\x20\x7f]/u.test(sessionId))) throw failure('response');
          initialized = true;
        }
      }
      const safe = redact(received, token);
      messages.push(safe);
      if (onMessage) await onMessage(safe);
    };

    try {
      if (abortSignal.aborted) throw failure('cancelled');
      const headers = {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${token}`,
      };
      if (!isInitialize && sessionId) headers['Mcp-Session-Id'] = sessionId;
      if (!isInitialize && protocolVersion) headers['MCP-Protocol-Version'] = protocolVersion;
      response = await fetchImpl(endpoint, {
        method: 'POST', headers, body: JSON.stringify(message), redirect: 'manual', signal: abortSignal,
      });
      if (!response.ok) {
        await response.body?.cancel();
        if (response.status >= 300 && response.status < 400) throw failure('redirect');
        if (response.status === 401) throw failure('authentication');
        if (response.status === 403) throw failure('permission');
        if (response.status === 404) {
          initialized = false;
          sessionId = undefined;
          throw failure(isInitialize ? 'target' : 'session');
        }
        if (response.status === 429) throw failure('rate');
        throw failure('network');
      }
      if (response.status === 202 || response.status === 204) {
        await response.body?.cancel();
        if (expectsReply) throw failure('response');
        return messages;
      }
      const declaredLength = Number(response.headers.get('content-length'));
      if (declaredLength > maxBytes) throw failure('response');
      if (!response.body) throw failure('response');
      const type = response.headers.get('content-type')?.toLowerCase() ?? '';
      if (!type.startsWith('application/json') && !type.startsWith('text/event-stream')) throw failure('response');
      reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8', { fatal: true });
      let size = 0;
      let buffer = '';
      const eventData = [];
      async function dispatchEvent() {
        if (eventData.length === 0) return;
        const data = eventData.splice(0).join('\n');
        if (data.trim()) await accept(JSON.parse(data));
      }
      async function consumeSseLines(final = false) {
        let end;
        while ((end = buffer.search(/[\r\n]/u)) !== -1) {
          // Keep a CR at the chunk boundary until we know whether the next
          // byte is LF, otherwise a split CRLF becomes a spurious blank line.
          if (!final && buffer[end] === '\r' && end === buffer.length - 1) break;
          const delimiter = buffer[end] === '\r' && buffer[end + 1] === '\n' ? 2 : 1;
          const line = buffer.slice(0, end);
          buffer = buffer.slice(end + delimiter);
          if (!line) await dispatchEvent();
          else if (line.startsWith('data:')) eventData.push(line.slice(5).replace(/^ /u, ''));
          if (matchedReply) return;
        }
        if (final) {
          if (buffer.startsWith('data:')) eventData.push(buffer.slice(5).replace(/^ /u, '').replace(/\r$/u, ''));
          buffer = '';
          await dispatchEvent();
        }
      }
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          buffer += decoder.decode();
          if (type.startsWith('text/event-stream')) await consumeSseLines(true);
          else await accept(JSON.parse(buffer));
          break;
        }
        size += value.byteLength;
        if (size > maxBytes) throw failure('response');
        buffer += decoder.decode(value, { stream: true });
        if (type.startsWith('text/event-stream')) {
          await consumeSseLines();
          // A POST stream can remain open after its response. Once its matching
          // response arrived it owns no further messages needed by this call.
          if (matchedReply) break;
        }
      }
      if (expectsReply && !matchedReply) throw failure('response');
      return messages;
    } catch (error) {
      if (controller.signal.reason === TIMEOUT) throw failure('timeout');
      if (abortSignal.aborted) throw failure('cancelled');
      if (error instanceof BridgeError) throw error;
      const certificateCodes=new Set(['ERR_TLS_CERT_ALTNAME_INVALID','UNABLE_TO_VERIFY_LEAF_SIGNATURE','DEPTH_ZERO_SELF_SIGNED_CERT','CERT_HAS_EXPIRED','SELF_SIGNED_CERT_IN_CHAIN','UNABLE_TO_GET_ISSUER_CERT_LOCALLY']);
      let cause=error;
      for(let depth=0;cause&&depth<4;depth++,cause=cause.cause)if(certificateCodes.has(cause.code))throw failure('tls');
      if (error instanceof SyntaxError || error instanceof TypeError && reader) throw failure('response');
      throw failure('network');
    } finally {
      clearTimeout(timer);
      active.delete(controller);
      if (isInitialize) initializing = false;
      await reader?.cancel().catch(() => {});
      if (!reader && response?.body && !response.body.locked) await response.body.cancel().catch(() => {});
    }
  }

  async function close() {
    if (closed) return;
    closed = true;
    for (const controller of active) controller.abort();
    if (!sessionId) return;
    // Session cleanup is best effort and never retried or allowed to redirect.
    try {
      const response = await fetchImpl(endpoint, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`,
          'Mcp-Session-Id': sessionId,
          ...(protocolVersion ? { 'MCP-Protocol-Version': protocolVersion } : {}),
        },
        redirect: 'error',
        signal: AbortSignal.timeout(Math.min(timeoutMs, 3000)),
      });
      await response.body?.cancel();
    } catch { /* No raw network or server error text enters the client. */ }
    sessionId = undefined;
  }

  return { send, close };
}

/** Run one stdio client. EOF drains bounded in-flight work then closes session. */
export async function runBridge({
  profile, input = process.stdin, output = process.stdout, error = process.stderr,
  signal, fetchImpl, requestTimeoutMs, maxResponseBytes, maxLineBytes, maxInFlight,
} = {}) {
  const maxLine = limitNumber(maxLineBytes, DEFAULT_MAX_LINE_BYTES, 32 * 1024 * 1024);
  const maxActive = limitNumber(maxInFlight, 64, 1024);
  const transport = createHttpTransport({ profile, fetchImpl, requestTimeoutMs, maxResponseBytes });
  const tasks = new Set();
  const requests = new Map();
  let controlBarrier = Promise.resolve();
  let writeChain = Promise.resolve();
  let stopping = false;
  const emit = (message) => {
    const line = JSON.stringify(message) + '\n';
    writeChain = writeChain.then(() => new Promise((resolve, reject) => {
      output.write(line, (err) => err ? reject(failure('closed')) : resolve());
    }));
    writeChain.catch(() => {});
    return writeChain;
  };
  const abort = () => {
    stopping = true;
    for (const controller of requests.values()) controller.abort();
    input.destroy();
  };
  const onOutputError = () => abort();
  output.on?.('error', onOutputError);
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();

  function dispatch(message) {
    if (message.method === 'notifications/cancelled' && validId(message.params?.requestId)) {
      requests.get(JSON.stringify(message.params.requestId))?.abort();
    }
    const hasRequestId = typeof message.method === 'string' && Object.hasOwn(message, 'id');
    const key = hasRequestId ? JSON.stringify(message.id) : undefined;
    if ((hasRequestId && requests.has(key)) || (tasks.size >= maxActive && message.method !== 'notifications/cancelled')) {
      if (!hasRequestId) {
        error.write('Lucy 通知数量超出限制；请等待现有请求完成后重试。\n');
        return undefined;
      }
      return emit(rpcFailure(message, failure('rate')));
    }
    const controller = new AbortController();
    if (hasRequestId) requests.set(key, controller);
    const precedingControl = controlBarrier;
    const isControl = message.method === 'initialize' || message.method === 'notifications/initialized';
    // HTTP requests are independent, but MCP initialization is ordered. A host
    // can write initialized + tools/list in one stdio chunk; do not let the
    // tools request reach the server before initialized has been accepted.
    // Cancellation and replies to server requests must remain able to make
    // progress while an unrelated control/request stream is still open.
    const waitsForControl = typeof message.method === 'string' && message.method !== 'notifications/cancelled';
    const task = (async () => {
      if (waitsForControl) await precedingControl;
      return await transport.send(message, {
        signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
        onMessage: emit,
      });
    })().catch(async (err) => {
      if (hasRequestId && !(controller.signal.aborted || stopping)) await emit(rpcFailure(message, err));
      else if (!hasRequestId && !(controller.signal.aborted || stopping)) {
        error.write('Lucy 通知传递失败；请检查连接后重新连接客户端。\n');
      }
    }).finally(() => {
      if (hasRequestId) requests.delete(key);
      tasks.delete(task);
    });
    tasks.add(task);
    if (isControl) controlBarrier = task;
    // Input can remain open after an output failure; do not leave a rejection
    // unobserved until its eventual EOF cleanup.
    task.catch(() => {});
    return undefined;
  }

  let buffer = Buffer.alloc(0);
  try {
    for await (const chunk of input) {
      if (stopping) break;
      buffer = Buffer.concat([buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
      let newline;
      while ((newline = buffer.indexOf(10)) !== -1) {
        const line = buffer.subarray(0, newline);
        buffer = buffer.subarray(newline + 1);
        if (line.length > maxLine) throw new BridgeError(-32600, 'MCP 输入消息超出大小限制。', 'message');
        if (!line.toString('utf8').trim()) continue;
        let message;
        try { message = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(line)); }
        catch {
          await emit(rpcFailure(null, new BridgeError(-32700, 'MCP 输入不是有效 JSON。', 'message')));
          continue;
        }
        if (!validateMessage(message)) {
          await emit(rpcFailure(null, new BridgeError(-32600, 'MCP 消息格式无效。', 'message')));
          continue;
        }
        const immediate = dispatch(message);
        if (immediate) await immediate;
      }
      if (buffer.length > maxLine) throw new BridgeError(-32600, 'MCP 输入消息超出大小限制。', 'message');
    }
    if (!stopping && buffer.toString('utf8').trim()) {
      await emit(rpcFailure(null, new BridgeError(-32700, 'MCP 输入消息缺少换行分隔。', 'message')));
    }
    await Promise.allSettled([...tasks]);
    await writeChain;
  } catch (err) {
    stopping = true;
    for (const controller of requests.values()) controller.abort();
    if (!signal?.aborted) {
      try { await emit(rpcFailure(null, err)); } catch { /* Output may have closed. */ }
    }
    await Promise.allSettled([...tasks]);
  } finally {
    signal?.removeEventListener('abort', abort);
    await transport.close();
    output.removeListener?.('error', onOutputError);
  }
}
