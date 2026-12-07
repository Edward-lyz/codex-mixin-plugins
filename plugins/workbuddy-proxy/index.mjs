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

const FALLBACK_MODELS = [
  { id: 'claude-4.6-opus', display_name: 'Claude 4.6 Opus (WorkBuddy)', context_window: 200000, max_output_tokens: 32000, supports_thinking: true, supports_image: true },
  { id: 'claude-4.6-sonnet', display_name: 'Claude 4.6 Sonnet (WorkBuddy)', context_window: 200000, max_output_tokens: 32000, supports_thinking: true, supports_image: true },
  { id: 'claude-4.5-sonnet', display_name: 'Claude 4.5 Sonnet (WorkBuddy)', context_window: 200000, max_output_tokens: 16384, supports_thinking: true, supports_image: true },
  { id: 'gpt-5.4', display_name: 'GPT-5.4 (WorkBuddy)', context_window: 272000, max_output_tokens: 32000, supports_thinking: true, supports_image: true },
  { id: 'gpt-5.3-codex', display_name: 'GPT-5.3 Codex (WorkBuddy)', context_window: 272000, max_output_tokens: 32000, supports_thinking: true, supports_image: true },
  { id: 'gemini-2.5-pro', display_name: 'Gemini 2.5 Pro (WorkBuddy)', context_window: 1000000, max_output_tokens: 65536, supports_thinking: true, supports_image: true },
  { id: 'deepseek-v3.2', display_name: 'DeepSeek V3.2 (WorkBuddy)', context_window: 128000, max_output_tokens: 16384, supports_thinking: true, supports_image: false },
  { id: 'glm-4.7', display_name: 'GLM 4.7 (WorkBuddy)', context_window: 128000, max_output_tokens: 16384, supports_thinking: true, supports_image: false },
];

function loadState() {
  try {
    if (existsSync(STATE_PATH)) {
      return JSON.parse(readFileSync(STATE_PATH, 'utf8'));
    }
  } catch {}
  return { last_quota: null, last_models_count: FALLBACK_MODELS.length, last_checked_at: null };
}

function saveState(state) {
  try {
    writeFileSync(STATE_PATH, JSON.stringify(state, null, 2), { mode: 0o600 });
  } catch {}
}

function resolveBaseUrl(settings) {
  const override = String(settings?.base_url_override || '').trim().replace(/\/+$/, '');
  if (override) return override;
  const host = String(settings?.enterprise_host || '').trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  if (host && host !== 'tencent.sso.copilot.tencent.com') {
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
  const accessToken = parsed.accessToken || parsed.access_token || parsed.token;
  if (!accessToken) return null;
  return {
    mode: 'desktop_oauth',
    token: String(accessToken),
    userId: parsed.uid || parsed.userId || parsed.user_id || null,
    enterpriseId: parsed.enterpriseId || parsed.enterprise_id || null,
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
  }
  return { mode: 'unconfigured' };
}

function buildHeaders(creds) {
  const headers = {
    'X-Client-Name': 'codex-mixin-workbuddy-proxy',
  };
  if (creds.mode === 'api_key') {
    headers['Authorization'] = `Bearer ${creds.apiKey}`;
    headers['X-API-Key'] = creds.apiKey;
    headers['X-User-Id'] = creds.userId;
  } else if (creds.mode === 'oauth' || creds.mode === 'desktop_oauth') {
    headers['Authorization'] = `Bearer ${creds.token}`;
    if (creds.userId) headers['X-User-Id'] = creds.userId;
  }
  if (creds.enterpriseId) {
    headers['X-Enterprise-Id'] = creds.enterpriseId;
    headers['X-Tenant-Id'] = creds.enterpriseId;
  }
  return headers;
}

function parseRemoteModels(json) {
  const rawList =
    (Array.isArray(json?.data) && json.data) ||
    (Array.isArray(json?.models) && json.models) ||
    (Array.isArray(json?.data?.models) && json.data.models) ||
    [];
  const models = [];
  for (const item of rawList) {
    const id = String(item?.id || item?.model || item?.name || '').trim();
    if (!id) continue;
    models.push({
      id,
      display_name: item?.display_name || item?.displayName || `${id} (WorkBuddy)`,
      context_window: Number(item?.context_window || item?.contextWindow || item?.maxInputTokens || 128000) || 128000,
      max_output_tokens: Number(item?.max_output_tokens || item?.maxOutputTokens || 16384) || 16384,
      supports_thinking: Boolean(item?.reasoning ?? item?.supports_thinking ?? true),
      supports_image: Boolean(item?.supports_image ?? item?.vision ?? true),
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
  const baseUrl = resolveBaseUrl(settings);
  const url = `${baseUrl}/chat/completions`;
  const headers = buildHeaders(creds);
  return {
    url,
    headers,
    cache_ttl_secs: creds.mode === 'api_key' ? 600 : 120,
  };
}

async function handleListModels({ settings, secrets }) {
  const state = loadState();
  const creds = resolveCredentials(settings, secrets);
  const baseUrl = resolveBaseUrl(settings);
  if (creds.mode !== 'unconfigured') {
    const headers = buildHeaders(creds);
    const shouldTryConfig =
      creds.mode !== 'api_key' ||
      creds.apiKey.startsWith('ck_') ||
      creds.apiKey.startsWith('pt_') ||
      Boolean(settings?.base_url_override);
    if (shouldTryConfig) {
      const origin = baseUrl.replace(/\/v2$/, '');
      for (const candidate of [`${origin}/v3/config`, `${baseUrl}/models`]) {
        try {
          const res = await fetchJson(candidate, headers, 6000);
          if (res.ok && res.body) {
            const parsed = parseRemoteModels(res.body);
            if (parsed.length > 0) {
              state.last_models_count = parsed.length;
              state.last_checked_at = new Date().toISOString();
              saveState(state);
              return { models: parsed };
            }
          }
        } catch {}
      }
    }
  }
  state.last_models_count = FALLBACK_MODELS.length;
  saveState(state);
  return { models: FALLBACK_MODELS };
}

function normalizeQuotaWindows(body) {
  if (!body || typeof body !== 'object') return [];
  if (Array.isArray(body.windows)) {
    return body.windows.map((w, idx) => ({
      quota_id: String(w.quota_id || w.id || `window_${idx}`),
      label: String(w.label || w.name || 'Credits'),
      currency: w.currency || null,
      unit: w.unit || 'credits',
      used: typeof w.used === 'number' ? w.used : null,
      limit: typeof w.limit === 'number' ? w.limit : null,
      remaining: typeof w.remaining === 'number' ? w.remaining : null,
      reset_at: typeof w.reset_at === 'number' ? w.reset_at : null,
      window_seconds: typeof w.window_seconds === 'number' ? w.window_seconds : null,
      error: null,
    }));
  }
  const data = body.data || body;
  const total = Number(data.totalCredits ?? data.total_credits ?? data.limit ?? NaN);
  const remain = Number(data.remainingCredits ?? data.remaining_credits ?? data.remaining ?? NaN);
  const used = Number(data.usedCredits ?? data.used_credits ?? data.used ?? (Number.isFinite(total) && Number.isFinite(remain) ? total - remain : NaN));
  if (Number.isFinite(total) || Number.isFinite(remain) || Number.isFinite(used)) {
    return [{
      quota_id: 'workbuddy_credits',
      label: data.planName || 'CodeBuddy Credits',
      currency: data.currency || null,
      unit: data.unit || 'credits',
      used: Number.isFinite(used) ? used : null,
      limit: Number.isFinite(total) ? total : null,
      remaining: Number.isFinite(remain) ? remain : (Number.isFinite(total) && Number.isFinite(used) ? Math.max(0, total - used) : null),
      reset_at: typeof data.resetAt === 'number' ? data.resetAt : null,
      window_seconds: typeof data.windowSeconds === 'number' ? data.windowSeconds : null,
      error: null,
    }];
  }
  return [];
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
  const baseUrl = resolveBaseUrl(settings);
  const headers = buildHeaders(creds);
  const origin = baseUrl.replace(/\/v2$/, '');
  const candidates = [`${baseUrl}/billing/quota`, `${origin}/v2/billing/usage`, `${origin}/v3/quota`];
  for (const url of candidates) {
    try {
      const res = await fetchJson(url, headers, 6000);
      if (res.ok && res.body) {
        const windows = normalizeQuotaWindows(res.body);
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
        { label: 'Catalog Models', value: String(state.last_models_count || FALLBACK_MODELS.length), sublabel: state.last_checked_at ? 'Synced' : 'Default catalog', tone: 'neutral' },
      ],
    },
    {
      type: 'key_values',
      title: 'Endpoint Configuration',
      items: [
        { key: 'Upstream API', value: `${baseUrl}/chat/completions` },
        { key: 'Enterprise ID', value: settings?.enterprise_id || 'Personal account' },
        { key: 'User Header', value: creds.userId || 'Auto' },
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
    const baseUrl = resolveBaseUrl(settings);
    return {
      plugin_id: 'workbuddy-proxy',
      action_id: actionId,
      ok: true,
      message: `Credentials ready (${creds.mode}) targeting ${baseUrl}/chat/completions`,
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
