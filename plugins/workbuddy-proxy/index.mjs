import { pathToFileURL } from 'node:url';
import { authorizedFetch } from './network.mjs';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { beginBrowserAuth, completeBrowserAuth, refreshBrowserAuth } from './browser-auth.mjs';

const DATA_DIR = process.env.MIXIN_PLUGIN_DATA_DIR || '.';
const STATE_PATH = join(DATA_DIR, 'workbuddy-state.json');

const DEFAULT_ENDPOINTS = {
  cn: 'https://copilot.tencent.com/v2',
  intl: 'https://www.workbuddy.ai/v2',
};

function loadState() {
  try {
    if (existsSync(STATE_PATH)) {
      return JSON.parse(readFileSync(STATE_PATH, 'utf8'));
    }
  } catch {}
  return { last_models_count: null, last_checked_at: null };
}

function saveState(state) {
  try {
    writeFileSync(STATE_PATH, JSON.stringify(state, null, 2), { mode: 0o600 });
  } catch {}
}

function resolveBaseUrl(settings, creds) {
  const override = String(settings?.base_url_override || '').trim().replace(/\/+$/, '');
  // Browser OAuth is for WorkBuddy's official endpoints only.
  if (override && creds?.mode !== 'browser_oauth') {
    // The override carries the same Authorization header as the real endpoint,
    // so it may never be plain HTTP.
    if (!/^https:\/\//i.test(override)) {
      throw new Error('Custom Base URL must start with https:// — credentials are sent to it.');
    }
    return override;
  }
  const host = String(creds?.mode === 'browser_oauth' ? creds.domain : settings?.enterprise_host || creds?.domain || '').trim().toLowerCase();
  if (creds?.mode !== 'api_key' && /^(?!tencent\.sso\.)([a-z0-9-]+\.sso\.copilot\.tencent\.com|[a-z0-9-]+\.copilot\.qq\.com|[a-z0-9-]+\.sso\.codebuddy\.cn)$/.test(host)) {
    return `https://${host}/v2`;
  }
  return settings?.region === 'intl' ? DEFAULT_ENDPOINTS.intl : DEFAULT_ENDPOINTS.cn;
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
  };
}

const ACCOUNT_AUTH = ['oauth', 'desktop_oauth', 'browser_oauth'];

function resolveCredentials(settings, secrets, { accountOnly = false } = {}) {
  const apiKey = accountOnly ? '' : String(secrets?.api_key || '').trim();
  if (apiKey) {
    const tail = apiKey.slice(-8);
    const userId = String(settings?.user_id || '').trim() || `anonymous_${tail}`;
    return {
      mode: 'api_key',
      apiKey,
      userId,
      enterpriseId: String(settings?.enterprise_id || '').trim() || null,
    };
  }
  const region = settings?.region === 'intl' ? 'intl' : 'cn';
  const stored = secrets?.[`browser_session_${region}`];
  if (stored) {
    const session = JSON.parse(stored);
    if (session.expiresAt > 0 && session.expiresAt <= Date.now()) {
      throw new Error('The WorkBuddy browser session has expired. Use Browser Sign-in to renew it.');
    }
    return {
      mode: 'browser_oauth', token: session.accessToken, userId: session.userId,
      enterpriseId: session.enterpriseId, domain: session.domain, expiresAt: session.expiresAt,
    };
  }
  const accessToken = String(secrets?.access_token || '').trim().replace(/^Bearer\s+/i, '');
  if (accessToken) {
    return {
      mode: 'oauth',
      token: accessToken,
      userId: String(settings?.user_id || '').trim() || null,
      enterpriseId: String(settings?.enterprise_id || '').trim() || null,
    };
  }
  if (settings?.use_desktop_auth) {
    const desktop = readDesktopAuth(settings?.region);
    if (desktop) return desktop;
    throw new Error('WorkBuddy Desktop is not signed in. Use Browser Sign-in or sign in to WorkBuddy Desktop.');
  }
  return { mode: 'unconfigured' };
}

function buildHeaders(creds, settings) {
  const headers = {
    'User-Agent': `WorkBuddy/5.9.3 ${settings?.region === 'intl' ? 'workbuddy-ai' : 'WorkBuddy'}/5.9.3 CLI/2.165.0`,
    'X-Product': 'SaaS', 'X-IDE-Type': 'WorkBuddy', 'X-IDE-Name': 'WorkBuddy',
    'X-IDE-Version': '5.9.3', 'X-Requested-With': 'XMLHttpRequest',
    'X-Agent-Intent': 'craft', 'X-Agent-Purpose': 'conversation',
    'X-Agent-Type': 'main', 'X-Agent-Runtime': 'local-agent',
  };
  if (creds.mode === 'api_key') {
    headers['Authorization'] = `Bearer ${creds.apiKey}`;
    headers['X-API-Key'] = creds.apiKey;
    headers['X-User-Id'] = creds.userId;
  } else if (ACCOUNT_AUTH.includes(creds.mode)) {
    headers['Authorization'] = `Bearer ${creds.token}`;
    headers['X-User-Id'] = creds.userId || '';
    headers['X-Domain'] = creds.domain || settings?.enterprise_host || new URL(resolveBaseUrl(settings)).host;
  }
  if (creds.enterpriseId) {
    headers['X-Enterprise-Id'] = creds.enterpriseId;
    headers['X-Tenant-Id'] = creds.enterpriseId;
  }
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
    const resp = await authorizedFetch("provider", url, { headers, signal: controller.signal });
    const text = await resp.text();
    let body = null;
    try { body = JSON.parse(text); } catch {}
    return { ok: resp.ok, status: resp.status, body, text };
  } finally {
    clearTimeout(timer);
  }
}

async function handlePrepareRequest({ settings, secrets, payload }) {
  const creds = resolveCredentials(settings, secrets);
  if (creds.mode === 'unconfigured') {
    throw new Error('WorkBuddy is signed out. Use Browser Sign-in, enable local sign-in reuse, or set an API key.');
  }
  const baseUrl = resolveBaseUrl(settings, creds);
  const url = `${baseUrl}/chat/completions`;
  const headers = buildHeaders(creds, settings);
  const browserTtl = creds.expiresAt ? Math.max(0, Math.floor((creds.expiresAt - Date.now()) / 1000) - 60) : 120;
  return {
    url,
    headers,
    // The host may rotate only the credential actually used for this request.
    uses_refresh_credential: creds.mode === 'browser_oauth',
    cache_ttl_secs: creds.mode === 'desktop_oauth' ? 0 : Math.min(120, browserTtl),
  };
}

async function handleListModels({ settings, secrets }) {
  const state = loadState();
  const creds = resolveCredentials(settings, secrets);
  const baseUrl = resolveBaseUrl(settings, creds);
  if (creds.mode === 'unconfigured') {
    throw new Error('WorkBuddy is signed out. Use Browser Sign-in, enable local sign-in reuse, or set an API key.');
  }
  const headers = buildHeaders(creds, settings);
  // A CLI-prefixed key only serves /v3/config; the plain model list needs an
  // OAuth or console key.
  const candidates =
    creds.mode === 'api_key' && !/^c[kt]_/.test(creds.apiKey) && !settings?.base_url_override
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

async function meter(settings, creds, path) {
  const origin = resolveBaseUrl(settings, creds).replace(/\/v2$/, '');
  const response = await authorizedFetch("provider", `${origin}${path}`, {
    method: 'POST',
    headers: { ...buildHeaders(creds, settings), 'Content-Type': 'application/json', Accept: 'application/json' },
    body: '{}',
    redirect: 'error',
    signal: AbortSignal.timeout(6000),
  });
  const body = await response.json().catch(() => null);
  const code = Number(body?.code) || 0;
  if (response.status === 401 || response.status === 403) {
    const message = creds.mode === 'browser_oauth' || creds.mode === 'desktop_oauth'
      ? 'WorkBuddy rejected the account session. Use Browser Sign-in to reconnect.'
      : 'WorkBuddy rejected the account sign-in. Check the OAuth token and user ID.';
    throw Object.assign(new Error(message), { code });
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

async function handleFetchQuota({ settings, secrets }) {
  try {
    const creds = resolveCredentials(settings, secrets, { accountOnly: true });
    if (creds.mode === 'unconfigured') throw new Error('Use Browser Sign-in to view WorkBuddy account credits.');
    const summary = await meter(settings, creds, '/billing/meter/get-user-resource-summary');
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
    if (plan.limit > 0) windows.push(creditsWindow('workbuddy_credits', 'Plan credits', plan.limit, plan.used, subscription?.CycleEndTime));
    if (extra.limit > 0) windows.push(creditsWindow('workbuddy_extra', 'Extra credits', extra.limit, extra.used));
    const prepaid = packages.map((pkg) => creditAmount(pkg?.CycleTotalCapacity) === null ? creditAmount(pkg?.CycleRemainCapacity) : null)
      .filter((value) => value !== null);
    if (prepaid.length) {
      windows.push({ quota_id: 'workbuddy_prepaid', label: 'Prepaid credits', unit: 'credits', remaining: prepaid.reduce((sum, value) => sum + value, 0) });
    }
    if (!windows.length) {
      try {
        const usage = await meter(settings, creds, '/billing/meter/get-enterprise-user-usage');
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

async function checkIn(settings, secrets, claim = false) {
  try {
    const creds = resolveCredentials(settings, secrets, { accountOnly: true });
    if (settings?.region === 'intl' || creds.enterpriseId) {
      return { outcome: 'unsupported', message: 'Daily check-in is available for personal WorkBuddy China accounts.' };
    }
    if (!ACCOUNT_AUTH.includes(creds.mode)) {
      return { outcome: 'unsupported', message: 'Daily check-in requires a WorkBuddy account sign-in.' };
    }
    const status = await meter(settings, creds, '/v2/billing/meter/checkin-activity-status');
    if (!status.active) return { outcome: 'inactive', message: 'No daily check-in campaign is active.' };
    if (status.today_checked_in ?? status.todayCheckedIn) {
      const credit = creditAmount(status.today_credit ?? status.daily_credit);
      return { outcome: 'done', credit, message: credit ? `Already checked in today (+${credit} credits).` : 'Already checked in today.' };
    }
    if (!claim) return { outcome: 'ready', message: 'Available today (Beijing time).' };
    const receipt = await meter(settings, creds, '/v2/billing/meter/daily-checkin');
    const credit = creditAmount(receipt.credit);
    return { outcome: 'claimed', credit, message: credit ? `Checked in (+${credit} credits).` : 'Checked in.' };
  } catch (error) {
    if (error.code === 1001) return { outcome: 'done', message: 'Already checked in today.' };
    if (error.code === 1002) return { outcome: 'unsupported', message: 'WorkBuddy says this account is ineligible for daily check-in.' };
    if (error.code === 1003 || error.code === 10001) return { outcome: 'inactive', message: 'No daily check-in campaign is active.' };
    return { outcome: 'failed', message: error.message };
  }
}

function buildUiView(settings, secrets, windows = [], daily) {
  const state = loadState();
  let creds;
  let authError = null;
  try {
    creds = resolveCredentials(settings, secrets);
  } catch (err) {
    creds = { mode: 'error' };
    authError = err.message;
  }
  const baseUrl = resolveBaseUrl(settings, creds);
  let account = creds;
  if (creds.mode === 'api_key') {
    try {
      account = resolveCredentials(settings, secrets, { accountOnly: true });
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
        { label: 'Inference auth', value: authLabel, sublabel: settings?.region === 'intl' ? 'International' : 'China (CodeBuddy)', tone: authTone },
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

async function handleAction({ settings, secrets, payload }) {
  const actionId = payload?.action_id;
  if (actionId === 'browser_login') {
    throw new Error('Browser Sign-in requires an updated version of Codex Mixin.');
  }
  if (actionId === 'daily_checkin' || actionId === 'refresh_quota') {
    const params = { settings, secrets };
    const daily = await checkIn(settings, secrets, actionId === 'daily_checkin');
    const { windows } = await handleFetchQuota(params);
    const error = windows.find((window) => window.error)?.error;
    return {
      plugin_id: 'workbuddy-proxy', action_id: actionId,
      ok: actionId === 'daily_checkin' ? ['claimed', 'done'].includes(daily.outcome) : !error,
      message: actionId === 'daily_checkin' ? daily.message : error || 'WorkBuddy credits refreshed.',
      data: { windows, checkin: daily },
      view: buildUiView(settings, secrets, windows, daily),
    };
  }
  if (actionId === 'test_auth') {
    let error;
    let message = 'WorkBuddy accepted the account sign-in.';
    try {
      const creds = resolveCredentials(settings, secrets);
      if (creds.mode === 'unconfigured') throw new Error('No WorkBuddy credentials configured yet.');
      if (creds.mode === 'api_key') {
        if (String(secrets?.access_token || '').trim()) {
          const account = resolveCredentials(settings, secrets, { accountOnly: true });
          await meter(settings, account, '/billing/meter/get-user-resource-summary');
        }
        const baseUrl = resolveBaseUrl(settings, creds);
        const response = await fetchJson(`${baseUrl}/models`, buildHeaders(creds, settings), 6000);
        if (!response.ok || !parseRemoteModels(response.body).length) {
          throw new Error(`WorkBuddy did not validate this key through /models (HTTP ${response.status}). Some keys allow inference only.`);
        }
        message = String(secrets?.access_token || '').trim()
          ? 'WorkBuddy accepted the account sign-in and API key.'
          : 'WorkBuddy accepted the inference API key.';
      } else {
        await meter(settings, creds, '/billing/meter/get-user-resource-summary');
      }
    } catch (failure) {
      error = failure.message;
    }
    return {
      plugin_id: 'workbuddy-proxy',
      action_id: actionId,
      ok: !error,
      message: error || message,
      view: buildUiView(settings, secrets),
    };
  }
  if (actionId === 'refresh_models') {
    const res = await handleListModels({ settings, secrets });
    return {
      plugin_id: 'workbuddy-proxy',
      action_id: actionId,
      ok: true,
      message: `Discovered ${res.models.length} WorkBuddy model(s).`,
      data: { count: res.models.length },
      view: buildUiView(settings, secrets),
    };
  }
  throw new Error(`Unknown action: ${actionId}`);
}

export const handlers = {
  'auth.begin': beginBrowserAuth,
  'auth.complete': completeBrowserAuth,
  'auth.refresh': refreshBrowserAuth,
  'provider.prepare_request': handlePrepareRequest,
  'provider.list_models': handleListModels,
  'provider.fetch_quota': handleFetchQuota,
  'ui.render': async (params) => {
    if (params.payload?.slot === 'provider_badge') return buildUiView(params.settings, params.secrets);
    const [{ windows }, daily] = await Promise.all([
      handleFetchQuota(params),
      checkIn(params.settings, params.secrets),
    ]);
    return buildUiView(params.settings, params.secrets, windows, daily);
  },
  'action.run': handleAction,
};

export { loadState, saveState };
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', async (line) => {
  if (!line.trim()) return;
  let req;
  try {
    req = JSON.parse(line);
  } catch {
    return;
  }
  const id = req.id;
  const handler = handlers[req.method];
  if (!handler) {
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${req.method}` } })}\n`);
    return;
  }
  try {
    const result = await handler(req.params || {});
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
  } catch (err) {
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message: err?.message || String(err) } })}\n`);
  }
});
}
