// Trae CN / SOLO CN protocol layer for the Codex Mixin plugin.
//
// Protocol facts (endpoints, header names, payload shapes) were learned by
// static reading of open-source community plugins (wangzheuser/cpa-multi-
// plugins plugins/trae; Magpie @magpie-community/opencode-trae-auth) and
// re-implemented here from scratch. No code was copied. Trae is a ByteDance
// product; this is an unofficial client and using it may violate Trae's
// terms — see README risk notes.
//
// Known upstream change (2026-12-26): the v3 llm_utils_chat channel
// rejects non-official clients with error 4011 / access_rejected; chat
// therefore goes through the sealed v5 channel (v5.mjs) first and only
// falls back to v3 when the v5 endpoint is absent (HTTP 404).

import { createHash, createSign, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';

export const CONSTANTS = {
  agentHost: 'https://trae-api-cn.mchost.guru',
  ugHost: 'https://api.trae.cn',
  oauthHosts: ['https://api.trae.cn', 'https://api.trae.com.cn'],
  loginHost: 'https://www.trae.cn',
  appId: '6eefa01c-1036-4c7e-9ca5-d891f63bfcd8',
  ideVersion: '0.1.69',
  ideVersionCode: '20260917',
  pluginVersion: '2.3.24254',
  loginAppVersion: '3.3.65',
  deviceBrand: '83DG',
  osVersion: 'Windows 10 Pro',
  chatPath: '/api/agent/v3/llm_utils_chat',
  modelsPath: '/api/ide/v1/get_detail_param',
  batchModelsPath: '/api/ide/v1/batch_get_detail_param',
  exchangePath: '/cloudide/api/v3/trae/oauth/ExchangeToken', // refresh only (unbound fallback)
  authCodeExchangePath: '/trae/api/v3/oauth/ExchangeToken', // auth-code + device-bound exchange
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

// Model config "functions" in preference order: earlier wins on dedupe.
export const MODEL_FUNCTIONS = [
  'chat_v3', 'solo_work_lite', 'solo_agent', 'solo_agent_lite',
  'solo_coder', 'builder_v3', 'builder',
];

const DEAD_MODELS = new Set(['agnes-2.0-flash', 'agnes-agent-x', 'deepseek-v4-flash', 'deepseek-v4-pro']);

// --- Device identity shape ---------------------------------------------------
// CN official client shape: device_id is 15 digits (first non-zero),
// machine_id is 64 lowercase hex chars. Sessions stored by older plugin
// versions (16-digit device / UUID machine) are re-shaped deterministically
// from a hash of the old value so headers stay stable across calls; the
// derived ids are persisted the next time the credential channel writes the
// session (auth.refresh / re-login). Re-login is still recommended so the
// device binding itself is created with the correct shape.

export function isDeviceIdShape(v) { return /^[1-9]\d{14}$/.test(String(v || '')); }
export function isMachineIdShape(v) { return /^[0-9a-f]{64}$/.test(String(v || '')); }

export function newDeviceId() {
  const b = randomBytes(15);
  let s = String(1 + (b[0] % 9));
  for (let i = 1; i < 15; i++) s += String(b[i] % 10);
  return s;
}
export function newMachineId() { return randomBytes(32).toString('hex'); }

function deriveDeviceId(seed) {
  const h = createHash('sha256').update(String(seed)).digest();
  let s = String(1 + (h[0] % 9));
  for (let i = 1; i < 15; i++) s += String(h[i] % 10);
  return s;
}
function deriveMachineId(seed) {
  return createHash('sha256').update(String(seed)).digest('hex');
}

// Returns a copy of the session with device/machine ids in official shape.
// Only those two fields are touched; login binding fields stay as stored.
export function withDeviceShape(session) {
  if (!session || typeof session !== 'object') return session;
  const out = { ...session };
  if (!isDeviceIdShape(out.deviceId)) {
    out.deviceId = deriveDeviceId(out.deviceId || out.uid || out.accessToken || 'trae-device');
  }
  if (!isMachineIdShape(out.machineId)) {
    out.machineId = deriveMachineId(out.machineId || out.uid || out.accessToken || 'trae-machine');
  }
  return out;
}

// Kept for compatibility; the login URL no longer carries PKCE parameters.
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

// Login combination is the same for CN and SOLO variants (client_id is
// always the IDE client, auth_from=solo); the variant setting only affects
// check-in source / display. No PKCE parameters.
export function buildLoginUrl({ callbackUrl, machineId, deviceId, loginHost, loginTraceId }) {
  const enc = encodeURIComponent;
  const params = [
    ['login_version', '1'], ['auth_from', 'solo'], ['login_channel', 'native_ide'],
    ['plugin_version', CONSTANTS.pluginVersion], ['auth_type', 'local'],
    ['client_id', VARIANTS.cn.clientId], ['redirect', '0'],
    ['login_trace_id', enc(loginTraceId || randomUUID())],
    ['auth_callback_url', enc(callbackUrl)],
    ['machine_id', enc(machineId)], ['device_id', enc(deviceId)],
    ['x_device_id', enc(deviceId)], ['x_machine_id', enc(machineId)],
    ['x_device_brand', enc(CONSTANTS.deviceBrand)], ['x_device_type', 'windows'],
    ['x_os_version', enc('Windows 10 Pro')], ['x_env', ''],
    ['x_app_version', CONSTANTS.loginAppVersion], ['x_app_type', 'stable'],
    ['hide_saas_login', 'false'],
  ];
  return `${loginHost || CONSTANTS.loginHost}/authorization?${params.map(([k, val]) => `${k}=${val}`).join('&')}`;
}

function safeDecode(v) { try { return decodeURIComponent(v); } catch { return v; } }

function parseJsonParam(raw) {
  if (!raw) return null;
  for (const candidate of [raw, safeDecode(raw)]) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch { /* try next */ }
  }
  return null;
}

function normalizeEpochSeconds(v) {
  let n = Number(v || 0);
  if (!Number.isFinite(n) || n <= 0) return 0;
  if (n > 1e12) n = Math.floor(n / 1000);
  return Math.floor(n);
}

export function parseCallbackParams(searchParams) {
  const get = (...keys) => { for (const k of keys) { const v = searchParams.get(k); if (v) return v; } return ''; };
  let authCode = get('authCode', 'auth_code', 'AuthCode', 'authorization_code', 'code');
  if (!authCode) {
    const info = parseJsonParam(get('authCodeInfo', 'auth_code_info', 'AuthCodeInfo'));
    if (info) {
      authCode = info.authCode || info.auth_code || info.AuthCode || info.authorization_code || info.code || '';
    }
  }
  let identity = {};
  const userInfo = parseJsonParam(get('userInfo', 'user_info'));
  if (userInfo) {
    identity = {
      uid: String(userInfo.userId || userInfo.UserID || userInfo.uid || userInfo.UID || ''),
      nickname: userInfo.nickname || userInfo.Nickname || userInfo.name || userInfo.ScreenName || '',
      screenName: userInfo.ScreenName || userInfo.screen_name || '',
      host: userInfo.Host || userInfo.host || '',
      enterpriseId: String(userInfo.enterpriseId || userInfo.EnterpriseID || ''),
    };
  }
  let userJwt = null;
  const jwt = parseJsonParam(get('userJwt', 'user_jwt', 'UserJwt', 'userJWT'));
  if (jwt) {
    userJwt = {
      token: jwt.Token || jwt.token || jwt.AccessToken || jwt.accessToken || '',
      refreshToken: jwt.RefreshToken || jwt.refreshToken || '',
      tokenExpireAt: normalizeEpochSeconds(jwt.TokenExpireAt || jwt.tokenExpireAt),
      clientId: jwt.ClientID || jwt.clientId || jwt.ClientId || '',
    };
    if (!userJwt.token && !userJwt.refreshToken) userJwt = null;
  }
  return {
    authCode,
    refreshToken: get('refreshToken', 'refresh_token'),
    loginHost: get('loginHost', 'login_host'),
    host: get('host', 'Host') || identity.host || '',
    authHost: get('authHost', 'auth_host', 'AuthHost'),
    refreshExpireAt: normalizeEpochSeconds(get('refreshExpireAt', 'refresh_expire_at', 'RefreshExpireAt')),
    error: get('error', 'error_description'),
    identity,
    userJwt,
  };
}

export function normalizeApiHost(host) {
  const h = String(host || '').trim();
  if (!h) return '';
  return h.startsWith('http') ? h.replace(/\/+$/, '') : `https://${h.replace(/^\/+/, '')}`;
}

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
  let expiresAt = normalizeEpochSeconds(r.TokenExpireAt || r.tokenExpireAt);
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
    ...(codeVerifier ? { CodeVerifier: codeVerifier } : {}),
    DeviceInfo: {
      DeviceID: deviceId, MachineID: machineId, PlatformCode: v.platformCode,
      DeviceType: 'PC', DeviceName: 'DESKTOP', DeviceModel: CONSTANTS.deviceBrand,
      ClientVersion: CONSTANTS.ideVersion, DevicePublicKey: publicKeyPem,
      DeviceBrand: 'Microsoft', DeviceCPU: 'AMD', OSInfo: 'Windows',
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

// --- Device-bound token exchange (proof-signed refresh) ----------------------
// The refresh token is bound to the device key pair created at sign-in.
// Signing string: POST\n<path>\n<ClientID>\n<RefreshToken>\n<Timestamp>\n<Nonce>
// P-256 ECDSA-SHA256, DER signature base64. Timestamp is epoch seconds and
// the nonce a UUID (both unverified against a live account).

export function proofPayload(clientId, refreshToken, timestamp, nonce) {
  return ['POST', CONSTANTS.authCodeExchangePath, clientId, refreshToken, String(timestamp), nonce].join('\n');
}

export function deviceProof({ privateKeyPem, clientId, refreshToken, timestamp, nonce }) {
  const ts = timestamp ?? Math.floor(Date.now() / 1000);
  const n = nonce || randomUUID();
  const signer = createSign('SHA256');
  signer.update(proofPayload(clientId, refreshToken, ts, n));
  signer.end();
  const signature = signer.sign({ key: privateKeyPem, dsaEncoding: 'der' }).toString('base64');
  return { Signature: signature, Timestamp: ts, Nonce: n };
}

const BOUND_ATTEMPTS = [
  { clientId: 'en1oxy7wnw8j9n', platformCode: 'SOLO_PC', clientVersion: '0.1.64' },
  { clientId: 'ono9krqynydwx5', platformCode: 'IDE_PC', clientVersion: '3.3.99' },
];

// Tries SOLO then IDE client identities. Returns a full session copy with
// fresh tokens (and shaped device ids); throws if both attempts fail.
export async function boundExchange(session, fetchImpl = fetch) {
  if (!session?.refreshToken) throw new Error('bound exchange: no refresh token');
  if (!session?.devicePrivateKey) throw new Error('bound exchange: no device private key');
  const s = withDeviceShape(session);
  let lastError = null;
  for (const attempt of BOUND_ATTEMPTS) {
    const proof = deviceProof({
      privateKeyPem: s.devicePrivateKey,
      clientId: attempt.clientId,
      refreshToken: s.refreshToken,
    });
    const body = {
      ClientID: attempt.clientId,
      ClientSecret: '',
      RefreshToken: s.refreshToken,
      DeviceInfo: {
        DeviceID: s.deviceId, MachineID: s.machineId, PlatformCode: attempt.platformCode,
        DeviceType: 'PC', DeviceName: '', DeviceModel: '',
        ClientVersion: attempt.clientVersion, DevicePublicKey: s.devicePublicKey || '',
        DeviceBrand: CONSTANTS.deviceBrand, DeviceCPU: 'AMD', OSInfo: 'Windows',
        OSVersion: '10.0.22631',
      },
      DeviceProof: proof,
      IDEVersion: attempt.clientVersion,
    };
    try {
      const r = await postJson(CONSTANTS.ugHost + CONSTANTS.authCodeExchangePath, body, {
        'Content-Type': 'application/json',
        Authorization: `Cloud-IDE-JWT ${s.accessToken || ''}`,
      }, fetchImpl, AbortSignal.timeout(30000));
      const parsed = parseExchangeResponse(r.json);
      if (parsed.accessToken) {
        return {
          ...s,
          accessToken: parsed.accessToken,
          refreshToken: parsed.refreshToken || s.refreshToken,
          expiresAt: parsed.expiresAt || s.expiresAt || 0,
          apiHost: CONSTANTS.ugHost,
          boundClientId: attempt.clientId,
        };
      }
      const biz = upstreamBizError(r.json);
      lastError = new Error(biz
        ? `bound ExchangeToken rejected (code ${biz.code}): ${biz.message}`.slice(0, 300)
        : `bound ExchangeToken HTTP ${r.status}: ${r.text.slice(0, 200)}`);
    } catch (err) { lastError = err; }
  }
  throw lastError || new Error('bound ExchangeToken failed');
}

// Refresh prefers the device-bound exchange; the plain cloudide exchange is
// the fallback (e.g. legacy sessions without a device key).
export async function refreshSession(session, fetchImpl = fetch) {
  if (session.refreshToken && session.devicePrivateKey) {
    try {
      return await boundExchange(session, fetchImpl);
    } catch { /* fall through to unbound refresh */ }
  }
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
          ...withDeviceShape(session),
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
  const s = withDeviceShape(session);
  const h = {
    'Content-Type': 'application/json',
    Authorization: `Cloud-IDE-JWT ${s.accessToken}`,
    'X-Cloudide-Token': s.accessToken,
    'X-Ide-Token': s.accessToken,
    'X-App-Id': CONSTANTS.appId,
    'X-App-Version': CONSTANTS.ideVersion,
    'X-Ide-Version': CONSTANTS.ideVersion,
    'X-Ide-Version-Code': CONSTANTS.ideVersionCode,
    'X-App-Version-Code': CONSTANTS.ideVersionCode,
    'X-Ide-Version-Type': 'stable',
    'X-Device-Type': 'windows',
    'X-OS-Version': 'Windows 10',
    'X-Device-Brand': CONSTANTS.deviceBrand,
    'X-Request-Id': randomUUID(),
    'X-Device-Cpu': 'AMD',
    'X-System-Type': 'Windows',
  };
  if (s.uid) h['X-Uid'] = String(s.uid);
  if (s.machineId) h['X-Machine-Id'] = s.machineId;
  if (s.deviceId) h['X-Device-Id'] = s.deviceId;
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
      if (uid) return { uid: String(uid), nickname: res.Nickname || res.nickname || res.ScreenName || '', enterpriseId: String(res.EnterpriseID || res.enterpriseId || '') };
    } catch { /* try next host */ }
  }
  return { uid: '', nickname: '', enterpriseId: '' };
}

// --- Model discovery + routing ------------------------------------------------
// One batch call asks for every function; on failure/empty we fall back to
// per-function get_detail_param. Each usable model gets a route
// { function, devModel, maxTokens, contextWindow } cached at module level
// for prepareChatBody / buildPreparedRequest / function-retry decisions.

let modelRoutes = new Map();
let lastModelsAttemptAt = 0;

export function routeForModel(modelId) {
  return modelRoutes.get(String(modelId || '')) || null;
}
export function clearModelRoutes() {
  modelRoutes = new Map();
  lastModelsAttemptAt = 0;
}

// Best-effort route warm-up (e.g. first chat after plugin restart, before
// list_models ran). Throttled so a failing upstream is not hammered.
export async function ensureModelRoutes(session, fetchImpl = fetch) {
  if (modelRoutes.size) return;
  if (Date.now() - lastModelsAttemptAt < 60_000) return;
  lastModelsAttemptAt = Date.now();
  try { await fetchModels(session, fetchImpl); } catch { /* routes stay default */ }
}

// Trae's context-window field shape is undocumented and varies by model;
// try every plausible path and never report undefined — the host treats a
// missing window as a small default and truncates history on model switch.
export function pickContextWindow(cfg) {
  const cwt = cfg?.context_window_tokens;
  const candidates = [
    cwt?.dev, cwt?.default, cwt?.max, cwt?.value, cwt,
    cfg?.context_window, cfg?.max_context_tokens, cfg?.context_length,
    cfg?.max_input_tokens, cfg?.display_config?.context_window,
    cfg?.display_config?.context_window_tokens,
  ];
  for (const c of candidates) {
    const n = Number(c);
    if (Number.isFinite(n) && n >= 4096) return n;
  }
  return 200000;
}

function pickMaxTokens(cfg) {
  const candidates = [
    cfg?.max_tokens, cfg?.max_output_tokens, cfg?.max_completion_tokens,
    cfg?.output_token_limit, cfg?.display_config?.max_tokens,
    cfg?.__dev?.max_tokens, cfg?.limit?.max_tokens,
  ];
  for (const c of candidates) {
    const n = Number(c);
    if (Number.isFinite(n) && n > 0) return Math.floor(n);
  }
  return undefined;
}

function parseModelConfig(cfg, fn) {
  const id = cfg?.config_name;
  if (!id) return null;
  if (cfg.config_switch === false) return null;
  if (cfg.is_invisible_to_user === true) return null;
  const display = cfg.display_config?.display_name || '';
  if (!display) return null;
  if (DEAD_MODELS.has(String(id).toLowerCase())) return null;
  const devModel = cfg.__dev?.model_name || cfg.__dev?.modelName || '';
  return {
    id: String(id),
    display,
    route: {
      function: fn || 'solo_work_lite',
      ...(devModel ? { devModel: String(devModel) } : {}),
      ...(pickMaxTokens(cfg) ? { maxTokens: pickMaxTokens(cfg) } : {}),
      contextWindow: pickContextWindow(cfg),
    },
  };
}

// Tolerant reader for the batch response: accepts a flat config_info_list
// (function tagged per item), a map function -> list/{config_info_list}, or
// an array of { function, config_info_list } entries.
function collectFunctionLists(json) {
  const out = [];
  if (!json || typeof json !== 'object') return out;
  const push = (fn, list) => { if (Array.isArray(list) && list.length) out.push([fn || '', list]); };
  push('', json.config_info_list);
  for (const c of [json.data, json.result, json.results, json.function_configs, json.configs]) {
    if (Array.isArray(c)) {
      for (const item of c) {
        if (item && typeof item === 'object') {
          push(item.function || item.function_name || item.name,
            item.config_info_list || item.configs || item.list || item.models);
        }
      }
    } else if (c && typeof c === 'object') {
      for (const [k, v] of Object.entries(c)) {
        if (Array.isArray(v)) push(k, v);
        else if (v && typeof v === 'object') push(k, v.config_info_list || v.configs || v.list);
      }
    }
  }
  return out;
}

export async function fetchModels(session, fetchImpl = fetch, base = CONSTANTS.agentHost) {
  lastModelsAttemptAt = Date.now();
  let entries = [];
  try {
    const r = await postJson(base + CONSTANTS.batchModelsPath, {
      functions: MODEL_FUNCTIONS, function_list: MODEL_FUNCTIONS,
      config_names: null, need_prompt: false, current_config_info: null,
      poly_prompt: true, mode_type: null, agent_type: null,
    }, soloHeaders(session, false), fetchImpl);
    if (r.ok) entries = collectFunctionLists(r.json);
  } catch { entries = []; }

  if (!entries.length) {
    const results = await Promise.allSettled(MODEL_FUNCTIONS.map(async (fn) => {
      const r = await postJson(base + CONSTANTS.modelsPath, {
        function: fn, config_names: null, need_prompt: false,
        current_config_info: null, poly_prompt: true, mode_type: null, agent_type: null,
      }, soloHeaders(session, false), fetchImpl);
      if (!r.ok) throw new Error(`model list HTTP ${r.status}: ${r.text.slice(0, 200)}`);
      return [fn, r.json?.config_info_list || []];
    }));
    entries = results
      .filter((x) => x.status === 'fulfilled')
      .map((x) => x.value)
      .filter(([, list]) => list.length);
    if (!entries.length) {
      const failed = results.find((x) => x.status === 'rejected');
      throw new Error(failed
        ? String(failed.reason?.message || failed.reason)
        : 'Trae returned no usable models; sign in again or check the account');
    }
  }

  const order = (fn) => {
    const i = MODEL_FUNCTIONS.indexOf(fn);
    return i < 0 ? MODEL_FUNCTIONS.length : i;
  };
  entries.sort((a, b) => order(a[0]) - order(b[0]));

  // Dedupe by model id: earlier function wins, except a later entry with a
  // __dev model_name replaces an earlier one that lacks it.
  const byId = new Map();
  for (const [fn, list] of entries) {
    for (const cfg of list) {
      const parsed = parseModelConfig(cfg, fn || cfg?.function || cfg?.function_name || '');
      if (!parsed) continue;
      const existing = byId.get(parsed.id);
      if (!existing) byId.set(parsed.id, parsed);
      else if (!existing.route.devModel && parsed.route.devModel) byId.set(parsed.id, parsed);
    }
  }
  if (!byId.size) throw new Error('Trae returned no usable models; sign in again or check the account');
  modelRoutes = new Map([...byId.values()].map((m) => [m.id, m.route]));
  return [...byId.values()].map((m) => ({
    id: m.id,
    display_name: `${m.display} (Trae)`,
    context_window: m.route.contextWindow,
    supports_thinking: true,
    supports_function_tools: true,
  }));
}

// --- Responses API -> Chat normalization -----------------------------------
// Codex talks to the gateway over /v1/responses. With provider.fetch the
// host may hand the plugin the raw Responses body (instructions + input[],
// no messages[]); without conversion the upstream would receive an empty
// conversation. Normalize both shapes to chat messages before translating.

function contentPartToChat(part) {
  if (!part || typeof part !== 'object') return null;
  const t = String(part.type || '');
  if (t === 'text' || t === 'input_text' || t === 'output_text') {
    return { type: 'text', text: String(part.text ?? '') };
  }
  if (t === 'image_url') return part;
  if (t === 'input_image') {
    const url = typeof part.image_url === 'string' ? part.image_url : part.image_url?.url;
    return url ? { type: 'image_url', image_url: { url } } : null;
  }
  return part; // unknown parts pass through untouched
}

function contentToChat(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map(contentPartToChat).filter(Boolean);
  return content ?? '';
}

export function responsesToChatMessages(obj) {
  const messages = [];
  const instructions = typeof obj.instructions === 'string' ? obj.instructions
    : typeof obj.system === 'string' ? obj.system
    : Array.isArray(obj.system)
      ? obj.system.map((b) => (typeof b === 'string' ? b : b?.text || '')).filter(Boolean).join('\n')
      : '';
  if (instructions) messages.push({ role: 'system', content: instructions });

  const input = obj.input;
  if (typeof input === 'string') {
    if (input) messages.push({ role: 'user', content: input });
    return messages;
  }
  if (!Array.isArray(input)) return messages;
  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    const type = String(item.type || '');
    if (type === 'function_call') {
      messages.push({
        role: 'assistant',
        content: '',
        tool_calls: [{
          id: item.call_id || item.id || '',
          type: 'function',
          function: {
            name: item.name || '',
            arguments: typeof item.arguments === 'string'
              ? item.arguments : JSON.stringify(item.arguments ?? {}),
          },
        }],
      });
    } else if (type === 'function_call_output') {
      const out = item.output;
      messages.push({
        role: 'tool',
        tool_call_id: item.call_id || '',
        content: typeof out === 'string' ? out
          : Array.isArray(out)
            ? out.map((p) => (typeof p === 'string' ? p : p?.text || '')).join('')
            : JSON.stringify(out ?? ''),
      });
    } else if (type === 'message' || item.role) {
      messages.push({ role: item.role || 'user', content: contentToChat(item.content) });
    }
    // reasoning / item_reference / built-in tool calls: no chat equivalent, skip.
  }
  return messages;
}

function responsesToolsToChat(tools) {
  if (!Array.isArray(tools)) return undefined;
  return tools.map((t) => {
    if (!t || typeof t !== 'object') return t;
    if (t.function) return t; // already chat shape
    if (t.type === 'function' && t.name) {
      return {
        type: 'function',
        function: {
          name: t.name,
          ...(t.description ? { description: t.description } : {}),
          parameters: t.parameters || { type: 'object', properties: {} },
          ...(t.strict !== undefined ? { strict: t.strict } : {}),
        },
      };
    }
    return t;
  });
}

function contentText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((p) => (typeof p === 'string' ? p : p?.text || '')).join('');
  }
  return '';
}

// Stable per-conversation id: hash of the first user text + uid, salted with
// a hash of the machine id (so the raw machine id never appears in it).
export function deriveSessionId(session, firstUserText = '') {
  const salt = createHash('sha256').update(String(session?.machineId || '')).digest('hex');
  const h = createHash('sha256')
    .update(`${salt}\n${session?.uid || ''}\n${firstUserText || ''}`)
    .digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

// OpenAI chat (or Responses) body -> Trae llm_utils_chat body.
// `session` (optional) supplies uid/machineId for the conversation id.
export function prepareChatBody(src, session) {
  const obj = JSON.parse(JSON.stringify(src || {}));
  const isResponses = !Array.isArray(obj.messages)
    && (obj.input !== undefined || obj.instructions !== undefined);
  const rawMessages = isResponses ? responsesToChatMessages(obj)
    : Array.isArray(obj.messages) ? obj.messages : [];
  const knownToolIds = new Set();
  for (const m of rawMessages) {
    if (m?.role === 'assistant' && Array.isArray(m.tool_calls)) {
      for (const tc of m.tool_calls) if (tc?.id) knownToolIds.add(tc.id);
    }
  }
  let messages = rawMessages
    .filter((m) => m && typeof m === 'object')
    .map((m) => {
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
      else if (Array.isArray(msg.content)) msg.content = msg.content.map(contentPartToChat).filter(Boolean);
      else if (msg.content == null) msg.content = [];
      if (msg.role === 'tool') {
        const text = contentText(msg.content);
        const hasNonText = Array.isArray(msg.content) && msg.content.some((p) => p?.type !== 'text');
        if (msg.tool_call_id && !knownToolIds.has(msg.tool_call_id)) {
          // Orphan tool result (its call was trimmed from history): keep the
          // information as a user message instead of dropping it.
          return { role: 'user', content: [{ type: 'text', text: `[Tool output]\n${text || '(no output)'}` }] };
        }
        if (!text.trim() && !hasNonText) {
          msg.content = [{ type: 'text', text: '(no output)' }];
        }
      }
      return msg;
    });

  // Merge consecutive same-role messages (tool results and tool-calling
  // assistant turns keep their own slots).
  const merged = [];
  for (const m of messages) {
    const prev = merged[merged.length - 1];
    if (prev && prev.role === m.role && m.role !== 'tool' && !prev.tool_calls && !m.tool_calls) {
      const prevParts = Array.isArray(prev.content) ? prev.content : [{ type: 'text', text: contentText(prev.content) }];
      const parts = Array.isArray(m.content) ? m.content : [{ type: 'text', text: contentText(m.content) }];
      prev.content = [...prevParts, ...parts];
    } else {
      merged.push({ ...m });
    }
  }
  messages = merged;

  let tools = Array.isArray(obj.tools) ? responsesToolsToChat(obj.tools) : undefined;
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
  const route = routeForModel(model);
  const requestedMax = typeof obj.max_tokens === 'number' ? obj.max_tokens
    : typeof obj.max_output_tokens === 'number' ? obj.max_output_tokens
    : typeof obj.max_completion_tokens === 'number' ? obj.max_completion_tokens
    : undefined;
  const maxTokens = requestedMax !== undefined
    ? (route?.maxTokens ? Math.min(requestedMax, route.maxTokens) : requestedMax)
    : (route?.maxTokens || 8192);
  const firstUser = messages.find((m) => m.role === 'user');
  const sessionId = deriveSessionId(session, firstUser ? contentText(firstUser.content) : '');
  const out = {
    messages,
    function: route?.function || 'solo_work_lite',
    stream: true,
    config_name: model,
    model,
    ...(route?.devModel ? { model_name: route.devModel } : {}),
    max_tokens: maxTokens,
    session_id: sessionId,
    conversation_id: sessionId,
    request_id: randomUUID(),
  };
  if (tools) out.tools = tools;
  if (toolChoice !== undefined) out.tool_choice = toolChoice;
  for (const k of ['temperature', 'top_p', 'presence_penalty', 'frequency_penalty', 'seed', 'n']) {
    if (typeof obj[k] === 'number') out[k] = obj[k];
  }
  const effort = typeof obj.reasoning_effort === 'string' ? obj.reasoning_effort
    : typeof obj.reasoning?.effort === 'string' ? obj.reasoning.effort : '';
  if (effort && !['auto', 'none', 'off'].includes(effort.toLowerCase())) {
    out.reasoning_effort = effort;
  }
  if (typeof obj.stop === 'string' || Array.isArray(obj.stop)) out.stop = obj.stop;
  return out;
}

// --- Upstream error mapping ---------------------------------------------------
// 4011/access_rejected: upstream rejecting this client (not a rate limit)
//   -> 502 with an explicit explanation, so hosts do not back off as 429.
// 1001 / HTTP 401: login expired -> 401, sign in again.
// 4001/4023/1005: wrong function route -> caller retries another function.
// 429: rate limited, never retried.

export async function checkRejectedBalance(mapped, session, fetchImpl) {
  if (!['4011', 'access_rejected'].includes(String(mapped.code).toLowerCase())) return mapped;
  const [quota] = await fetchQuotaWindows(session, (url, init) =>
    fetchImpl(url, { ...init, signal: AbortSignal.timeout(3000) }));
  if (quota?.remaining === 0) {
    return { ...mapped, status: 402,
      message: `Trae 账户余额不足，剩余额度为 0。请充值或等待额度恢复后重试（${mapped.code}）。` };
  }
  return mapped;
}

export function mapUpstreamError(code, httpStatus = 0, upstreamMessage = '') {
  const c = String(code ?? '');
  const detail = upstreamMessage ? `（上游信息：${String(upstreamMessage).slice(0, 200)}）` : '';
  if (c === '4011' || c.toLowerCase() === 'access_rejected') {
    return { status: 403, retryFunction: false, code: c,
      message: `Trae 拒绝请求（${c}），请检查账户余额和模型访问权限。${detail}` };
  }
  if (c === '1001' || httpStatus === 401) {
    return {
      status: 401, retryFunction: false, code: c,
      message: `Trae 登录已失效（${c || httpStatus}），请在插件里重新 Browser Sign-in。${detail}`,
    };
  }
  if (c === '4001' || c === '4023' || c === '1005') {
    return {
      status: 502, retryFunction: true, code: c,
      message: `Trae 上游拒绝当前 function 路由（${c}），切换 function 重试后仍失败。${detail}`,
    };
  }
  if (httpStatus === 429 || c === '429') {
    return {
      status: 429, retryFunction: false, code: c,
      message: `Trae 上游限流（429），请稍后再试。${detail}`,
    };
  }
  return {
    status: httpStatus >= 400 ? httpStatus : 502, retryFunction: false, code: c,
    message: `Trae 上游错误${c ? ` ${c}` : ''}${upstreamMessage ? `：${String(upstreamMessage).slice(0, 200)}` : ''}`,
  };
}

function extractErrorFields(parsed) {
  if (!parsed || typeof parsed !== 'object') return { code: '', message: '' };
  const biz = upstreamBizError(parsed);
  const code = parsed.biz_code ?? parsed.code ?? parsed.error_code
    ?? parsed.error?.code ?? biz?.code ?? '';
  const message = parsed.message || parsed.msg || parsed.error?.message
    || (typeof parsed.error === 'string' ? parsed.error : '') || biz?.message || '';
  return { code: String(code ?? ''), message: String(message || '') };
}

function extractErrorFromText(text) {
  try {
    return extractErrorFields(JSON.parse(text));
  } catch {
    if (/access_rejected|\b4011\b/.test(text || '')) return { code: '4011', message: '' };
    return { code: '', message: '' };
  }
}

function errorJsonResponse(status, message) {
  return new Response(JSON.stringify({
    error: { message, type: 'upstream_error', code: String(status) },
  }), { status, headers: { 'Content-Type': 'application/json' } });
}

// Inspect the first buffered SSE event. Returns { code, message } if it is
// an error event, else null. Streaming must not start before this check so
// a wrong-function error can still be retried on another function.
function detectFirstEventError(buffered, streamDone) {
  const text = buffered.replace(/\r\n/g, '\n');
  const boundary = text.indexOf('\n\n');
  const block = boundary >= 0 ? text.slice(0, boundary) : text;
  let event = '';
  const dataLines = [];
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
  }
  if (!dataLines.length) {
    if (streamDone && block.trim().startsWith('{')) {
      const fields = extractErrorFromText(block.trim());
      if (fields.code && fields.code !== '0') return fields;
    }
    return null;
  }
  const data = dataLines.join('\n');
  if (data === '[DONE]') return null;
  let parsed = null;
  try { parsed = JSON.parse(data); } catch { return null; }
  if (!parsed || typeof parsed !== 'object') return null;
  if (event === 'error' || parsed.error) return extractErrorFields(parsed);
  const codeNum = Number(parsed.biz_code ?? parsed.code);
  if (codeNum && codeNum !== 0 && !parsed.response && !parsed.content && !parsed.delta) {
    return extractErrorFields(parsed);
  }
  return null;
}

// Chat request with first-event error inspection and function-route retry
// (at most 3 functions). Returns a web Response: OpenAI SSE on success, a
// mapped JSON error otherwise.
export async function openChatStream({ session, body, model, fetchImpl = fetch, signal }) {
  const firstFn = body.function || 'solo_work_lite';
  const candidates = [firstFn, ...MODEL_FUNCTIONS.filter((f) => f !== firstFn)].slice(0, 3);
  let lastMapped = null;
  for (let i = 0; i < candidates.length; i++) {
    const attemptBody = { ...body, function: candidates[i], request_id: randomUUID() };
    let res;
    try {
      res = await fetchImpl(CONSTANTS.agentHost + CONSTANTS.chatPath, {
        method: 'POST',
        headers: soloHeaders(session, true),
        body: JSON.stringify(attemptBody),
        signal,
        redirect: 'error',
      });
    } catch (err) {
      if (signal?.aborted) throw err;
      return errorJsonResponse(502, `Trae upstream request failed: ${String(err?.message || err).slice(0, 300)}`);
    }
    if (!res.ok || !res.body) {
      const text = res.body ? await res.text().catch(() => '') : '';
      const fields = extractErrorFromText(text);
      const mapped = await checkRejectedBalance(mapUpstreamError(fields.code, res.status, fields.message || text.slice(0, 200)), session, fetchImpl);
      lastMapped = mapped;
      if (mapped.retryFunction && i < candidates.length - 1) continue;
      return errorJsonResponse(mapped.status, mapped.message);
    }
    // Buffer until the first complete SSE event (or a sane cap) so an error
    // event can still trigger a function retry before anything is streamed.
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffered = '';
    let streamDone = false;
    while (!streamDone && !buffered.replace(/\r\n/g, '\n').includes('\n\n') && buffered.length < 65536) {
      const chunk = await reader.read();
      if (chunk.done) { streamDone = true; break; }
      buffered += decoder.decode(chunk.value, { stream: true });
    }
    const firstError = detectFirstEventError(buffered, streamDone);
    if (firstError) {
      try { await reader.cancel(); } catch { /* already closed */ }
      const mapped = await checkRejectedBalance(mapUpstreamError(firstError.code, 0, firstError.message), session, fetchImpl);
      lastMapped = mapped;
      if (mapped.retryFunction && i < candidates.length - 1) continue;
      return errorJsonResponse(mapped.status, mapped.message);
    }
    const converter = createSseConverter(model);
    const stream = new ReadableStream({
      async start(controller) {
        const encoder = new TextEncoder();
        try {
          for (const chunk of converter.push(buffered)) controller.enqueue(encoder.encode(chunk));
          if (!streamDone) {
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              for (const chunk of converter.push(decoder.decode(value, { stream: true }))) {
                controller.enqueue(encoder.encode(chunk));
              }
            }
          }
          for (const chunk of converter.finish()) controller.enqueue(encoder.encode(chunk));
        } catch (err) {
          controller.error(err);
          return;
        }
        controller.close();
      },
      cancel() { reader.cancel().catch(() => {}); },
    });
    return new Response(stream, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
    });
  }
  return errorJsonResponse(lastMapped?.status || 502, lastMapped?.message || 'Trae upstream error');
}

// Trae SSE (event:output/done/error/token_usage, plus unnamed/content/delta
// fallbacks) -> OpenAI chat SSE chunks.
export function createSseConverter(model) {
  const id = `chatcmpl-${randomBytes(8).toString('hex')}`;
  const created = Math.floor(Date.now() / 1000);
  let buffer = '';
  let event = '';
  let dataLines = [];
  let sentRole = false;
  let hasOutput = false;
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

  function handleOutput(parsed) {
    const out = [];
    if (!sentRole) { out.push(chunk({ role: 'assistant', content: '' })); sentRole = true; }
    const deltaObj = parsed.delta && typeof parsed.delta === 'object' ? parsed.delta : {};
    const choiceDelta = parsed.choices?.[0]?.delta || {};
    const text = [parsed.response, parsed.content, parsed.message,
      typeof parsed.delta === 'string' ? parsed.delta : deltaObj.content,
      choiceDelta.content, parsed.text]
      .find((v) => typeof v === 'string' && v);
    const reasoning = [parsed.reasoning_content, parsed.reasoning,
      deltaObj.reasoning_content, deltaObj.reasoning,
      choiceDelta.reasoning_content, choiceDelta.reasoning]
      .find((v) => typeof v === 'string' && v);
    const delta = {};
    if (text) delta.content = text;
    if (reasoning) delta.reasoning_content = reasoning;
    const toolCalls = Array.isArray(parsed.tool_calls) && parsed.tool_calls.length
      ? parsed.tool_calls
      : Array.isArray(deltaObj.tool_calls) && deltaObj.tool_calls.length
        ? deltaObj.tool_calls
        : Array.isArray(choiceDelta.tool_calls) && choiceDelta.tool_calls.length
          ? choiceDelta.tool_calls : null;
    if (toolCalls) {
      delta.tool_calls = toolCalls.map((tc, i) => ({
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
    if (Object.keys(delta).length) {
      hasOutput = true;
      out.push(chunk(delta));
    }
    return out;
  }

  function handleUsage(parsed) {
    usage = {
      prompt_tokens: Number(parsed.prompt_tokens) || 0,
      completion_tokens: Number(parsed.completion_tokens) || 0,
      total_tokens: Number(parsed.total_tokens) || (Number(parsed.prompt_tokens) || 0) + (Number(parsed.completion_tokens) || 0),
    };
    const reasoning = parsed.completion_tokens_details?.reasoning_tokens ?? parsed.reasoning_tokens;
    if (Number.isSafeInteger(reasoning) && reasoning >= 0) {
      usage.completion_tokens_details = { reasoning_tokens: reasoning };
    }
    const cached = parsed.cached_tokens ?? parsed.prompt_tokens_details?.cached_tokens
      ?? parsed.cache_read_input_tokens ?? parsed.prompt_cache_hit_tokens;
    if (Number.isSafeInteger(cached) && cached >= 0) {
      usage.prompt_tokens_details = { cached_tokens: cached };
    }
    if (Number.isSafeInteger(parsed.cache_creation_input_tokens) && parsed.cache_creation_input_tokens >= 0) {
      usage.cache_creation_input_tokens = parsed.cache_creation_input_tokens;
    }
  }

  function handleEvent(ev, data) {
    if (data === '[DONE]') return [];
    let parsed = null;
    try { parsed = JSON.parse(data); } catch { return []; }
    if (!parsed || typeof parsed !== 'object') return [];
    if (ev === 'queue') return []; // queue/position notices carry no content
    if (ev === 'token_usage' || ev === 'usage') { handleUsage(parsed); return []; }
    if (ev === 'done' || ev === 'finish') {
      finishReason = parsed.finish_reason || finishReason || 'stop';
      if (parsed.usage) handleUsage(parsed.usage);
      return [];
    }
    if (ev === 'error' || parsed.error) {
      error = extractErrorFields(parsed);
      return [];
    }
    // 'output' plus unnamed / content / message / delta events.
    return handleOutput(parsed);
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
      const out = buffer ? this.push('\n') : [];
      if (event || dataLines.length) out.push(...handleEvent(event, dataLines.join('\n')));
      if (!error && !hasOutput) {
        error = { code: 'empty_stream', message: 'Trae returned no generated content' };
      }
      if (error) {
        const known = ['4011', 'access_rejected', '1001', '4001', '4023', '1005']
          .includes(String(error.code).toLowerCase());
        const message = known
          ? mapUpstreamError(error.code, 0, error.message).message
          : `Trae error ${error.code}: ${error.message || 'Trae upstream error'}`;
        out.push(`data: ${JSON.stringify({ error: { message, type: 'upstream_error', code: String(error.code) } })}\n\n`);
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
  const s = withDeviceShape(session);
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
  if (s.deviceId) h['X-Device-Id'] = s.deviceId;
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
  try {
    const r = await ugPost(session, CONSTANTS.entUsagePath, {}, fetchImpl);
    if (r.status !== 200 || Number(r.json?.code ?? 0) !== 0) throw new Error('quota unavailable');
    const data = r.json?.data || r.json?.Result || r.json || {};
    const quota = data.quota || data;
    const total = Number(quota.total ?? quota.limit ?? quota.fast_request_total ?? quota.total_quota);
    const used = Number(quota.used ?? quota.fast_request_used);
    const raw = quota.remaining ?? quota.balance ?? quota.credits ?? quota.total_balance;
    const remaining = typeof raw === 'number' || (typeof raw === 'string' && raw.trim()) ? Number(raw) : NaN;
    if (Number.isFinite(remaining)) {
      windows.push({
        quota_id: 'trae-credits', label: 'Trae 积分/额度', unit: 'credits',
        kind: 'balance', balance: remaining, remaining,
        ...(Number.isFinite(total) && total > 0 ? { limit: total } : {}),
        ...(Number.isFinite(used) ? { used } : {}),
      });
    }
  } catch { /* quota is best-effort */ }
  if (!windows.length) {
    windows.push({ quota_id: 'trae-credits', label: 'Trae 积分/额度', unit: 'credits', error: 'quota unavailable' });
  }
  return windows;
}

// provider.prepare_request (WorkBuddy pattern): host-owned HTTP path used by
// probe/测速 and fast-path inference. Host sends the chat body itself; we
// only supply URL, auth headers and static body_patch fields Trae requires.
// Note the session_id here is derived without message text (prepare has no
// body), so it differs from the provider.fetch conversation id.
export function buildPreparedRequest(session, modelId) {
  const s = withDeviceShape(session);
  const model = String(modelId || '').trim() || CONSTANTS.defaultModel;
  const route = routeForModel(model);
  const sessionId = deriveSessionId(s, '');
  return {
    url: CONSTANTS.agentHost + CONSTANTS.chatPath,
    headers: soloHeaders(s, true),
    body_patch: {
      function: route?.function || 'solo_work_lite',
      config_name: model,
      ...(route?.devModel ? { model_name: route.devModel } : {}),
      session_id: sessionId,
      conversation_id: sessionId,
      request_id: randomUUID(),
      max_tokens: route?.maxTokens || 8192,
    },
    cache_ttl_secs: 0,
    uses_refresh_credential: true,
  };
}
