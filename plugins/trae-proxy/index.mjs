// Trae provider plugin for Codex Mixin (node_stdio, plugin API 1.1).
// Self-managed transport (provider.fetch): translates OpenAI chat requests
// to Trae's llm_utils_chat protocol and converts its SSE back to OpenAI SSE.

import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { MixinError, serve } from './mixin-sdk.mjs';
import { SESSION_KEY, credentialUpdate, deliveredSlots, loadSessionWithSource } from './session.mjs';
import {
  CONSTANTS, boundExchange, buildLoginUrl, buildPreparedRequest, dailyCheckin,
  deviceKeyPair, ensureModelRoutes, exchangeAuthCode, fetchModels,
  fetchQuotaWindows, fetchUserInfo, newDeviceId, newMachineId, normalizeApiHost,
  openChatStream, parseCallbackParams, prepareChatBody, requestLoginGuidance,
  refreshSession, withDeviceShape,
} from './trae.mjs';
import { openV5ChatStream } from './v5.mjs';

const PLUGIN_ID = 'trae-proxy';
const AUTH_EXPIRY_MS = 300_000;

function variantOf(mixin) {
  return mixin.option('variant') === 'solo' ? 'solo' : 'cn';
}
function loadSession(mixin) {
  const { session } = loadSessionWithSource(mixin);
  if (!session) return null;
  // Legacy sessions may carry old-shape device/machine ids; derive the
  // official shape deterministically for request headers. The derived ids
  // persist on the next credential write (auth.refresh / re-login).
  return withDeviceShape({ variant: variantOf(mixin), ...session });
}
function requireSession(mixin) {
  const session = loadSession(mixin);
  if (!session) throw new Error('Trae is signed out. Use Browser Sign-in in the plugin page first.');
  return session;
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
  if (input?.purpose && input.purpose !== SESSION_KEY) throw new MixinError('invalid_input', 'invalid_input');
  if (pendingLogin) {
    pendingLogin.server.close();
    pendingLogin = null;
  }
  const variant = variantOf(mixin);
  const machineId = newMachineId();
  const deviceId = newDeviceId();
  const keys = deviceKeyPair();
  const { server, port, callback } = await startCallbackListener();
  const loginTraceId = randomUUID();
  const loginHost = await requestLoginGuidance(loginTraceId);
  pendingLogin = {
    server, callback, variant, machineId, deviceId,
    ...keys,
    deadline: Date.now() + AUTH_EXPIRY_MS,
  };
  const url = buildLoginUrl({
    callbackUrl: `http://127.0.0.1:${port}/authorize`,
    machineId, deviceId, loginHost, loginTraceId,
  });
  return { authorization_url: url, state: loginTraceId, expires_at_ms: Date.now() + AUTH_EXPIRY_MS };
}

async function authComplete({ mixin, input }) {
  if (input?.purpose && input.purpose !== SESSION_KEY) throw new MixinError('invalid_input', 'invalid_input');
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
    if (params.userJwt?.token) {
      // Preferred: the callback carries a ready userJwt; no code exchange.
      tokens = {
        accessToken: params.userJwt.token,
        refreshToken: params.userJwt.refreshToken || params.refreshToken,
        expiresAt: params.userJwt.tokenExpireAt || 0,
        apiHost: normalizeApiHost(params.host) || CONSTANTS.oauthHosts[0],
      };
    } else if (params.authCode) {
      tokens = await exchangeAuthCode({
        variant: pending.variant, authCode: params.authCode,
        machineId: pending.machineId,
        deviceId: pending.deviceId, publicKeyPem: pending.publicKeyPem,
      });
    } else if (params.refreshToken || params.userJwt?.refreshToken) {
      tokens = await refreshSession({
        variant: pending.variant,
        refreshToken: params.refreshToken || params.userJwt.refreshToken,
        accessToken: '',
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
      ...(params.userJwt?.clientId ? { clientId: params.userJwt.clientId } : {}),
      ...(params.host ? { host: params.host } : {}),
      ...(params.authHost ? { authHost: params.authHost } : {}),
      ...(params.refreshExpireAt ? { refreshExpireAt: params.refreshExpireAt } : {}),
    };
    // Try to bind the session to this device right away; on failure keep
    // the token from the callback (never block sign-in on binding).
    if (session.refreshToken && session.devicePrivateKey) {
      try {
        Object.assign(session, await boundExchange(session));
      } catch { /* keep original token */ }
    }
    const info = await fetchUserInfo(session);
    Object.assign(session, info);
    if (!session.uid && params.identity?.uid) {
      session.uid = params.identity.uid;
      session.enterpriseId = params.identity.enterpriseId || session.enterpriseId;
    }
    if (!session.nickname) {
      session.nickname = params.identity?.nickname || params.identity?.screenName || '';
    }
    return credentialUpdate(input, session);
  } finally {
    pending.server.close();
  }
}

async function authRefresh({ mixin, input }) {
  if (input?.purpose && input.purpose !== SESSION_KEY) throw new MixinError('invalid_input', 'invalid_input');
  const session = requireSession(mixin);
  if (!session.refreshToken) throw new MixinError('credential_expired', 'credential_expired');
  const next = await refreshSession(session);
  return credentialUpdate(input, next);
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

function errorResponse(status, message) {
  return new Response(JSON.stringify({
    error: { message, type: 'upstream_error', code: String(status) },
  }), { status, headers: { 'Content-Type': 'application/json' } });
}

async function providerFetch({ mixin, input, signal }) {
  let session;
  try {
    session = requireSession(mixin);
  } catch (err) {
    return errorResponse(401, String(err?.message || 'Trae is signed out.'));
  }
  const body = input?.body || {};
  const model = String(body.model || CONSTANTS.defaultModel);
  await ensureModelRoutes(session);
  const upstreamBody = prepareChatBody(body, session);
  if (!upstreamBody.messages.length) {
    return errorResponse(400,
      'Trae plugin received an empty conversation (no messages/input). ' +
      'If this persists, report the client and request shape to the plugin author.');
  }
  // v5 sealed channel first (v3 llm_utils_chat answers 4011 to
  // non-official clients since 2026-12-26); HTTP 404 on v5 falls back to
  // the legacy v3 stream. Upstream errors come back as mapped JSON errors.
  return openV5ChatStream({
    session, body: upstreamBody, model, signal,
    fallbackV3: () => openChatStream({ session, body: upstreamBody, model, signal }),
  });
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
    return {
      ok: !w?.error,
      message: w?.error ? '额度查询失败' : `Trae 剩余额度 ${w.remaining ?? w.balance}`,
      data: { windows },
    };
  }
  throw new MixinError('invalid_input', 'invalid_input');
}

async function uiRender({ mixin }) {
  const { session, source } = loadSessionWithSource(mixin);
  const slots = deliveredSlots(mixin);
  return {
    title: 'Trae',
    blocks: [{
      type: 'key_values',
      title: '账号',
      items: [
        { key: '版本', value: variantOf(mixin) === 'solo' ? 'Trae SOLO CN' : 'Trae CN' },
        // ui.render cannot be credential-scoped (host validator rejects it),
        // so this view usually cannot see the session. Do not claim signed
        // out; the Test Auth action (action.run/test_auth, credential-scoped)
        // is the source of truth.
        { key: '登录状态', value: session ? `已登录${session.nickname ? `（${session.nickname}）` : ''}` : '点 Test Auth & Models 验证（本页无凭证权限）' },
        { key: '自动签到', value: mixin.option('auto_checkin') === true ? '已开启' : '已关闭' },
        { key: '诊断', value: `session 来源: ${source || '无'}；宿主下发槽位: ${slots.length ? slots.join(', ') : '无'}` },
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
    'provider.prepare_request': async ({ mixin, input }) => {
      const session = requireSession(mixin);
      await ensureModelRoutes(session);
      return buildPreparedRequest(session, input?.model_id);
    },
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
