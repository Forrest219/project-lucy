/**
 * Independent Lucy connection diagnosis.
 *
 * One real MCP handshake is executed against a saved profile:
 * initialize -> notifications/initialized -> tools/list. Nothing else is
 * called, so no business data is read. Configuration is never modified.
 *
 * The result is a fixed, controlled structure. Only values chosen here are
 * reported: no upstream message, body, URL, header or profile field (the
 * endpoint or the token, in whole or in part) ever reaches the output. A
 * successful diagnosis proves only that this diagnostic session reached the
 * endpoint; it never claims the host client is connected, so hostVerified is
 * always false.
 */
import { BridgeError, createHttpTransport } from './bridge.mjs';

const PROTOCOL_VERSION = '2025-03-26';
const CLIENT_INFO = { name: 'lucy-connect-diagnostic', version: '0.1.0' };

/**
 * Every outcome is a fixed entry: a stable category, a stable code and fixed
 * Chinese texts. The category set is closed, so endpoint, credential and rate
 * outcomes share the 'unknown' category while keeping their own codes and
 * texts.
 */
const OUTCOMES = Object.freeze({
  reachable: Object.freeze({
    category: 'none',
    code: 'DIAG_REACHABLE',
    message: '独立诊断已完成：初始化握手与工具列举均成功。',
    next: '这只是独立诊断会话，不代表宿主已接通；请回到目标客户端完成一次真实授权问数后再判断接入是否完成。',
    nextAction: 'verify-in-host',
  }),
  authentication: Object.freeze({
    category: 'authentication',
    code: 'DIAG_AUTHENTICATION_FAILED',
    message: '身份未被接受：Lucy 拒绝了当前个人凭据。',
    next: '请通过个人凭据流程重新提供有效 Token 后重试；不要反复使用旧凭据，也不要改用管理员 Token。',
    nextAction: 'rotate-credential',
  }),
  permission: Object.freeze({
    category: 'permission',
    code: 'DIAG_PERMISSION_DENIED',
    message: '权限不足：当前身份无权执行诊断所需的请求。',
    next: '请向管理员提供实例名称与所需业务范围等非敏感信息，确认授权后再重试。',
    nextAction: 'request-authorization',
  }),
  session: Object.freeze({
    category: 'session',
    code: 'DIAG_SESSION_UNAVAILABLE',
    message: '会话不可用：与 Lucy 的会话已失效或未建立。',
    next: '请重新连接客户端并完成一次初始化，再重试诊断。',
    nextAction: 'restart-session',
  }),
  network: Object.freeze({
    category: 'network',
    code: 'DIAG_NETWORK_UNREACHABLE',
    message: '连接未建立：网络路径或 TLS 证书待核查。',
    next: '请核对管理员提供的 /mcp 地址与网络连通性，并由管理员确认证书链；不要关闭证书校验。',
    nextAction: 'check-network-and-certificate',
  }),
  timeout: Object.freeze({
    category: 'timeout',
    code: 'DIAG_TIMEOUT',
    message: '请求超时：等待服务端响应时诊断超时。',
    next: '请先确认连接与服务端状态再重试；结果未知时不要重复提交同一操作。',
    nextAction: 'retry-after-check',
  }),
  tls: Object.freeze({
    category: 'tls', code: 'DIAG_TLS_CERTIFICATE_FAILED',
    message: '证书校验失败：当前目标未通过 TLS 证书验证。',
    next: '请由管理员修复证书链、有效期或实例域名后重连；不要关闭证书校验，也不要向备用目标发送旧凭据。',
    nextAction: 'repair-certificate',
  }),
  redirect: Object.freeze({
    category:'redirect',code:'DIAG_REDIRECT_REJECTED',message:'目标发生重定向，凭据没有转发到重定向目标。',
    next:'请管理员确认原实例的明确地址；需要切换目标时重新绑定接入配置，不沿用未确认目标。',nextAction:'confirm-original-target',
  }),
  target: Object.freeze({
    category:'endpoint',code:'DIAG_MCP_ENDPOINT_NOT_FOUND',message:'目标未找到 Lucy 主 MCP 入口。',
    next:'请核对管理员提供的 /mcp 地址与服务状态，不自动猜测其他域名或路径。',nextAction:'check-main-endpoint',
  }),
  cancelled: Object.freeze({
    category: 'cancelled',
    code: 'DIAG_CANCELLED',
    message: '诊断已取消：本次请求在完成前被中止。',
    next: '请在需要时重新发起诊断；已完成的本机配置保持不变。',
    nextAction: 'retry-on-request',
  }),
  protocol: Object.freeze({
    category: 'protocol',
    code: 'DIAG_PROTOCOL_ERROR',
    message: '协议未通过：服务端响应不符合 MCP 协议要求。',
    next: '请核对服务端版本与协议支持情况；必要时由管理员确认服务端状态后重试。',
    nextAction: 'check-server-protocol',
  }),
  endpoint: Object.freeze({
    category: 'unknown',
    code: 'DIAG_ENDPOINT_INVALID',
    message: '地址未通过本地校验：诊断未发起。',
    next: '请核对管理员给出的明确 /mcp 地址后重新配置；不要猜测或试探其他域名。',
    nextAction: 'review-endpoint',
  }),
  credential: Object.freeze({
    category: 'unknown',
    code: 'DIAG_CREDENTIAL_INVALID',
    message: '凭据未通过本地校验：诊断未发起。',
    next: '请通过私有凭据流程重新提供个人 Token；不要把 Token 放进命令参数、聊天或项目文件。',
    nextAction: 're-enter-credential',
  }),
  serviceBusy: Object.freeze({
    category: 'unknown',
    code: 'DIAG_SERVICE_BUSY',
    message: '请求暂时受限：服务端暂时拒绝了诊断请求。',
    next: '请稍后重试；若持续出现，请由管理员确认请求配额。',
    nextAction: 'retry-later',
  }),
  unknown: Object.freeze({
    category: 'unknown',
    code: 'DIAG_UNKNOWN_FAILURE',
    message: '诊断失败：原因未能归入已知受控类别。',
    next: '请检查本机网络、配置与服务端状态后重试；若仍失败，请保留本机状态并联系管理员。',
    nextAction: 'inspect-and-retry',
  }),
});

/** Bridge failure kinds map onto controlled outcomes. */
const KIND_OUTCOMES = Object.freeze({
  authentication: OUTCOMES.authentication,
  permission: OUTCOMES.permission,
  session: OUTCOMES.session,
  network: OUTCOMES.network,
  tls: OUTCOMES.tls,
  redirect: OUTCOMES.redirect,
  target: OUTCOMES.target,
  timeout: OUTCOMES.timeout,
  cancelled: OUTCOMES.cancelled,
  closed: OUTCOMES.session,
  rate: OUTCOMES.serviceBusy,
  response: OUTCOMES.protocol,
  endpoint: OUTCOMES.endpoint,
  credential: OUTCOMES.credential,
});

/**
 * Controlled numeric code map. Only codes with a settled meaning are listed;
 * an error object received from the server already proves that the endpoint
 * answered, so anything unlisted is reported as a protocol failure instead of
 * being guessed at.
 */
const RPC_ERROR_OUTCOMES = new Map([
  [-32001, OUTCOMES.authentication],
  [-32003, OUTCOMES.permission],
  [-32002, OUTCOMES.session],
]);

function classifyError(error) {
  if (error instanceof BridgeError) {
    const byKind = KIND_OUTCOMES[error.kind];
    if (byKind) return byKind;
    const byCode = RPC_ERROR_OUTCOMES.get(error.code);
    if (byCode) return byCode;
  }
  return OUTCOMES.unknown;
}

function classifyRpcError(error) {
  const code = error && typeof error === 'object' && Number.isSafeInteger(error.code) ? error.code : undefined;
  return RPC_ERROR_OUTCOMES.get(code) ?? OUTCOMES.protocol;
}

function findReply(messages, id) {
  if (!Array.isArray(messages)) return undefined;
  return messages.find((message) => message && message.id === id);
}

function report(diagnostic, phase, outcome, extra) {
  return {
    diagnostic,
    phase,
    category: outcome.category,
    code: outcome.code,
    message: outcome.message,
    next: outcome.next,
    nextAction: outcome.nextAction,
    hostVerified: false,
    ...(extra ?? {}),
  };
}

const failed = (phase, outcome) => report('failed', phase, outcome);

/**
 * The phase names the stage of the diagnostic sequence that stopped:
 * 'connect' when the transport could not even be created locally,
 * 'initialize' for the handshake, 'discovery' for the tool listing.
 */
async function runHandshake(profile, transportFactory, register) {
  let transport;
  try {
    transport = transportFactory({ profile });
  } catch (error) {
    return failed('connect', classifyError(error));
  }
  if (!transport || typeof transport.send !== 'function' || typeof transport.close !== 'function') {
    return failed('connect', OUTCOMES.unknown);
  }
  register(transport);

  let initialization;
  try {
    initialization = await transport.send({
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: CLIENT_INFO },
    });
  } catch (error) {
    return failed('initialize', classifyError(error));
  }
  const initialized = findReply(initialization, 1);
  if (!initialized) return failed('initialize', OUTCOMES.protocol);
  if (initialized.error) return failed('initialize', classifyRpcError(initialized.error));
  if (!initialized.result || typeof initialized.result.protocolVersion !== 'string') {
    return failed('initialize', OUTCOMES.protocol);
  }

  try {
    await transport.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  } catch (error) {
    return failed('initialize', classifyError(error));
  }

  let listed;
  try {
    listed = await transport.send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
  } catch (error) {
    return failed('discovery', classifyError(error));
  }
  const toolsReply = findReply(listed, 2);
  if (!toolsReply) return failed('discovery', OUTCOMES.protocol);
  if (toolsReply.error) return failed('discovery', classifyRpcError(toolsReply.error));
  const tools = toolsReply.result?.tools;
  if (!Array.isArray(tools)) return failed('discovery', OUTCOMES.protocol);

  return report('reachable', 'discovery', OUTCOMES.reachable, { toolCount: tools.length });
}

/**
 * Diagnose one saved profile.
 *
 * @param {object} options
 * @param {object} options.profile the stored profile; it is only handed to the
 *   transport and never read, echoed or sliced into the result.
 * @param {Function} [options.transportFactory] transport constructor, used by
 *   tests; the default is the real HTTP transport.
 * @returns {Promise<object>} a fixed diagnostic report.
 */
export async function diagnoseConnection({ profile, transportFactory = createHttpTransport } = {}) {
  let transport = null;
  let result;
  try {
    result = await runHandshake(profile, transportFactory, (created) => { transport = created; });
  } catch {
    result = failed('connect', OUTCOMES.unknown);
  } finally {
    if (transport) {
      // A cleanup failure never replaces or annotates the diagnostic result.
      try { await transport.close(); }
      catch { /* The session is dropped by the server or by process exit. */ }
    }
  }
  return result;
}
