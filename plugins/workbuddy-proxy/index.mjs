import { authorizedFetch } from './network.mjs';
import { readFileSync, writeFileSync, existsSync, statSync, unlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { beginBrowserAuth, completeBrowserAuth, refreshBrowserAuth } from './browser-auth.mjs';
import {
  clientProfile, cliUserAgent, authUserAgent, electronUserAgent,
  stainlessHeaders, requestUuidV7, requestTraceHeaders,
} from './client-fingerprint.mjs';
import {
  conversationDeviceRiskHeaders, egressDeviceRiskHeaders,
} from './turing.mjs';

const DATA_DIR = process.env.MIXIN_PLUGIN_DATA_DIR || '.';
const STATE_PATH = join(DATA_DIR, 'workbuddy-state.json');
// Bound the extra latency of the first inference call. A failed attempt should
// not cause every subsequent request to poll billing during an outage.
const PREPARE_CHECKIN_MS = 1500;
const CHECKIN_BACKOFF_MS = 5 * 60 * 1000;
// Longer than both billing calls combined, for recovery after a sidecar crash.
const CHECKIN_LOCK_MS = 30 * 1000;
const beijingDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' });

const DEFAULT_ENDPOINTS = {
  cn: 'https://copilot.tencent.com/v2',
  intl: 'https://www.workbuddy.ai/v2',
};

function loadState(path = STATE_PATH) {
  try {
    if (existsSync(path)) {
      const state = JSON.parse(readFileSync(path, 'utf8'));
      if (state && typeof state === 'object' && !Array.isArray(state)) return state;
    }
  } catch {}
  return { last_models_count: null, last_checked_at: null };
}

function saveState(state, path = STATE_PATH) {
  try {
    writeFileSync(path, JSON.stringify(state, null, 2), { mode: 0o600 });
  } catch {}
}

function resolveBaseUrl(mixin, creds) {
  const override = String(mixin.option('base_url_override') || '').trim().replace(/\/+$/, '');
  // Browser OAuth is for WorkBuddy's official endpoints only.
  if (override && creds?.mode !== 'browser_oauth') {
    // The override carries the same Authorization header as the real endpoint,
    // so it may never be plain HTTP.
    if (!/^https:\/\//i.test(override)) {
      throw new Error('Custom Base URL must start with https:// — credentials are sent to it.');
    }
    return override;
  }
  const host = String(creds?.mode === 'browser_oauth' ? creds.domain : mixin.option('enterprise_host') || creds?.domain || '').trim().toLowerCase();
  if (creds?.mode !== 'api_key' && /^(?!tencent\.sso\.)([a-z0-9-]+\.sso\.copilot\.tencent\.com|[a-z0-9-]+\.copilot\.qq\.com|[a-z0-9-]+\.sso\.codebuddy\.cn)$/.test(host)) {
    return `https://${host}/v2`;
  }
  return mixin.option('region') === 'intl' ? DEFAULT_ENDPOINTS.intl : DEFAULT_ENDPOINTS.cn;
}

function desktopAuthPath(region) {
  const filename = region === 'intl' ? 'workbuddy-desktop-ai.info' : 'workbuddy-desktop.info';
  const home = homedir();
  if (process.platform === 'darwin') {
    return join(home, 'Library', 'Application Support', 'CodeBuddyExtension', 'Data', 'Public', 'auth', filename);
  }
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA || join(home, 'AppData', 'Local');
    return join(local, 'CodeBuddyExtension', 'Data', 'Public', 'auth', filename);
  }
  const xdg = process.env.XDG_DATA_HOME || join(home, '.local', 'share');
  return join(xdg, 'CodeBuddyExtension', 'Data', 'Public', 'auth', filename);
}

function readDesktopAuth(region) {
  const file = desktopAuthPath(region);
  if (!existsSync(file)) return null;
  const raw = readFileSync(file, 'utf8').trim();
  if (!raw.startsWith('{')) {
    throw new Error('WorkBuddy Desktop encrypts its sign-in. Use Browser Sign-in to connect the account.');
  }
  const parsed = JSON.parse(raw);
  const accessToken = parsed.auth?.accessToken || parsed.accessToken || parsed.access_token || parsed.token;
  if (!accessToken) return null;
  if (typeof accessToken !== 'string') {
    throw new Error('WorkBuddy Desktop encrypts its sign-in. Use Browser Sign-in to connect the account.');
  }
  const expiresAt = Number(parsed.auth?.expiresAt || parsed.expiresAt);
  if (expiresAt > 0 && expiresAt <= Date.now()) {
    throw new Error('The local WorkBuddy session has expired. Sign in to WorkBuddy Desktop again or use Browser Sign-in.');
  }
  return {
    mode: 'desktop_oauth',
    token: String(accessToken),
    userId: parsed.account?.uid || parsed.uid || parsed.userId || parsed.user_id || null,
    enterpriseId: parsed.account?.enterpriseId || parsed.enterpriseId || parsed.enterprise_id || null,
    domain: parsed.auth?.domain || null,
    deviceToken: parsed.deviceToken || parsed.device_token || parsed.auth?.deviceToken || parsed.auth?.device_token || null,
  };
}

const ACCOUNT_AUTH = ['oauth', 'desktop_oauth', 'browser_oauth'];

function resolveCredentials(mixin, { accountOnly = false } = {}) {
  const secret = (key) => {
    const value = mixin.credentials.get(key);
    return value == null ? '' : String(value);
  };
  const apiKey = accountOnly ? '' : secret('api_key').trim();
  if (apiKey) {
    const tail = apiKey.slice(-8);
    const userId = String(mixin.option('user_id') || '').trim() || `anonymous_${tail}`;
    return {
      mode: 'api_key',
      apiKey,
      userId,
      enterpriseId: String(mixin.option('enterprise_id') || '').trim() || null,
    };
  }
  const region = mixin.option('region') === 'intl' ? 'intl' : 'cn';
  const stored = secret(`browser_session_${region}`);
  if (stored) {
    const session = JSON.parse(stored);
    if (session.expiresAt > 0 && session.expiresAt <= Date.now()) {
      throw Object.assign(new Error('The WorkBuddy browser session has expired. Use Browser Sign-in to renew it.'), { credentialExpired: true });
    }
    return {
      mode: 'browser_oauth', token: session.accessToken, userId: session.userId,
      enterpriseId: session.enterpriseId, domain: session.domain, expiresAt: session.expiresAt,
      deviceToken: session.deviceToken || session.device_token || null,
    };
  }
  const manual = secret('access_token').trim();
  // A named OAuth profile can carry its own user ID, while old raw token
  // settings still use the installation's user_id setting.
  const account = manual.startsWith('{') ? JSON.parse(manual) : { accessToken: manual };
  const accessToken = typeof account?.accessToken === 'string' ? account.accessToken.trim().replace(/^Bearer\s+/i, '') : '';
  if (accessToken) {
    return {
      mode: 'oauth',
      token: accessToken,
      userId: String(account.userId || mixin.option('user_id') || '').trim() || null,
      enterpriseId: String(mixin.option('enterprise_id') || '').trim() || null,
      deviceToken: account.deviceToken || account.device_token || null,
    };
  }
  if (mixin.option('use_desktop_auth')) {
    const desktop = readDesktopAuth(mixin.option('region'));
    if (desktop) return desktop;
    throw new Error('WorkBuddy Desktop is not signed in. Use Browser Sign-in or sign in to WorkBuddy Desktop.');
  }
  return { mode: 'unconfigured' };
}

async function buildHeaders(creds, mixin, { chat = false, model = '' } = {}) {
  const region = mixin.option('region') === 'intl' ? 'intl' : 'cn';
  const profile = clientProfile(region);
  // Custom models use a different CLI path: the official client drops the
  // SDK markers, private-data policy and agent intent there. Keep the base
  // CLI identity headers because the plugin still routes these models through
  // the configured WorkBuddy endpoint.
  const customModel = typeof model === 'string' && /^custom(-local)?:/.test(model);
  const headers = {
    'User-Agent': cliUserAgent(profile),
    'X-Product': 'SaaS', 'X-IDE-Type': 'WorkBuddy',
    'X-IDE-Name': 'WorkBuddy', 'X-IDE-Version': profile.appVersion,
    'X-Requested-With': 'XMLHttpRequest', 'X-Agent-Purpose': 'conversation',
    ...(!customModel ? { 'X-Agent-Intent': 'craft' } : {}),
  };
  if (chat) {
    headers['X-Agent-Type'] = 'main';
    headers['X-Agent-Runtime'] = profile.runtime;
    if (!customModel) headers['X-Private-Data'] = 'true';
    if (!customModel) Object.assign(headers, stainlessHeaders(profile));
    const messageId = requestUuidV7();
    headers['X-Conversation-Message-ID'] = messageId;
    headers['X-Request-ID'] = messageId;
    headers['X-Conversation-Request-ID'] = requestUuidV7();
    Object.assign(headers, requestTraceHeaders());
  }
  if (creds.mode === 'api_key') {
    headers['Authorization'] = `Bearer ${creds.apiKey}`;
    headers['X-API-Key'] = creds.apiKey;
    headers['X-User-Id'] = creds.userId;
  } else if (ACCOUNT_AUTH.includes(creds.mode)) {
    headers['Authorization'] = `Bearer ${creds.token}`;
    headers['X-User-Id'] = creds.userId || '';
    headers['X-Domain'] = creds.domain || mixin.option('enterprise_host') || new URL(resolveBaseUrl(mixin)).host;
  }
  if (creds.enterpriseId) {
    headers['X-Enterprise-Id'] = creds.enterpriseId;
    headers['X-Tenant-Id'] = creds.enterpriseId;
  }
  Object.assign(headers, chat
    ? await conversationDeviceRiskHeaders(mixin, region, { existingToken: creds.deviceToken })
    : await egressDeviceRiskHeaders(mixin, region, '/v3/config', { existingToken: creds.deviceToken }));
  return headers;
}

function parseRemoteModels(json) {
  if (json?.code) return [];
  const cfg = json?.data || json;
  if (Array.isArray(cfg?.agents) && Array.isArray(cfg?.models)) {
    const cli = cfg.agents.find((agent) => agent.name === 'cli');
    if (cli && Array.isArray(cli.models)) {
      const ids = [...cli.models, ...cfg.models.filter((item) => item.id?.startsWith('custom:')).map((item) => item.id)];
      json = { models: [...new Set(ids)].map((id) => cfg.models.find((item) => item.id === id) || { id }) };
    }
  }
  const rawList =
    (Array.isArray(json?.data) && json.data) ||
    (Array.isArray(json?.models) && json.models) ||
    (Array.isArray(json?.data?.models) && json.data.models) ||
    [];
  const models = [];
  for (const item of rawList) {
    const id = String(item?.id || item?.model || item?.name || '').trim();
    if (!id) continue;
    // Mixin does not select an extended context tier on WorkBuddy requests.
    const contextWindow = [item?.context_window, item?.contextWindow?.defaultLength, item?.contextWindow, item?.maxInputTokens]
      .filter((value) => typeof value === 'number' || typeof value === 'string')
      .map(Number)
      .find((value) => Number.isSafeInteger(value) && value > 0);
    models.push({
      id,
      display_name: item?.display_name || item?.displayName || `${id} (WorkBuddy)`,
      context_window: contextWindow,
      max_output_tokens: Number(item?.max_output_tokens || item?.maxOutputTokens || 16384) || 16384,
      supports_thinking: Boolean(item?.reasoning ?? item?.supports_thinking ?? true),
      supports_image: Boolean(item?.supportsImages ?? item?.supports_image ?? item?.vision ?? false),
    });
  }
  return models;
}

async function fetchJson(url, headers, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await authorizedFetch("provider", url, { headers: { Accept: 'application/json', ...headers }, signal: controller.signal });
    const text = await resp.text();
    let body = null;
    try { body = JSON.parse(text); } catch {}
    return { ok: resp.ok, status: resp.status, body, text };
  } finally {
    clearTimeout(timer);
  }
}

async function handlePrepareRequest({ mixin, input, hostCheckin }) {
  const creds = resolveCredentials(mixin);
  if (creds.mode === 'unconfigured') {
    throw new Error('WorkBuddy is signed out. Use Browser Sign-in, enable local sign-in reuse, or set an API key.');
  }
  const baseUrl = resolveBaseUrl(mixin, creds);
  const url = `${baseUrl}/chat/completions`;
  const headers = await buildHeaders(creds, mixin, { chat: true, model: input?.model_id });
  if (!hostCheckin && mixin.option('auto_checkin') === true && input?.reason === 'request') {
    await checkIn(mixin, 'auto', PREPARE_CHECKIN_MS);
  }
  const browserTtl = creds.expiresAt ? Math.max(0, Math.floor((creds.expiresAt - Date.now()) / 1000) - 60) : 120;
  return {
    url,
    headers,
    // The host may rotate only the credential actually used for this request.
    uses_refresh_credential: creds.mode === 'browser_oauth',
    cache_ttl_secs: creds.mode === 'desktop_oauth' ? 0 : Math.min(120, browserTtl),
  };
}

async function handleListModels({ mixin }) {
  const creds = resolveCredentials(mixin);
  const baseUrl = resolveBaseUrl(mixin, creds);
  if (creds.mode === 'unconfigured') {
    throw new Error('WorkBuddy is signed out. Use Browser Sign-in, enable local sign-in reuse, or set an API key.');
  }
  const headers = await buildHeaders(creds, mixin);
  // A CLI-prefixed key only serves /v3/config; the plain model list needs an
  // OAuth or console key.
  const candidates =
    creds.mode === 'api_key' && !/^c[kt]_/.test(creds.apiKey) && !mixin.option('base_url_override')
      ? []
      : [`${baseUrl.replace(/\/v2$/, '')}/v3/config`, `${baseUrl}/models`];
  const failures = [];
  for (const candidate of candidates) {
    let res;
    try {
      res = await fetchJson(candidate, headers, 6000);
    } catch (error) {
      failures.push(`${new URL(candidate).pathname}: ${error.message}`);
      continue;
    }
    if (!res.ok) {
      failures.push(`${new URL(candidate).pathname}: HTTP ${res.status}${res.status === 401 || res.status === 403 ? ' (credentials rejected or expired)' : ''}`);
      continue;
    }
    const parsed = parseRemoteModels(res.body);
    if (parsed.length > 0) {
      const state = loadState();
      state.last_models_count = parsed.length;
      state.last_checked_at = new Date().toISOString();
      saveState(state);
      return { models: parsed };
    }
    failures.push(`${new URL(candidate).pathname}: no usable models in the response`);
  }
  throw new Error(
    `WorkBuddy model discovery failed${candidates.length ? ` (${failures.join('; ')})` : ': this credential type does not expose a model list'}.\n` +
      'Add the models manually under the provider, or use an OAuth token / CLI key.',
  );
}

async function meter(mixin, creds, path, signal) {
  const origin = resolveBaseUrl(mixin, creds).replace(/\/v2$/, '');
  const region = mixin.option('region') === 'intl' ? 'intl' : 'cn';
  const profile = clientProfile(region);
  const checkin = /\/billing\/meter\/(?:checkin-activity-status|daily-checkin)$/.test(path);
  const resource = /\/billing\/meter\/get-user-resource-(?:summary|paid-packages|free-packages)$/.test(path);
  // Billing uses the Electron shell's browser stack for check-in and the plain
  // app user agent elsewhere. It does not carry the CLI's model request headers.
  const headers = {
    Accept: 'application/json', 'Content-Type': 'application/json',
    'User-Agent': checkin ? electronUserAgent(profile) : authUserAgent(profile),
    'X-Product': 'SaaS', 'X-IDE-Type': 'WorkBuddy',
    ...(resource ? { 'Accept-Language': profile.billingLanguage } : {}),
  };
  if (creds.mode === 'api_key') {
    headers['Authorization'] = `Bearer ${creds.apiKey}`;
    headers['X-API-Key'] = creds.apiKey;
    headers['X-User-Id'] = creds.userId;
  } else if (ACCOUNT_AUTH.includes(creds.mode)) {
    headers['Authorization'] = `Bearer ${creds.token}`;
    headers['X-User-Id'] = creds.userId || '';
    headers['X-Domain'] = creds.domain || mixin.option('enterprise_host') || new URL(resolveBaseUrl(mixin)).host;
  }
  if (creds.enterpriseId) {
    headers['X-Enterprise-Id'] = creds.enterpriseId;
    headers['X-Tenant-Id'] = creds.enterpriseId;
  }
  Object.assign(headers, await egressDeviceRiskHeaders(mixin, region, path, {
    existingToken: creds.deviceToken, signal,
  }));
  const response = await authorizedFetch("provider", `${origin}${path}`, {
    method: 'POST',
    headers,
    body: '{}',
    redirect: 'error',
    signal: signal ?? AbortSignal.timeout(6000),
  });
  const body = await response.json().catch(() => null);
  const code = Number(body?.code) || 0;
  if (response.status === 401 || response.status === 403) {
    const message = creds.mode === 'browser_oauth' || creds.mode === 'desktop_oauth'
      ? 'WorkBuddy rejected the account session. Use Browser Sign-in to reconnect.'
      : 'WorkBuddy rejected the account sign-in. Check the OAuth token and user ID.';
    // A forbidden campaign may require a user action. Repeated OAuth
    // rotation will not grant access, so only a 401 triggers renewal.
    throw Object.assign(new Error(message), { code, credentialExpired: response.status === 401,
      forbidden: response.status === 403, invalidToken: /\binvalid_token\b/i.test(response.headers.get('www-authenticate') || '') });
  }
  if (!response.ok || code || !body?.data) {
    throw Object.assign(new Error(`WorkBuddy billing request failed (HTTP ${response.status}${code ? `, code ${code}` : ''}).`), { code });
  }
  return body.data;
}

function creditAmount(value) {
  if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '') return null;
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

function creditsWindow(id, label, limit, used, reset) {
  const resetAt = typeof reset === 'string' && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(reset)
    ? Date.parse(reset.replace(' ', 'T') + '+08:00')
    : typeof reset === 'string' ? Date.parse(reset) : NaN;
  return {
    quota_id: id, label, unit: 'credits', limit, used,
    remaining: Math.max(0, limit - used),
    reset_at: Number.isFinite(resetAt) ? Math.floor(resetAt / 1000) : null,
  };
}

async function handleFetchQuota({ mixin, checkinHandled = false, hostCheckin }) {
  try {
    const creds = resolveCredentials(mixin, { accountOnly: true });
    if (creds.mode === 'unconfigured') throw new Error('Use Browser Sign-in to view WorkBuddy account credits.');
    if (!hostCheckin && !checkinHandled && mixin.option('auto_checkin') === true) await checkIn(mixin, 'auto');
    const summary = await meter(mixin, creds, '/billing/meter/get-user-resource-summary');
    const packages = Array.isArray(summary.Packages) ? summary.Packages : [];
    const groups = Array.isArray(summary.CreditGroups) ? summary.CreditGroups.filter((group) =>
      creditAmount(group?.CycleTotalCapacity) !== null && creditAmount(group?.CycleUsedCapacity) !== null
    ) : [];
    const plan = { limit: 0, used: 0 };
    const extra = { limit: 0, used: 0 };
    const subscription = packages.find((pkg) => summary.SubscriptionPackageCode && pkg?.PackageCode === summary.SubscriptionPackageCode);
    for (const row of groups.length ? groups : packages) {
      const limit = creditAmount(row?.CycleTotalCapacity);
      const used = creditAmount(row?.CycleUsedCapacity);
      if (limit === null || used === null) continue;
      const bucket = row.Kind === 'plan_base' || row === subscription || (!groups.length && !subscription) ? plan : extra;
      bucket.limit += limit;
      bucket.used += used;
    }
    const windows = [];
    if (plan.limit > 0) windows.push({
      ...creditsWindow('workbuddy_credits', 'Plan credits', plan.limit, plan.used, subscription?.CycleEndTime),
      kind: 'plan', credits: extra.limit > extra.used,
    });
    if (extra.limit > 0) windows.push(creditsWindow('workbuddy_extra', 'Extra credits', extra.limit, extra.used));
    const prepaid = packages.map((pkg) => creditAmount(pkg?.CycleTotalCapacity) === null ? creditAmount(pkg?.CycleRemainCapacity) : null)
      .filter((value) => value !== null);
    if (prepaid.length) {
      const balance = prepaid.reduce((sum, value) => sum + value, 0);
      windows.push({ quota_id: 'workbuddy_prepaid', label: 'Prepaid credits', unit: 'credits', kind: 'balance', balance, remaining: balance });
    }
    if (!windows.length) {
      try {
        const usage = await meter(mixin, creds, '/billing/meter/get-enterprise-user-usage');
        const limit = creditAmount(usage.limitNum);
        const used = creditAmount(usage.credit);
        if (limit > 0 && used !== null) windows.push(creditsWindow('workbuddy_enterprise', 'Enterprise credits', limit, used, usage.cycleResetTime));
      } catch (error) {
        if (creds.enterpriseId || error.code !== 10001) throw error;
      }
    }
    if (!windows.length) throw new Error('WorkBuddy returned no credit allowance for this account.');
    return { windows };
  } catch (error) {
    return { windows: [{ quota_id: 'workbuddy_credits', label: 'WorkBuddy credits', error: error.message }] };
  }
}

async function checkIn(mixin, mode = 'status', timeoutMs, cancel) {
  let lock, path, day, result;
  let claiming = false;
  try {
    const creds = resolveCredentials(mixin, { accountOnly: true });
    const region = mixin.option('region') === 'intl' ? 'intl' : 'cn';
    if (creds.enterpriseId || resolveBaseUrl(mixin, creds) !== DEFAULT_ENDPOINTS[region]) {
      return { outcome: 'unsupported', message: 'Daily check-in requires a personal WorkBuddy account on the official endpoint.' };
    }
    if (!ACCOUNT_AUTH.includes(creds.mode)) {
      return { outcome: 'unsupported', message: 'Daily check-in requires a WorkBuddy account sign-in.' };
    }
    if (mode !== 'status') {
      day = beijingDay.format(Date.now());
      // The same person may use either OAuth method or the manual button,
      // which can have a different host login ref. Serialize those claims
      // together without storing a user id or token in the file name.
      const account = createHash('sha256').update(String(creds.userId || creds.token)).digest('hex');
      path = join(DATA_DIR, `checkin-${region}-${account}.json`);
      if (mode === 'auto') {
        const saved = loadState(path);
        if (saved.day === day && (saved.complete || saved.retryAfter > Date.now())) return { outcome: saved.outcome };
      }
      // CLI and gateway may use separate sidecars for the same installation.
      const candidate = path + '.lock';
      if (existsSync(candidate)) {
        const started = Number(readFileSync(candidate, 'utf8')) || statSync(candidate).mtimeMs;
        if (Date.now() - started > CHECKIN_LOCK_MS) unlinkSync(candidate);
      }
      try {
        writeFileSync(candidate, String(Date.now()), { flag: 'wx', mode: 0o600 });
      } catch (error) {
        if (error.code === 'EEXIST') return { outcome: 'busy', message: 'Check-in in progress.' };
        throw error;
      }
      lock = candidate;
      // A different process may have finished while we acquired the lock.
      if (mode === 'auto') {
        const saved = loadState(path);
        if (saved.day === day && (saved.complete || saved.retryAfter > Date.now())) return { outcome: saved.outcome };
      }
    }
    const signal = timeoutMs ? AbortSignal.timeout(timeoutMs) : cancel;
    const status = await meter(mixin, creds, '/v2/billing/meter/checkin-activity-status', signal);
    const checked = status.today_checked_in ?? status.todayCheckedIn ?? false;
    // A missing activity flag is an unconfirmed response. It must not settle
    // the entire billing day. Accept either boolean or numeric flags.
    if (![true,false,0,1].includes(status.active) || ![true,false,0,1].includes(checked)) {
      result = { outcome: 'failed', message: 'Unrecognized daily check-in status.' };
    } else if (!status.active) {
      result = { outcome: 'inactive', message: 'No daily check-in campaign is active.' };
    } else if (checked) {
      const credit = creditAmount(status.today_credit ?? status.daily_credit);
      const streak = creditAmount(status.streak_days ?? status.streakDays);
      result = { outcome: 'done', credit, streak, message: credit ? `Already checked in today (+${credit} credits).` : 'Already checked in today.' };
    } else if (mode === 'status') {
      result = { outcome: 'ready', message: 'Available today (Beijing time).' };
    } else {
      claiming = true;
      const receipt = await meter(mixin, creds, '/v2/billing/meter/daily-checkin', signal);
      const credit = creditAmount(receipt.credit);
      const streak = creditAmount(receipt.streak_days ?? receipt.streakDays);
      result = { outcome: 'claimed', credit, streak, message: credit ? `Checked in (+${credit} credits).` : 'Checked in.' };
    }
  } catch (error) {
    // When the status query just accepted this same login, a refusal of
    // the claim alone is not grounds for rotating an otherwise working token.
    if (claiming && error.credentialExpired && !error.invalidToken) result = { outcome: 'action_required', message: 'Finish check-in in WorkBuddy.' };
    else if (error.credentialExpired) result = { outcome: 'credential_expired', message: 'Sign in again to check in.' };
    else if (error.code === 1001) result = { outcome: 'done', message: 'Already checked in today.' };
    else if (error.code === 1002) result = { outcome: 'ineligible', message: 'WorkBuddy says this account is ineligible for daily check-in.' };
    // Only 1003 ends the event. The general billing code 10001 also
    // describes missing parameters and cannot establish campaign status.
    else if (error.code === 1003) result = { outcome: 'inactive', message: 'No daily check-in campaign is active.' };
    else if (error.forbidden) result = { outcome: 'action_required', message: 'WorkBuddy denied access to check-in. Review the account permissions.' };
    else result = { outcome: 'failed', message: error.message };
  } finally {
    if (lock) {
      if (result) {
        const { outcome } = result;
        // Respect a definitive ineligible/inactive answer for this day.
        // Manual checks can still detect a newly opened campaign.
        const complete = outcome !== 'failed' && outcome !== 'credential_expired';
        saveState({ day, outcome, complete, retryAfter: Date.now() + CHECKIN_BACKOFF_MS }, path);
        saveState({ ...loadState(), last_checkin: { day, outcome, region: mixin.option('region') || 'cn' } });
      }
      try { unlinkSync(lock); } catch {}
    }
  }
  return result;
}

function buildUiView(mixin, windows = [], daily) {
  const state = loadState();
  let creds;
  let authError = null;
  try {
    creds = resolveCredentials(mixin);
  } catch (err) {
    creds = { mode: 'error' };
    authError = err.message;
  }
  const baseUrl = resolveBaseUrl(mixin, creds);
  let account = creds;
  if (creds.mode === 'api_key') {
    try {
      account = resolveCredentials(mixin, { accountOnly: true });
    } catch {
      account = { mode: 'error' };
    }
  }
  const accountLabel = account.mode === 'oauth' ? 'OAuth token' :
    account.mode === 'desktop_oauth' ? 'Desktop sign-in' :
    account.mode === 'browser_oauth' ? 'Browser sign-in' :
    account.mode === 'error' ? 'Sign-in unavailable' : 'Not configured';
  const authLabel =
    creds.mode === 'api_key' ? 'API Key' :
    creds.mode === 'oauth' ? 'OAuth Token' :
    creds.mode === 'desktop_oauth' ? 'Desktop Sign-in' :
    creds.mode === 'browser_oauth' ? 'Browser Sign-in' :
    creds.mode === 'error' ? 'Auth Error' : 'Not Configured';
  const authTone = creds.mode === 'unconfigured' || creds.mode === 'error' ? 'warning' : 'success';

  const blocks = [
    {
      type: 'summary_cards',
      cards: [
        { label: 'Inference auth', value: authLabel, sublabel: mixin.option('region') === 'intl' ? 'International' : 'China (CodeBuddy)', tone: authTone },
        { label: 'Account auth', value: accountLabel, sublabel: 'Credits and daily check-in', tone: ACCOUNT_AUTH.includes(account.mode) ? 'neutral' : 'warning' },
        {
          label: 'Catalog Models',
          value: state.last_models_count ? String(state.last_models_count) : 'Not synced',
          sublabel: state.last_checked_at
            ? `Synced ${new Date(state.last_checked_at).toLocaleString()}`
            : 'Run "Refresh models"',
          tone: state.last_models_count ? 'neutral' : 'warning',
        },
      ],
    },
    {
      type: 'key_values',
      title: 'Endpoint Configuration',
      items: [
        { key: 'Upstream API', value: `${baseUrl}/chat/completions` },
      ],
    },
  ];
  if (authError) {
    blocks.unshift({ type: 'notice', title: 'Credential Notice', message: authError, tone: 'danger' });
  }
  if (daily && !authError) {
    blocks.unshift({
      type: 'notice', title: 'Daily check-in', message: daily.message,
      tone: ['claimed', 'done'].includes(daily.outcome) ? 'success' : daily.outcome === 'failed' ? 'warning' : 'neutral',
    });
  }
  const measured = windows.filter((window) => window.limit > 0);
  if (measured.length) {
    blocks.push({
      type: 'progress_list',
      title: 'WorkBuddy Quota',
      items: measured.map((w) => {
        const ratio = Math.max(0, Math.min(1, w.remaining / w.limit));
        return {
          label: w.label,
          value_text: `${w.remaining.toLocaleString()} / ${w.limit.toLocaleString()} credits left`,
          detail: w.reset_at ? `Resets ${new Date(w.reset_at * 1000).toLocaleString()}` : undefined,
          ratio,
          tone: ratio <= 0.15 ? 'danger' : ratio <= 0.35 ? 'warning' : 'success',
        };
      }),
    });
  }
  const prepaid = windows.filter((window) => window.limit == null && window.remaining != null);
  if (prepaid.length) {
    blocks.push({ type: 'key_values', title: 'Credit balances', items: prepaid.map((window) =>
      ({ key: window.label, value: `${window.remaining.toLocaleString()} credits` })) });
  }
  const quotaError = windows.find((window) => window.error)?.error;
  if (quotaError && !authError) {
    blocks.push({ type: 'notice', title: 'Credit balance unavailable', message: quotaError, tone: 'warning' });
  }
  return {
    plugin_id: 'workbuddy-proxy',
    title: 'WorkBuddy Proxy',
    subtitle: 'Reverse-proxy provider for WorkBuddy China & International plans',
    badges: [
      { label: authLabel, tone: authTone },
      { label: 'Fast-Path Provider', tone: 'primary' },
    ],
    blocks,
  };
}

async function handleAction({ mixin, input, hostCheckin }) {
  const actionId = input?.action_id;
  if (actionId === 'browser_login') {
    throw new Error('Browser Sign-in requires an updated version of Codex Mixin.');
  }
  if (actionId === 'daily_checkin' || actionId === 'refresh_quota') {
    const mode = actionId === 'daily_checkin' ? 'manual' : mixin.option('auto_checkin') === true ? 'auto' : 'status';
    const daily = hostCheckin && actionId === 'refresh_quota' ? undefined : await checkIn(mixin, mode);
    const { windows } = await handleFetchQuota({ mixin, checkinHandled: true });
    const error = windows.find((window) => window.error)?.error;
    return {
      plugin_id: 'workbuddy-proxy', action_id: actionId,
      ok: actionId === 'daily_checkin' ? ['claimed', 'done'].includes(daily.outcome) : !error,
      message: actionId === 'daily_checkin' ? daily.message : error || 'WorkBuddy credits refreshed.',
      data: { windows, checkin: daily },
      view: buildUiView(mixin, windows, daily),
    };
  }
  if (actionId === 'test_auth') {
    let error;
    let message = 'WorkBuddy accepted the account sign-in.';
    try {
      const creds = resolveCredentials(mixin);
      if (creds.mode === 'unconfigured') throw new Error('No WorkBuddy credentials configured yet.');
      if (creds.mode === 'api_key') {
        if (String(mixin.credentials.get('access_token') || '').trim()) {
          const account = resolveCredentials(mixin, { accountOnly: true });
          await meter(mixin, account, '/billing/meter/get-user-resource-summary');
        }
        const baseUrl = resolveBaseUrl(mixin, creds);
        const response = await fetchJson(`${baseUrl}/models`, await buildHeaders(creds, mixin), 6000);
        if (!response.ok || !parseRemoteModels(response.body).length) {
          throw new Error(`WorkBuddy did not validate this key through /models (HTTP ${response.status}). Some keys allow inference only.`);
        }
        message = String(mixin.credentials.get('access_token') || '').trim()
          ? 'WorkBuddy accepted the account sign-in and API key.'
          : 'WorkBuddy accepted the inference API key.';
      } else {
        await meter(mixin, creds, '/billing/meter/get-user-resource-summary');
      }
    } catch (failure) {
      error = failure.message;
    }
    return {
      plugin_id: 'workbuddy-proxy',
      action_id: actionId,
      ok: !error,
      message: error || message,
      view: buildUiView(mixin),
    };
  }
  if (actionId === 'refresh_models') {
    const res = await handleListModels({ mixin });
    return {
      plugin_id: 'workbuddy-proxy',
      action_id: actionId,
      ok: true,
      message: `Discovered ${res.models.length} WorkBuddy model(s).`,
      data: { count: res.models.length },
      view: buildUiView(mixin),
    };
  }
  throw new Error(`Unknown action: ${actionId}`);
}

export const handlers = {
  'auth.begin': beginBrowserAuth,
  'auth.complete': completeBrowserAuth,
  'auth.refresh': refreshBrowserAuth,
  'auth.checkin': ({ mixin, signal }) => checkIn(mixin, 'scheduled', undefined, signal),
  'provider.prepare_request': handlePrepareRequest,
  'provider.list_models': handleListModels,
  'provider.fetch_quota': handleFetchQuota,
  'ui.render': async ({ mixin, input }) => {
    if (input?.slot === 'provider_badge') return buildUiView(mixin);
    const [{ windows }, daily] = await Promise.all([
      handleFetchQuota({ mixin }),
      checkIn(mixin),
    ]);
    return buildUiView(mixin, windows, daily);
  },
  'action.run': handleAction,
};

export { loadState, saveState };
