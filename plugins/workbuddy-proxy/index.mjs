import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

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
  return { last_quota: null, last_models_count: null, last_checked_at: null };
}

function saveState(state) {
  try {
    writeFileSync(STATE_PATH, JSON.stringify(state, null, 2), { mode: 0o600 });
  } catch {}
}

function resolveBaseUrl(settings, creds) {
  const override = String(settings?.base_url_override || '').trim().replace(/\/+$/, '');
  if (override) {
    // The override carries the same Authorization header as the real endpoint,
    // so it may never be plain HTTP.
    if (!/^https:\/\//i.test(override)) {
      throw new Error('Custom Base URL must start with https:// — credentials are sent to it.');
    }
    return override;
  }
  const host = String(settings?.enterprise_host || creds?.domain || '').trim().toLowerCase();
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
    throw new Error('WorkBuddy desktop auth file appears encrypted (v5.6+); configure an API Key or OAuth Access Token instead.');
  }
  const parsed = JSON.parse(raw);
  const accessToken = parsed.auth?.accessToken || parsed.accessToken || parsed.access_token || parsed.token;
  if (!accessToken) return null;
  return {
    mode: 'desktop_oauth',
    token: String(accessToken),
    userId: parsed.account?.uid || parsed.uid || parsed.userId || parsed.user_id || null,
    enterpriseId: parsed.account?.enterpriseId || parsed.enterpriseId || parsed.enterprise_id || null,
    domain: parsed.auth?.domain || null,
  };
}

function resolveCredentials(settings, secrets) {
  const apiKey = String(secrets?.api_key || '').trim();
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
  const accessToken = String(secrets?.access_token || '').trim();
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
    throw new Error('WorkBuddy desktop is not signed in; sign in to the desktop app or configure an API key or OAuth token.');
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
  } else if (creds.mode === 'oauth' || creds.mode === 'desktop_oauth') {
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
    const resp = await fetch(url, { headers, signal: controller.signal });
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
    throw new Error('WorkBuddy credentials are not configured. Set an API Key or OAuth token in plugin settings.');
  }
  const baseUrl = resolveBaseUrl(settings, creds);
  const url = `${baseUrl}/chat/completions`;
  const headers = buildHeaders(creds, settings);
  return {
    url,
    headers,
    cache_ttl_secs: creds.mode === 'desktop_oauth' ? 0 : 120,
  };
}

async function handleListModels({ settings, secrets }) {
  const state = loadState();
  const creds = resolveCredentials(settings, secrets);
  const baseUrl = resolveBaseUrl(settings, creds);
  if (creds.mode === 'unconfigured') {
    throw new Error('WorkBuddy credentials are not configured. Set an API Key or OAuth token, or enable desktop sign-in reuse in plugin settings.');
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

async function handleFetchQuota({ settings, secrets }) {
  const state = loadState();
  const creds = resolveCredentials(settings, secrets);
  if (creds.mode === 'unconfigured') {
    return {
      windows: [{
        quota_id: 'workbuddy_auth',
        label: 'WorkBuddy Auth',
        unit: null,
        used: null,
        limit: null,
        remaining: null,
        error: 'Credentials not configured',
      }],
    };
  }
  const baseUrl = resolveBaseUrl(settings, creds);
  const headers = buildHeaders(creds, settings);
  const origin = baseUrl.replace(/\/v2$/, '');
  if (creds.mode !== 'api_key') for (const path of ['/billing/meter/get-user-resource-summary', '/billing/meter/get-enterprise-user-usage']) {
    try {
      const response = await fetch(`${origin}${path}`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json', Accept: 'application/json' }, body: '{}', signal: AbortSignal.timeout(6000) });
      const body = await response.json();
      if (response.ok && !body.code && body.data) {
        const data = body.data;
        const groups = (data.CreditGroups || []).filter((p) => p.CycleTotalCapacity != null && p.CycleTotalCapacity !== '');
        const packages = groups.length ? groups : (data.Packages || []).filter((p) => p.CycleTotalCapacity != null && p.CycleTotalCapacity !== '');
        const limit = packages.length ? packages.reduce((n, p) => n + Number(p.CycleTotalCapacity || 0), 0) : Number(data.limitNum || 0);
        const used = packages.length ? packages.reduce((n, p) => n + Number(p.CycleUsedCapacity || 0), 0) : Number(data.credit || 0);
        const windows = limit > 0 && Number.isFinite(used) ? [{ quota_id: 'workbuddy_credits', label: 'Credits', unit: 'credits', used, limit, remaining: Math.max(0, limit - used) }] : [];
        if (windows.length > 0) {
          state.last_quota = windows;
          state.last_checked_at = new Date().toISOString();
          saveState(state);
          return { windows };
        }
      }
    } catch {}
  }
  if (creds.mode === 'api_key') {
    return {
      windows: [{
        quota_id: 'workbuddy_api_key',
        label: 'WorkBuddy API Key',
        unit: null,
        used: null,
        limit: null,
        remaining: null,
        error: 'WorkBuddy API keys do not expose remote credit balance; local usage is tracked in Mixin Usage.',
      }],
    };
  }
  return {
    windows: [{
      quota_id: 'workbuddy_credits',
      label: 'WorkBuddy Credits',
      unit: null,
      used: null,
      limit: null,
      remaining: null,
      error: 'Unable to fetch remote quota from WorkBuddy endpoint',
    }],
  };
}

function buildUiView(settings, secrets) {
  const state = loadState();
  let creds;
  let authError = null;
  try {
    creds = resolveCredentials(settings, secrets);
  } catch (err) {
    creds = { mode: 'error' };
    authError = err.message;
  }
  const baseUrl = resolveBaseUrl(settings);
  const authLabel =
    creds.mode === 'api_key' ? 'API Key' :
    creds.mode === 'oauth' ? 'OAuth Token' :
    creds.mode === 'desktop_oauth' ? 'Desktop Sign-in' :
    creds.mode === 'error' ? 'Auth Error' : 'Not Configured';
  const authTone = creds.mode === 'unconfigured' || creds.mode === 'error' ? 'warning' : 'success';

  const blocks = [
    {
      type: 'summary_cards',
      cards: [
        { label: 'Auth Mode', value: authLabel, sublabel: settings?.region === 'intl' ? 'International' : 'China (CodeBuddy)', tone: authTone },
        { label: 'Fast-Path Rust HTTP', value: 'Active', sublabel: 'Zero JS on SSE stream', tone: 'primary' },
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
        { key: 'Enterprise ID', value: settings?.enterprise_id || 'Personal account' },
        { key: 'User Header', value: creds.mode === 'api_key' ? 'Derived from API key' : (creds.userId || 'Not set') },
      ],
    },
  ];
  if (authError) {
    blocks.unshift({ type: 'notice', title: 'Credential Notice', message: authError, tone: 'danger' });
  }
  if (Array.isArray(state.last_quota) && state.last_quota.length > 0) {
    blocks.push({
      type: 'progress_list',
      title: 'WorkBuddy Quota',
      items: state.last_quota.map((w) => {
        const ratio = w.limit && w.limit > 0 && typeof w.remaining === 'number'
          ? Math.max(0, Math.min(1, w.remaining / w.limit))
          : 0;
        const valText = w.limit != null && w.remaining != null
          ? `${w.remaining} / ${w.limit} ${w.unit || ''}`.trim()
          : (w.error || 'Unknown');
        return {
          label: w.label,
          value_text: valText,
          ratio,
          tone: ratio <= 0.15 ? 'danger' : ratio <= 0.35 ? 'warning' : 'success',
        };
      }),
    });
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
  if (actionId === 'test_auth') {
    const creds = resolveCredentials(settings, secrets);
    if (creds.mode === 'unconfigured') {
      return {
        plugin_id: 'workbuddy-proxy',
        action_id: actionId,
        ok: false,
        message: 'No WorkBuddy credentials configured yet.',
        view: buildUiView(settings, secrets),
      };
    }
    const baseUrl = resolveBaseUrl(settings, creds);
    let response;
    try {
      response = await fetchJson(`${baseUrl.replace(/\/v2$/, '')}/v3/config`, buildHeaders(creds, settings), 6000);
    } catch {
      return { plugin_id: 'workbuddy-proxy', action_id: actionId, ok: false, message: 'Could not reach the WorkBuddy configuration endpoint.', view: buildUiView(settings, secrets) };
    }
    const ok = response.ok && !response.body?.code;
    return {
      plugin_id: 'workbuddy-proxy',
      action_id: actionId,
      ok,
      message: ok ? 'WorkBuddy accepted the credentials.' : `WorkBuddy configuration check failed (HTTP ${response.status}).`,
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
  if (actionId === 'refresh_quota') {
    const res = await handleFetchQuota({ settings, secrets });
    return {
      plugin_id: 'workbuddy-proxy',
      action_id: actionId,
      ok: true,
      message: `Fetched ${res.windows.length} quota window(s).`,
      data: res,
      view: buildUiView(settings, secrets),
    };
  }
  throw new Error(`Unknown action: ${actionId}`);
}

const handlers = {
  'provider.prepare_request': handlePrepareRequest,
  'provider.list_models': handleListModels,
  'provider.fetch_quota': handleFetchQuota,
  'ui.render': async ({ settings, secrets }) => buildUiView(settings, secrets),
  'action.run': handleAction,
};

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
