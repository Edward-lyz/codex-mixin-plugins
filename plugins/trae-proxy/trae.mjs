// Trae CN / SOLO CN protocol layer for the Codex Mixin plugin.
//
// Protocol facts (endpoints, header names, payload shapes) were learned by
// static reading of the open-source CPA plugin wangzheuser/cpa-multi-plugins
// (plugins/trae, v0.12.82) and re-implemented here from scratch. No code was
// copied. Trae is a ByteDance product; this is an unofficial client and using
// it may violate Trae's terms — see README risk notes.

import { createHash, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';

export const CONSTANTS = {
  agentHost: 'https://trae-api-cn.mchost.guru',
  ugHost: 'https://api.trae.cn',
  oauthHosts: ['https://api.trae.cn', 'https://api.trae.com.cn'],
  loginHost: 'https://www.trae.cn',
  appId: '6eefa01c-1036-4c7e-9ca5-d891f63bfcd8',
  ideVersion: '0.1.61',
  ideVersionCode: '20260820',
  deviceBrand: '83DG',
  osVersion: 'Windows 11 Pro',
  chatPath: '/api/agent/v3/llm_utils_chat',
  modelsPath: '/api/ide/v1/get_detail_param',
  exchangePath: '/cloudide/api/v3/trae/oauth/ExchangeToken', // refresh only
  authCodeExchangePath: '/trae/api/v3/oauth/ExchangeToken', // auth-code exchange (device-bound)
  guidancePath: '/cloudide/api/v3/trae/GetLoginGuidance',
  userInfoPath: '/cloudide/api/v3/trae/GetUserInfo',
  checkinStatusPath: '/trae/api/v2/ug/checkin_credits/status',
  checkinClaimPath: '/trae/api/v2/ug/checkin_credits/claim',
  entUsagePath: '/trae/api/v2/pay/ide_user_ent_usage',
  payStatusPath: '/trae/api/v1/pay/ide_user_pay_status',
  defaultModel: 'glm-5.2',
};

export const VARIANTS = {
  cn: { clientId: 'ono9krqynydwx5', authFrom: 'trae', platformCode: 'IDE_PC', platformName: 'TRAE CN', hideSaas: false },
  solo: { clientId: 'en1oxy7wnw8j9n', authFrom: 'solo', platformCode: 'SOLO_PC', platformName: 'TRAE SOLO CN', hideSaas: true },
};

const DEAD_MODELS = new Set(['agnes-2.0-flash', 'agnes-agent-x', 'deepseek-v4-flash', 'deepseek-v4-pro']);

export function newMachineId() { return randomUUID(); }
export function newDeviceId() {
  // Numeric string, 16 digits (official client shape).
  let s = '';
  while (s.length < 16) s += String(randomBytes(4).readUInt32BE(0) % 100000).padStart(5, '0');
  return s.slice(0, 16).replace(/^0/, '1');
}

export function pkcePair() {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

export function deviceKeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return {
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }),
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  };
}

export function buildLoginUrl({ variant, callbackUrl, machineId, deviceId, challenge, loginHost, loginTraceId }) {
  const v = VARIANTS[variant] || VARIANTS.cn;
  const enc = encodeURIComponent;
  const params = [
    ['login_version', '1'], ['auth_from', v.authFrom], ['login_channel', 'native_ide'],
    ['plugin_version', enc(CONSTANTS.ideVersion)], ['auth_type', 'local'],
    ['client_id', v.clientId], ['redirect', '0'],
    ['login_trace_id', enc(loginTraceId || randomUUID())],
    ['auth_callback_url', callbackUrl], // intentionally not encoded (official client behavior)
    ['machine_id', enc(machineId)], ['device_id', enc(deviceId)],
    ['x_device_id', enc(deviceId)], ['x_machine_id', enc(machineId)],
    ['x_device_brand', enc(CONSTANTS.deviceBrand)], ['x_device_type', 'windows'],
    ['x_os_version', enc(CONSTANTS.osVersion)], ['x_env', 'prod'],
    ['x_app_version', enc(CONSTANTS.ideVersion)], ['x_app_type', 'trae'],
    ['code_challenge', enc(challenge)], ['code_challenge_method', 'S256'],
  ];
  if (v.hideSaas) params.push(['hide_saas_login', 'true']);
  return `${loginHost || CONSTANTS.loginHost}/authorization?${params.map(([k, val]) => `${k}=${val}`).join('&')}`;
}

export function parseCallbackParams(searchParams) {
  const get = (...keys) => { for (const k of keys) { const v = searchParams.get(k); if (v) return v; } return ''; };
  let authCode = get('authCode', 'auth_code', 'AuthCode', 'authorization_code', 'code');
  if (!authCode) {
    const info = get('authCodeInfo', 'auth_code_info', 'AuthCodeInfo');
    if (info) {
      for (const candidate of [info, safeDecode(info)]) {
        try {
          const parsed = JSON.parse(candidate);
          authCode = parsed.authCode || parsed.auth_code || parsed.AuthCode || parsed.authorization_code || parsed.code || '';
          if (authCode) break;
        } catch { /* try next */ }
      }
    }
  }
  let identity = {};
  const rawInfo = get('userInfo', 'user_info');
  if (rawInfo) {
    for (const candidate of [rawInfo, safeDecode(rawInfo)]) {
      try {
        const parsed = JSON.parse(candidate);
        identity = {
          uid: String(parsed.userId || parsed.UserID || parsed.uid || parsed.UID || ''),
          nickname: parsed.nickname || parsed.Nickname || parsed.name || '',
          enterpriseId: String(parsed.enterpriseId || parsed.EnterpriseID || ''),
        };
        break;
      } catch { /* try next */ }
    }
  }
  return {
    authCode,
    refreshToken: get('refreshToken', 'refresh_token'),
    loginHost: get('loginHost', 'login_host'),
    error: get('error', 'error_description'),
    identity,
  };
}

function safeDecode(v) { try { return decodeURIComponent(v); } catch { return v; } }

export async function requestLoginGuidance(loginTraceId, fetchImpl = fetch) {
  const body = { loginTraceID: loginTraceId, login_trace_id: loginTraceId };
  for (const host of CONSTANTS.oauthHosts) {
    try {
      const r = await postJson(host + CONSTANTS.guidancePath, body, oauthHeaders(), fetchImpl, AbortSignal.timeout(5000));
      const h = r.json?.Result?.LoginHost || r.json?.Result?.loginHost || r.json?.result?.LoginHost || '';
      if (h) return h.startsWith('http') ? h : `https://${h.replace(/^\/+/, '')}`;
    } catch { /* fall through to default */ }
  }
  return CONSTANTS.loginHost;
}

function upstreamBizError(json) {
  const e = json?.ResponseMetadata?.Error;
  if (e && (e.Code || e.Message)) return { code: String(e.Code || ''), message: String(e.Message || '') };
  return null;
}

function oauthHeaders() {
  return { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': `Trae/${CONSTANTS.ideVersion}` };
}

async function postJson(url, body, headers, fetchImpl, signal) {
  const res = await fetchImpl(url, {
    method: 'POST', headers, body: JSON.stringify(body),
    signal: signal ?? AbortSignal.timeout(15000), redirect: 'error',
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* keep null */ }
  return { status: res.status, ok: res.ok, json, text };
}

function parseExchangeResponse(json) {
  const r = json?.Result || json?.result || json?.data || json || {};
  const accessToken = r.Token || r.token || r.AccessToken || r.accessToken || '';
  const refreshToken = r.RefreshToken || r.refreshToken || '';
  let expiresAt = Number(r.TokenExpireAt || r.tokenExpireAt || 0);
  if (expiresAt > 1e12) expiresAt = Math.floor(expiresAt / 1000);
  if (!expiresAt && Number(r.TokenExpireDuration) > 0) {
    expiresAt = Math.floor(Date.now() / 1000) + Number(r.TokenExpireDuration);
  }
  return { accessToken, refreshToken, expiresAt };
}

export async function exchangeAuthCode({ variant, authCode, codeVerifier, machineId, deviceId, publicKeyPem }, fetchImpl = fetch) {
  const v = VARIANTS[variant] || VARIANTS.cn;
  const body = {
    ClientID: v.clientId,
    AuthCode: authCode,
    CodeVerifier: codeVerifier,
    DeviceInfo: {
      DeviceID: deviceId, MachineID: machineId, PlatformCode: v.platformCode,
      DeviceType: 'PC', DeviceName: 'DESKTOP', DeviceModel: CONSTANTS.deviceBrand,
      ClientVersion: CONSTANTS.ideVersion, DevicePublicKey: publicKeyPem,
      DeviceBrand: 'Microsoft', DeviceCPU: '', OSInfo: 'windows',
      OSVersion: CONSTANTS.osVersion,
    },
    IDEVersion: CONSTANTS.ideVersion,
  };
  let lastError = null;
  for (const host of CONSTANTS.oauthHosts) {
    try {
      const r = await postJson(host + CONSTANTS.authCodeExchangePath, body,
        { ...oauthHeaders(), 'x-cloudide-token': '' }, fetchImpl, AbortSignal.timeout(30000));
      const parsed = parseExchangeResponse(r.json);
      if (parsed.accessToken || parsed.refreshToken) return { ...parsed, apiHost: host };
      const biz = upstreamBizError(r.json);
      if (biz) {
        // Business rejection is account/request state, not host-specific:
        // surface it immediately instead of burning the other hosts.
        throw new Error(`Trae ExchangeToken rejected (code ${biz.code}): ${biz.message}`.slice(0, 300));
      }
      lastError = new Error(`ExchangeToken HTTP ${r.status}: ${r.text.slice(0, 200)}`);
    } catch (err) {
      if (String(err?.message || '').startsWith('Trae ExchangeToken rejected')) throw err;
      lastError = err;
    }
  }
  throw lastError || new Error('ExchangeToken failed');
}

export async function refreshSession(session, fetchImpl = fetch) {
  const v = VARIANTS[session.variant] || VARIANTS.cn;
  const body = { ClientID: v.clientId, RefreshToken: session.refreshToken, ClientSecret: '-', UserID: '' };
  const hosts = [...new Set([session.apiHost, ...CONSTANTS.oauthHosts].filter(Boolean))];
  let lastError = null;
  for (const host of hosts) {
    try {
      const r = await postJson(host + CONSTANTS.exchangePath, body, oauthHeaders(), fetchImpl);
      const parsed = parseExchangeResponse(r.json);
      if (parsed.accessToken) {
        return {
          ...session,
          accessToken: parsed.accessToken,
          refreshToken: parsed.refreshToken || session.refreshToken,
          expiresAt: parsed.expiresAt || session.expiresAt,
          apiHost: host,
        };
      }
      lastError = new Error(`refresh HTTP ${r.status}: ${r.text.slice(0, 200)}`);
    } catch (err) { lastError = err; }
  }
  throw lastError || new Error('token refresh failed; sign in again');
}

export function soloHeaders(session, stream) {
  const h = {
    'Content-Type': 'application/json',
    Accept: stream ? 'text/event-stream' : 'application/json',
    'User-Agent': `Trae/${CONSTANTS.ideVersion}`,
    Authorization: `Cloud-IDE-JWT ${session.accessToken}`,
    'X-Cloudide-Token': session.accessToken,
    'X-Ide-Token': session.accessToken,
    'X-App-Id': CONSTANTS.appId,
    'X-App-Version': 'default',
    'X-Ide-Version': CONSTANTS.ideVersion,
    'X-Ide-Version-Code': CONSTANTS.ideVersionCode,
    'X-App-Version-Code': CONSTANTS.ideVersionCode,
    'X-Ide-Version-Type': 'stable',
    'X-Device-Type': 'windows',
    'X-OS-Version': CONSTANTS.osVersion,
    'X-Device-Brand': CONSTANTS.deviceBrand,
    'Request-Traffic-Type': 'prod',
  };
  if (session.uid) h['X-Uid'] = String(session.uid);
  if (session.machineId) h['X-Machine-Id'] = session.machineId;
  if (session.deviceId) h['X-Device-Id'] = session.deviceId;
  return h;
}

export async function fetchUserInfo(session, fetchImpl = fetch) {
  for (const host of CONSTANTS.oauthHosts) {
    try {
      const r = await postJson(host + CONSTANTS.userInfoPath, {}, {
        ...oauthHeaders(), Authorization: `Cloud-IDE-JWT ${session.accessToken}`,
      }, fetchImpl);
      const res = r.json?.Result || r.json?.result || {};
      const uid = res.UserID || res.userId || res.UID || res.uid || '';
      if (uid) return { uid: String(uid), nickname: res.Nickname || res.nickname || '', enterpriseId: String(res.EnterpriseID || res.enterpriseId || '') };
    } catch { /* try next host */ }
  }
  return { uid: '', nickname: '', enterpriseId: '' };
}

export async function fetchModels(session, fetchImpl = fetch, base = CONSTANTS.agentHost) {
  const body = {
    function: 'solo_work_lite', config_names: null, need_prompt: false,
    current_config_info: null, poly_prompt: true, mode_type: null, agent_type: null,
  };
  const r = await postJson(base + CONSTANTS.modelsPath, body, soloHeaders(session, false), fetchImpl);
  if (!r.ok) throw new Error(`model list HTTP ${r.status}: ${r.text.slice(0, 200)}`);
  const list = r.json?.config_info_list || [];
  const models = [];
  for (const cfg of list) {
    const id = cfg?.config_name;
    if (!id) continue;
    if (cfg.config_switch === false) continue;
    if (cfg.is_invisible_to_user === true) continue;
    const display = cfg.display_config?.display_name || '';
    if (!display) continue;
    if (DEAD_MODELS.has(id.toLowerCase())) continue;
    models.push({
      id,
      display_name: `${display} (Trae)`,
      context_window: Number(cfg.context_window_tokens?.dev) || undefined,
      supports_thinking: true,
      supports_function_tools: true,
    });
  }
  if (!models.length) throw new Error('Trae returned no usable models; sign in again or check the account');
  return models;
}

// OpenAI chat body -> Trae llm_utils_chat body (whitelist passthrough).
export function prepareChatBody(src) {
  const obj = JSON.parse(JSON.stringify(src || {}));
  let messages = Array.isArray(obj.messages) ? obj.messages : [];
  const knownToolIds = new Set();
  for (const m of messages) {
    if (m?.role === 'assistant' && Array.isArray(m.tool_calls)) {
      for (const tc of m.tool_calls) if (tc?.id) knownToolIds.add(tc.id);
    }
  }
  messages = messages.filter((m) => {
    if (!m || typeof m !== 'object') return false;
    if (m.role === 'tool' && m.tool_call_id && !knownToolIds.has(m.tool_call_id)) return false;
    return true;
  }).map((m) => {
    const msg = { ...m };
    if (msg.role === 'developer') msg.role = 'system';
    if (msg.role === 'assistant' && Array.isArray(msg.tool_calls)) {
      msg.tool_calls = msg.tool_calls.map((tc) => {
        const call = { ...tc };
        if (call.function && !call.function_call) { call.function_call = call.function; delete call.function; }
        return call;
      }).filter((tc) => tc.function_call?.name);
      if (!msg.tool_calls.length) delete msg.tool_calls;
    }
    if (typeof msg.content === 'string') msg.content = [{ type: 'text', text: msg.content }];
    return msg;
  });

  let tools = Array.isArray(obj.tools) ? obj.tools : undefined;
  let toolChoice = obj.tool_choice;
  if (toolChoice && typeof toolChoice === 'object') {
    const type = String(toolChoice.type || '').toLowerCase();
    if (type === 'none') { toolChoice = undefined; tools = undefined; }
    else if (type === 'auto' || type === 'required') toolChoice = type;
    else if (type === 'function') toolChoice = toolChoice.function?.name || toolChoice.name || 'auto';
    else toolChoice = undefined;
  } else if (typeof toolChoice === 'string' && toolChoice.toLowerCase() === 'none') {
    toolChoice = undefined; tools = undefined;
  }
  if (tools) {
    tools = tools.filter((t) => t?.function).map((t) => {
      const tool = JSON.parse(JSON.stringify(t));
      if (tool.function.parameters && typeof tool.function.parameters === 'object') {
        tool.function.parameters = JSON.stringify(tool.function.parameters);
      }
      return tool;
    });
    if (!tools.length) tools = undefined;
  }

  const model = String(obj.model || '').trim() || CONSTANTS.defaultModel;
  const out = {
    messages,
    function: 'solo_work_lite',
    stream: true,
    config_name: model,
    model,
    max_tokens: typeof obj.max_tokens === 'number' ? obj.max_tokens : 1000000,
  };
  if (tools) out.tools = tools;
  if (toolChoice !== undefined) out.tool_choice = toolChoice;
  for (const k of ['temperature', 'top_p', 'presence_penalty', 'frequency_penalty', 'seed', 'n']) {
    if (typeof obj[k] === 'number') out[k] = obj[k];
  }
  if (typeof obj.reasoning_effort === 'string' && !['', 'auto', 'none', 'off'].includes(obj.reasoning_effort.toLowerCase())) {
    out.reasoning_effort = obj.reasoning_effort;
  }
  if (typeof obj.stop === 'string' || Array.isArray(obj.stop)) out.stop = obj.stop;
  return out;
}

// Trae SSE (event:output/done/error/token_usage) -> OpenAI chat SSE chunks.
export function createSseConverter(model) {
  const id = `chatcmpl-${randomBytes(8).toString('hex')}`;
  const created = Math.floor(Date.now() / 1000);
  let buffer = '';
  let event = '';
  let dataLines = [];
  let sentRole = false;
  let finishReason = null;
  let usage = null;
  let error = null;

  const chunk = (delta, finish = null) => {
    const payload = {
      id, object: 'chat.completion.chunk', created, model,
      choices: [{ index: 0, delta, finish_reason: finish }],
    };
    if (usage && finish) payload.usage = usage;
    return `data: ${JSON.stringify(payload)}\n\n`;
  };

  function handleEvent(ev, data) {
    const out = [];
    let parsed = null;
    try { parsed = JSON.parse(data); } catch { return out; }
    if (ev === 'output') {
      if (!sentRole) { out.push(chunk({ role: 'assistant', content: '' })); sentRole = true; }
      const delta = {};
      if (typeof parsed.response === 'string' && parsed.response) delta.content = parsed.response;
      if (typeof parsed.reasoning_content === 'string' && parsed.reasoning_content) {
        delta.reasoning_content = parsed.reasoning_content;
      }
      if (Array.isArray(parsed.tool_calls) && parsed.tool_calls.length) {
        delta.tool_calls = parsed.tool_calls.map((tc, i) => ({
          index: typeof tc.index === 'number' ? tc.index : i,
          ...(tc.id ? { id: tc.id } : {}),
          type: 'function',
          function: {
            ...(tc.function?.name || tc.function_call?.name ? { name: tc.function?.name || tc.function_call?.name } : {}),
            arguments: typeof (tc.function?.arguments ?? tc.function_call?.arguments) === 'string'
              ? (tc.function?.arguments ?? tc.function_call?.arguments)
              : JSON.stringify(tc.function?.arguments ?? tc.function_call?.arguments ?? {}),
          },
        }));
        finishReason = 'tool_calls';
      }
      if (Object.keys(delta).length) out.push(chunk(delta));
    } else if (ev === 'token_usage') {
      usage = {
        prompt_tokens: Number(parsed.prompt_tokens) || 0,
        completion_tokens: Number(parsed.completion_tokens) || 0,
        total_tokens: Number(parsed.total_tokens) || 0,
      };
    } else if (ev === 'done') {
      finishReason = parsed.finish_reason || finishReason || 'stop';
    } else if (ev === 'error') {
      error = parsed;
    }
    return out;
  }

  return {
    push(text) {
      buffer += text;
      const out = [];
      let idx;
      while ((idx = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, idx).replace(/\r$/, '');
        buffer = buffer.slice(idx + 1);
        if (line === '') {
          if (event || dataLines.length) out.push(...handleEvent(event, dataLines.join('\n')));
          event = ''; dataLines = [];
        } else if (line.startsWith('event:')) {
          event = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trim());
        }
      }
      return out;
    },
    finish() {
      const out = [];
      if (event || dataLines.length) out.push(...handleEvent(event, dataLines.join('\n')));
      if (error) {
        const code = error.biz_code ?? error.code ?? '';
        const msg = error.message || error.msg || 'Trae upstream error';
        out.push(`data: ${JSON.stringify({ error: { message: `Trae error ${code}: ${msg}`, type: 'upstream_error', code: String(code) } })}\n\n`);
      } else {
        if (!sentRole) out.push(chunk({ role: 'assistant', content: '' }));
        out.push(chunk({}, finishReason || 'stop'));
      }
      out.push('data: [DONE]\n\n');
      return out;
    },
    get error() { return error; },
  };
}

function ugHeaders(session) {
  const v = VARIANTS[session.variant] || VARIANTS.cn;
  const rid = randomUUID();
  const trace = `00-${randomBytes(16).toString('hex')}-${rid.replaceAll('-', '').slice(0, 16)}-01`;
  const h = {
    'Content-Type': 'application/json',
    Accept: '*/*',
    'User-Agent': `VSCode 1.107.1 (${v.platformName})`,
    'X-User-Region': 'CN',
    'Accept-Language': 'zh-CN',
    'Package-Type': 'stable_cn',
    'X-Lgw-Req-Sdk-Type': '3',
    'X-Market-Client-Id': 'VSCode 1.107.1',
    'X-Device-Brand': CONSTANTS.deviceBrand,
    'X-Device-Type': 'windows',
    'X-OS-Version': CONSTANTS.osVersion,
    'App-Version': CONSTANTS.ideVersion,
    'X-Request-Id': rid,
    'X-TT-Trace-Id': trace,
    'Sec-Fetch-Dest': 'empty',
    'Sec-Fetch-Mode': 'no-cors',
    'Sec-Fetch-Site': 'none',
    Authorization: `Cloud-IDE-JWT ${session.accessToken}`,
  };
  if (session.deviceId) h['X-Device-Id'] = session.deviceId;
  return h;
}

async function ugPost(session, path, body, fetchImpl = fetch) {
  const r = await postJson(CONSTANTS.ugHost + path, body, ugHeaders(session), fetchImpl);
  return r;
}

// Daily check-in: status first, claim only when not checked in.
export async function dailyCheckin(session, fetchImpl = fetch) {
  const reqSource = session.variant === 'solo' ? { req_source: 2 } : { req_source: 1 };
  const status = await ugPost(session, CONSTANTS.checkinStatusPath, reqSource, fetchImpl);
  const s = status.json || {};
  if (status.status === 401 || s.code === 1001) return { outcome: 'credential_expired' };
  if (s.enable === false) return { outcome: 'inactive' };
  if (s.checked_in || s.did_checked_in) return { outcome: 'done', credit: Number(s.credits) || undefined };
  const claim = await ugPost(session, CONSTANTS.checkinClaimPath, reqSource, fetchImpl);
  const c = claim.json || {};
  if (claim.status === 401 || c.code === 1001) return { outcome: 'credential_expired' };
  if (c.code === 0 || claim.ok && (c.checked_in || c.credits)) {
    return { outcome: 'claimed', credit: Number(c.credits ?? c.extra_credits ?? s.credits) || undefined };
  }
  if (c.code === 9074) return { outcome: 'action_required' };
  return { outcome: 'failed' };
}

export async function fetchQuotaWindows(session, fetchImpl = fetch) {
  const windows = [];
  const debug = [];
  try {
    const r = await ugPost(session, CONSTANTS.entUsagePath, {}, fetchImpl);
    debug.push({ endpoint: CONSTANTS.entUsagePath, status: r.status, ok: r.ok, body: String(r.text || '').slice(0, 500) });
    const data = r.json?.data || r.json?.Result || r.json || {};
    // 真实结构：balance_summary[{total_balance,total_quota}] + credit_category_summaries[]
    const summary = Array.isArray(data.balance_summary) ? data.balance_summary[0] : null;
    const bal = Number(summary?.total_balance);
    const limit = Number(summary?.total_quota);
    const used = Number.isFinite(bal) && Number.isFinite(limit) ? limit - bal : Number(data.used ?? data.fast_request_used);
    if (Number.isFinite(bal)) {
      windows.push({
        quota_id: 'trae-credits', label: 'Trae 积分/额度', unit: 'credits',
        kind: 'balance', balance: bal, remaining: bal,
        ...(Number.isFinite(limit) && limit > 0 ? { limit } : {}),
        ...(Number.isFinite(used) && used > 0 ? { used } : {}),
      });
    }
  } catch (e) { debug.push({ endpoint: CONSTANTS.entUsagePath, thrown: String(e?.message || e).slice(0, 300) }); }
  // Fallback: try the personal pay-status endpoint too.
  if (!windows.length) {
    try {
      const r2 = await ugPost(session, CONSTANTS.payStatusPath, {}, fetchImpl);
      debug.push({ endpoint: CONSTANTS.payStatusPath, status: r2.status, ok: r2.ok, body: String(r2.text || '').slice(0, 500) });
      const d2 = r2.json?.data || r2.json?.Result || r2.json || {};
      const rem = Number(d2.remaining ?? d2.balance ?? d2.credits ?? d2.credit ?? d2.quota);
      if (Number.isFinite(rem)) {
        windows.push({ quota_id: 'trae-credits', label: 'Trae 积分/额度', unit: 'credits', kind: 'balance', balance: rem, remaining: rem });
      }
    } catch (e) { debug.push({ endpoint: CONSTANTS.payStatusPath, thrown: String(e?.message || e).slice(0, 300) }); }
  }
  if (!windows.length) {
    windows.push({ quota_id: 'trae-credits', label: 'Trae 积分/额度', unit: 'credits', error: 'quota unavailable', debug });
  }
  return windows;
}
