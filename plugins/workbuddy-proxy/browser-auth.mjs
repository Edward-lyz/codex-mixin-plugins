import { authorizedFetch } from './network.mjs';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { clientProfile, authUserAgent } from './client-fingerprint.mjs';
import { egressDeviceRiskHeaders, authStateDeviceRiskHeaders } from './turing.mjs';

const AUTH_SITES = {
  cn: { origin: 'https://copilot.tencent.com', platform: 'workbuddy', profile: clientProfile('cn') },
  intl: { origin: 'https://www.workbuddy.ai', platform: 'workbuddy-ai', profile: clientProfile('intl') },
};

function sessionTokens(tokens, previous = {}) {
  const now = Date.now();
  return {
    ...previous,
    accessToken: tokens.accessToken,
    ...(typeof tokens.refreshToken === 'string' && tokens.refreshToken ? { refreshToken: tokens.refreshToken } : {}),
    ...(typeof tokens.domain === 'string' && tokens.domain ? { domain: tokens.domain } : {}),
    expiresAt: Number(tokens.expiresAt) || (tokens.expiresIn > 0 ? now + tokens.expiresIn * 1000 : 0),
    refreshExpiresAt: Number(tokens.refreshExpiresAt) || (tokens.refreshExpiresIn > 0 ? now + tokens.refreshExpiresIn * 1000 : previous.refreshExpiresAt || 0),
    ...((tokens.deviceToken || tokens.device_token) ? { deviceToken: tokens.deviceToken || tokens.device_token } : {}),
  };
}

async function authRequest(site, region, path, {
  post = false, headers = {}, waiting, timeout = 8000, mixin, existingToken, deviceHeaders,
} = {}) {
  const signal = AbortSignal.timeout(timeout);
  const risk = deviceHeaders ?? await egressDeviceRiskHeaders(mixin, region, path, { existingToken, signal });
  const res = await authorizedFetch("provider", `${site.origin}/v2/plugin/${path}`, {
    method: post ? 'POST' : 'GET',
    headers: {
      Accept: 'application/json', 'Content-Type': 'application/json',
      'User-Agent': authUserAgent(site.profile), ...risk, ...headers,
    },
    body: post ? '{}' : undefined,
    signal,
    redirect: 'error',
  });
  const body = await res.json().catch(() => null);
  const code = Number(body?.code);
  if (waiting && (code === waiting || res.status === 408 || res.status === 429)) return null;
  if (!res.ok || code !== 0) {
    throw new Error(`WorkBuddy sign-in request failed (HTTP ${res.status}${code ? `, code ${code}` : ''}).`);
  }
  return body.data;
}

export async function beginBrowserAuth({ mixin }) {
  const region = mixin.option('region') === 'intl' ? 'intl' : 'cn';
  const site = AUTH_SITES[region];
  const deviceHeaders = await authStateDeviceRiskHeaders(mixin, region);
  const response = await authRequest(site, region, `auth/state?platform=${site.platform}`, {
    post: true,
    mixin,
    deviceHeaders,
    headers: {
      'X-Custom-Channel-Id': 'unknown',
      'X-No-Authorization': 'true', 'X-No-User-Id': 'true',
      'X-No-Enterprise-Id': 'true', 'X-No-Department-Info': 'true',
    },
  });
  if (typeof response?.state !== 'string' || !response.state || typeof response.authUrl !== 'string') {
    throw new Error('WorkBuddy did not provide a browser sign-in page.');
  }
  let url;
  try {
    url = new URL(response.authUrl);
  } catch {
    throw new Error('WorkBuddy returned an invalid browser sign-in URL.');
  }
  url.searchParams.set('version', site.profile.appVersion);
  url.searchParams.set('loginSessionId', randomBytes(16).toString('hex'));
  return { url: url.toString(), state: response.state };
}

async function poll(site, region, path, waiting, deadline, { headers = {}, mixin, existingToken } = {}) {
  while (Date.now() < deadline) {
    const data = await authRequest(site, region, path, { headers, waiting, mixin, existingToken });
    if (data && Object.keys(data).length) return data;
    await delay(1500);
  }
  throw new Error('WorkBuddy browser sign-in timed out. Open Browser Sign-in again to retry.');
}

async function browserEnterpriseId(site, region, session, account, mixin) {
  const id = typeof account.enterpriseId === 'string' ? account.enterpriseId.trim() : '';
  const type = String(account.type ?? '').trim().toLowerCase();
  if (id || !type || type === 'personal') return id;

  const result = await authRequest(site, region, 'accounts', {
    headers: { Authorization: `Bearer ${session.accessToken}`, 'X-Domain': session.domain },
    timeout: 5000, mixin, existingToken: session.deviceToken || session.device_token,
  });
  const teams = (Array.isArray(result?.accounts) ? result.accounts : []).filter((entry) =>
    entry?.uid === account.uid && typeof entry.enterpriseId === 'string' && entry.enterpriseId.trim());
  const sameType = teams.filter((entry) => String(entry.type ?? '').trim().toLowerCase() === type);
  const candidates = sameType.length ? sameType : teams;
  const lastLogin = candidates.filter((entry) => entry.lastLogin);
  const selected = candidates.length === 1 ? candidates[0] : lastLogin.length === 1 ? lastLogin[0] : null;
  if (selected) return selected.enterpriseId.trim();
  throw new Error('WorkBuddy did not identify the enterprise selected during sign-in. Choose an account and sign in again.');
}

export async function completeBrowserAuth({ mixin, input }) {
  const region = mixin.option('region') === 'intl' ? 'intl' : 'cn';
  const site = AUTH_SITES[region];
  const deadline = Date.now() + 180_000;
  const query = `state=${encodeURIComponent(input?.state)}`;
  const tokens = await poll(site, region, `auth/token?${query}`, 11217, deadline, { mixin });
  if (typeof tokens.accessToken !== 'string' || !tokens.accessToken) {
    throw new Error('WorkBuddy did not return a sign-in token.');
  }
  const session = sessionTokens(tokens, { domain: new URL(site.origin).host });
  const account = await poll(site, region, `login/account?${query}`, 12151, deadline, {
    mixin, existingToken: session.deviceToken || session.device_token,
    headers: {
      Authorization: `Bearer ${session.accessToken}`, 'X-Domain': session.domain,
      'X-No-User-Id': 'true', 'X-No-Enterprise-Id': 'true',
    },
  });
  if (typeof account.uid !== 'string' || !account.uid.trim()) {
    throw new Error('WorkBuddy did not provide an account ID.');
  }
  return {
    ...session,
    userId: account.uid,
    enterpriseId: await browserEnterpriseId(site, region, session, account, mixin),
  };
}

export async function refreshBrowserAuth({ mixin }) {
  const region = mixin.option('region') === 'intl' ? 'intl' : 'cn';
  const site = AUTH_SITES[region];
  const session = JSON.parse(mixin.credentials.get(`browser_session_${region}`));
  const tokens = await authRequest(site, region, 'auth/token/refresh', {
    post: true,
    mixin,
    existingToken: session.deviceToken || session.device_token,
    headers: {
      'X-Refresh-Token': session.refreshToken, 'X-Auth-Refresh-Source': 'plugin', 'X-Domain': session.domain,
      ...(session.enterpriseId ? { 'X-Enterprise-Id': session.enterpriseId, 'X-Tenant-Id': session.enterpriseId } : {}),
    },
  });
  if (typeof tokens?.accessToken !== 'string' || !tokens.accessToken) {
    throw new Error('WorkBuddy did not renew the browser session.');
  }
  return sessionTokens(tokens, session);
}
