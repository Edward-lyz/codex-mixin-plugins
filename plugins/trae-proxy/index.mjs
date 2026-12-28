// Trae provider plugin for Codex Mixin (node_stdio, plugin API 1.1).
// Self-managed transport (provider.fetch): translates OpenAI chat requests
// to Trae's llm_utils_chat protocol and converts its SSE back to OpenAI SSE.

import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { MixinError, serve } from './mixin-sdk.mjs';
import { runAgentTask } from './agent-task.mjs';
import {
  CONSTANTS, buildLoginUrl, createSseConverter, dailyCheckin, deviceKeyPair,
  exchangeAuthCode, fetchModels, fetchQuotaWindows, fetchUserInfo,
  newDeviceId, newMachineId, parseCallbackParams, pkcePair, requestLoginGuidance,
  refreshSession,
} from './trae.mjs';

const PLUGIN_ID = 'trae-proxy';
const AUTH_EXPIRY_MS = 300_000;

function variantOf(mixin) {
  return mixin.option('variant') === 'solo' ? 'solo' : 'cn';
}
function sessionKey(mixin) {
  return `session_${variantOf(mixin)}`;
}
function loadSession(mixin) {
  const raw = mixin.credentials.get(sessionKey(mixin));
  if (!raw) return null;
  try {
    const session = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!session?.accessToken) return null;
    return { variant: variantOf(mixin), ...session };
  } catch {
    return null;
  }
}
function requireSession(mixin) {
  const session = loadSession(mixin);
  if (!session) throw new Error('Trae is signed out. Use Browser Sign-in in the plugin page first.');
  return session;
}
function credentialUpdate(mixin, input, session) {
  return {
    credential_update: {
      key: sessionKey(mixin),
      value: JSON.stringify(session),
      expires_at_ms: session.expiresAt ? session.expiresAt * 1000 : null,
      expected_revision: input?.credential_revision,
    },
  };
}

// --- Browser sign-in: local 127.0.0.1 callback listener --------------------
// Trae's login page only accepts auth_callback_url of the form
// http://127.0.0.1:<port>/authorize, so the plugin opens a one-shot listener
// in auth.begin and auth.complete waits for the browser redirect.

let pendingLogin = null;

function startCallbackListener() {
  return new Promise((resolve, reject) => {
    let settle;
    const callback = new Promise((res) => { settle = res; });
    const server = createServer((req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      if (url.pathname !== '/authorize') {
        res.writeHead(404).end();
        return;
      }
      const params = parseCallbackParams(url.searchParams);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html><body><h2>Trae 登录完成</h2><p>可以关闭此页面，回到 Mixin。</p></body></html>');
      settle(params);
    });
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port, callback });
    });
  });
}

async function authBegin({ mixin, input }) {
  if (input?.purpose !== sessionKey(mixin)) throw new MixinError('invalid_input', 'invalid_input');
  if (pendingLogin) {
    pendingLogin.server.close();
    pendingLogin = null;
  }
  const variant = variantOf(mixin);
  const machineId = newMachineId();
  const deviceId = newDeviceId();
  const { verifier, challenge } = pkcePair();
  const keys = deviceKeyPair();
  const { server, port, callback } = await startCallbackListener();
  const loginTraceId = randomUUID();
  const loginHost = await requestLoginGuidance(loginTraceId);
  pendingLogin = {
    server, callback, variant, machineId, deviceId,
    codeVerifier: verifier, ...keys,
    deadline: Date.now() + AUTH_EXPIRY_MS,
  };
  const url = buildLoginUrl({
    variant, callbackUrl: `http://127.0.0.1:${port}/authorize`,
    machineId, deviceId, challenge, loginHost, loginTraceId,
  });
  return { authorization_url: url, state: loginTraceId, expires_at_ms: Date.now() + AUTH_EXPIRY_MS };
}

async function authComplete({ mixin, input }) {
  if (input?.purpose !== sessionKey(mixin)) throw new MixinError('invalid_input', 'invalid_input');
  const pending = pendingLogin;
  if (!pending) throw new Error('No Trae sign-in in progress. Start Browser Sign-in again.');
  pendingLogin = null;
  try {
    const timeout = new Promise((_, reject) => {
      setTimeout(() => reject(new Error('Trae sign-in timed out. Start Browser Sign-in again.')),
        Math.max(1000, pending.deadline - Date.now()));
    });
    const params = await Promise.race([pending.callback, timeout]);
    if (params.error) throw new Error(`Trae sign-in failed: ${params.error}`);
    let tokens;
    if (params.authCode) {
      tokens = await exchangeAuthCode({
        variant: pending.variant, authCode: params.authCode,
        codeVerifier: pending.codeVerifier, machineId: pending.machineId,
        deviceId: pending.deviceId, publicKeyPem: pending.publicKeyPem,
      });
    } else if (params.refreshToken) {
      tokens = await refreshSession({
        variant: pending.variant, refreshToken: params.refreshToken, accessToken: '',
      });
    } else {
      throw new Error('Trae sign-in returned no auth code. Please retry.');
    }
    const session = {
      variant: pending.variant,
      accessToken: tokens.accessToken || tokens.refreshToken,
      refreshToken: tokens.refreshToken,
      expiresAt: tokens.expiresAt || 0,
      apiHost: tokens.apiHost || CONSTANTS.oauthHosts[0],
      machineId: pending.machineId,
      deviceId: pending.deviceId,
      devicePublicKey: pending.publicKeyPem,
      devicePrivateKey: pending.privateKeyPem,
      uid: '', nickname: '', enterpriseId: '',
    };
    const info = await fetchUserInfo(session);
    Object.assign(session, info);
    if (!session.uid && params.identity?.uid) Object.assign(session, params.identity);
    return credentialUpdate(mixin, input, session);
  } finally {
    pending.server.close();
  }
}

async function authRefresh({ mixin, input }) {
  if (input?.purpose !== sessionKey(mixin)) throw new MixinError('invalid_input', 'invalid_input');
  const session = requireSession(mixin);
  if (!session.refreshToken) throw new MixinError('credential_expired', 'credential_expired');
  const next = await refreshSession(session);
  return credentialUpdate(mixin, input, next);
}

async function authCheckin({ mixin, input }) {
  if (mixin.option('auto_checkin') !== true) throw new MixinError('invalid_input', 'invalid_input');
  const session = requireSession(mixin);
  const result = await dailyCheckin(session);
  return {
    outcome: result.outcome,
    ...(result.credit ? { credit: result.credit } : {}),
  };
}

// --- Provider ---------------------------------------------------------------

async function listModels({ mixin }) {
  const session = requireSession(mixin);
  return { models: await fetchModels(session) };
}

async function fetchQuota({ mixin }) {
  const session = loadSession(mixin);
  if (!session) return { windows: [{ quota_id: 'trae-credits', label: 'Trae 积分/额度', unit: 'credits', error: 'signed out' }] };
  return { windows: await fetchQuotaWindows(session) };
}

async function providerFetch({ mixin, input, signal }) {
  const session = requireSession(mixin);
  const body = input?.body || {};
  return runAgentTask({ session, body, signal, createSseConverter });
}

async function actionRun({ mixin, input }) {
  const actionId = input?.action_id;
  if (actionId === 'daily_checkin') {
    const session = requireSession(mixin);
    const result = await dailyCheckin(session);
    const labels = {
      claimed: '签到成功', done: '今日已签到', inactive: '当前没有签到活动',
      credential_expired: '登录已失效，请重新登录',
      action_required: '签到被上游拒绝（9074），请在 Trae 客户端手动签到',
      failed: '签到失败，请稍后重试',
    };
    return {
      ok: ['claimed', 'done'].includes(result.outcome),
      message: (labels[result.outcome] || result.outcome) + (result.credit ? `（+${result.credit} 积分）` : ''),
    };
  }
  if (actionId === 'test_auth') {
    const session = requireSession(mixin);
    const models = await fetchModels(session);
    return { ok: true, message: `Trae 登录有效，可用模型 ${models.length} 个。` };
  }
  if (actionId === 'refresh_quota') {
    const { windows } = await fetchQuota({ mixin });
    const w = windows[0];
    const dbg = w?.debug;
    const dbgText = dbg && dbg.length
      ? ' | ' + dbg.map((d) => `${d.endpoint}=>${d.status ?? d.thrown} ${(d.body || d.thrown || '').slice(0, 120)}`).join('; ')
      : '';
    return {
      ok: !w?.error,
      message: w?.error ? `额度查询失败${dbgText}` : `Trae 剩余额度 ${w.remaining ?? w.balance}`,
      data: { windows },
    };
  }
  throw new MixinError('invalid_input', 'invalid_input');
}

async function uiRender({ mixin }) {
  const session = loadSession(mixin);
  return {
    title: 'Trae',
    blocks: [{
      type: 'key_values',
      title: '账号',
      items: [
        { key: '版本', value: variantOf(mixin) === 'solo' ? 'Trae SOLO CN' : 'Trae CN' },
        { key: '登录状态', value: session ? `已登录${session.nickname ? `（${session.nickname}）` : ''}` : '未登录' },
        { key: '自动签到', value: mixin.option('auto_checkin') === true ? '已开启' : '已关闭' },
      ],
    }],
  };
}

serve({
  handlers: {
    'auth.begin': authBegin,
    'auth.complete': authComplete,
    'auth.refresh': authRefresh,
    'auth.checkin': authCheckin,
    'provider.list_models': listModels,
    'provider.fetch_quota': fetchQuota,
    'provider.fetch': providerFetch,
    'action.run': actionRun,
    'ui.render': uiRender,
  },
  capabilities: [
    'provider.http@1', 'provider.fetch@1', 'auth.browser@1', 'auth.refresh@1',
    'auth.checkin@1', 'ui.view@1', 'ui.action@1', 'host.log@1',
  ],
  required: ['provider.http@1', 'provider.fetch@1'],
  actions: ['daily_checkin', 'test_auth', 'refresh_quota'],
  requireCallId: true,
  publicErrorMessage: (err) => String(err?.message || 'Trae operation failed').slice(0, 300),
});
