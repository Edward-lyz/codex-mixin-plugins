import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { handlers, loadState } from './index.mjs';
import { setGrants } from './network.mjs';
import { MixinError, createPlugin, serve } from './mixin-sdk.mjs';

const support = new Set([
  'provider.http@1', 'provider.selected_credential@1', 'auth.browser@1', 'auth.refresh@1', 'auth.checkin@1',
  'ui.view@1', 'ui.action@1', 'host.log@1', 'host.credentials.status@1',
  'provider.account_pool@1',
]);
const rpcActions = ['daily_checkin', 'test_auth', 'refresh_quota'];
const actionLabels = { test_auth: 'Credential check', daily_checkin: 'Daily check-in', refresh_quota: 'Quota refresh' };
const AUTH_EXPIRY_MS = 180000;
const outcomes = {
  claimed: '签到成功', done: '已签到', ready: '可以签到', busy: '正在签到',
  inactive: '当前没有签到活动', ineligible: '当前账户不符合活动条件', unsupported: '请检查个人账户登录、活动资格和本操作的凭据授权',
  credential_expired: '登录已失效，请重新登录', action_required: '签到访问被拒绝，请检查个人账户权限后手动重试',
  failed: '签到失败，请检查登录状态和网络后重试',
};

function publicWindows(rows) {
  return (rows || []).map((row) => {
    const out = {};
    for (const key of ['quota_id', 'label', 'unit', 'limit', 'used', 'remaining', 'reset_at',
      'kind', 'balance', 'credits', 'free', 'marker', 'outlasts', 'runs_out_at', 'runs_out']) {
      if (row[key] !== undefined) out[key] = row[key];
    }
    if (row.sessions) {
      out.sessions = { used: row.sessions.used, limit: row.sessions.limit, reset_at: row.sessions.reset_at };
    }
    if (row.error) out.error = 'WorkBuddy quota unavailable.';
    return out;
  });
}

function regionOf(mixin) {
  return mixin.option('region') === 'intl' ? 'intl' : 'cn';
}

function sessionKey(mixin) {
  return `browser_session_${regionOf(mixin)}`;
}

// The retired desktop sign-in setting must never read the local user directory
// again, even if a host still sends use_desktop_auth in wire settings.
function withoutDesktopAuth(mixin) {
  const option = (providerOrKey, maybeKey) => {
    if (maybeKey === undefined) {
      return providerOrKey === 'use_desktop_auth' ? undefined : mixin.option(providerOrKey);
    }
    const value = mixin.option(providerOrKey, maybeKey);
    return String(maybeKey) === 'use_desktop_auth' ? undefined : value;
  };
  const options = (provider) => {
    const out = mixin.options(provider);
    delete out.use_desktop_auth;
    return out;
  };
  return Object.freeze({
    ...mixin,
    option,
    options,
    config: Object.freeze({ get: () => Object.freeze(options()) }),
  });
}

function createSdkHandlers(methods, usesHostCheckin, checkinStatusLabel = (host) => (host.option('auto_checkin') === true ? '已开启' : '已关闭')) {
  const wrap = (handler) => ({ mixin, input, signal }) => handler({
    mixin: withoutDesktopAuth(mixin), input, signal, hostCheckin: usesHostCheckin(),
  });
  return {
    'auth.begin': wrap(async ({ mixin, input }) => {
      const key = sessionKey(mixin);
      if (input?.purpose !== key) throw new MixinError('invalid_input', 'invalid_input');
      const { url, state } = await methods['auth.begin']({ mixin, input });
      return { authorization_url: url, state, expires_at_ms: Date.now() + AUTH_EXPIRY_MS };
    }),
    'auth.complete': wrap(async ({ mixin, input }) => {
      const key = sessionKey(mixin);
      if (input?.purpose !== key) throw new MixinError('invalid_input', 'invalid_input');
      const session = await methods['auth.complete']({ mixin, input });
      if (!session?.accessToken || !session?.userId) throw new MixinError('credential_expired', 'credential_expired');
      return {
        credential_update: {
          key,
          value: JSON.stringify(session),
          expires_at_ms: session.expiresAt || null,
          expected_revision: input?.credential_revision,
        },
      };
    }),
    'auth.refresh': wrap(async ({ mixin, input }) => {
      const key = sessionKey(mixin);
      if (input?.purpose !== key) throw new MixinError('invalid_input', 'invalid_input');
      const session = await methods['auth.refresh']({ mixin, input });
      if (!session?.accessToken || !session?.userId) throw new MixinError('credential_expired', 'credential_expired');
      return {
        credential_update: {
          key,
          value: JSON.stringify(session),
          expires_at_ms: session.expiresAt || null,
          expected_revision: input?.credential_revision,
        },
      };
    }),
    'auth.checkin': wrap(async ({ mixin, input, signal }) => {
      const key = input?.purpose;
      // A scheduled invocation must still belong to the enabled login the
      // host bound to this call. Manual actions have their own grants.
      if (mixin.option('auto_checkin') !== true || !mixin.account() ||
          input?.account_ref !== mixin.account() ||
          (key !== sessionKey(mixin) && key !== 'access_token') || !mixin.credentials.get(key)) {
        throw new MixinError('invalid_input', 'invalid_input');
      }
      const result = await methods['auth.checkin']({ mixin, input, signal });
      const outcome = Object.hasOwn(outcomes, result?.outcome) && result.outcome !== 'ready' ? result.outcome : 'failed';
      const credit = Number.isFinite(result?.credit) ? result.credit : undefined;
      const streak = Number.isSafeInteger(result?.streak) && result.streak >= 0 ? result.streak : undefined;
      return { outcome, ...(credit === undefined ? {} : { credit }), ...(streak === undefined ? {} : { streak }) };
    }),
    'provider.prepare_request': wrap(async ({ mixin, input, hostCheckin }) => {
      try {
        return await methods['provider.prepare_request']({ mixin, input, hostCheckin });
      } catch (err) {
        const key = sessionKey(mixin);
        if (mixin.credentials.get(key) && String(err?.message || '').includes('session has expired')) {
          throw new MixinError('credential_expired', 'credential_expired');
        }
        throw err;
      }
    }),
    'provider.list_models': wrap(({ mixin, input }) => methods['provider.list_models']({ mixin, input })),
    'provider.fetch_quota': wrap(async ({ mixin, input, hostCheckin }) => {
      const result = await methods['provider.fetch_quota']({ mixin, input, hostCheckin });
      return { windows: publicWindows(result.windows) };
    }),
    'ui.render': wrap(async ({ mixin }) => {
      const state = loadState();
      return {
        title: 'WorkBuddy',
        blocks: [{
          type: 'key_values',
          title: 'Account',
          items: [
            { key: 'Region', value: regionOf(mixin) },
            { key: 'Last model sync', value: String(state.last_models_count ?? 'Not synced') },
            { key: '自动签到', value: checkinStatusLabel(mixin) },
            { key: '最近签到记录（本安装）', value: state.last_checkin && Object.hasOwn(outcomes, state.last_checkin.outcome)
              ? `${state.last_checkin.day} · ${state.last_checkin.region} · ${outcomes[state.last_checkin.outcome]}` : '暂无记录' },
          ],
        }],
      };
    }),
    'action.run': wrap(async ({ mixin, input, hostCheckin }) => {
      if (!rpcActions.includes(input?.action_id)) throw new MixinError('invalid_input', 'invalid_input');
      const result = await methods['action.run']({ mixin, input, hostCheckin });
      const ok = result.ok === true;
      const daily = result.data?.checkin;
      const outcome = Object.hasOwn(outcomes, daily?.outcome) ? daily.outcome : null;
      const credit = Number.isFinite(daily?.credit) ? daily.credit : undefined;
      return {
        ok,
        message: input.action_id === 'daily_checkin' && outcome
          ? outcomes[outcome] + (credit ? `（+${credit} 积分）` : '')
          : `${actionLabels[input.action_id]}${ok ? ' completed.' : ' unavailable.'}`,
        ...(Array.isArray(result.data?.windows) ? { data: {
          windows: publicWindows(result.data.windows),
          ...(outcome ? { checkin: { outcome, credit } } : {}),
        } } : {}),
      };
    }),
  };
}

function createOptions(methods) {
  let hostCheckin = false;
  let hostCheckinGranted = true;
  const checkinStatusLabel = (host) => {
    if (host.option('auto_checkin') !== true) return '已关闭';
    if (hostCheckin && !hostCheckinGranted) return '已开启（未授予签到权限或凭据，请在插件权限中批准）';
    return '已开启';
  };
  return {
    handlers: createSdkHandlers(methods, () => hostCheckin, checkinStatusLabel),
    capabilities: [...support],
    required: ['provider.http@1', 'provider.selected_credential@1'],
    actions: rpcActions,
    requireCallId: true,
    publicErrorMessage: 'WorkBuddy operation failed',
    onHandshake: ({ params }) => {
      setGrants(params?.grants);
      // 1.1 requires an independent check-in grant. Keep the old implicit
      // trigger only for the 1.0 host, which cannot negotiate that permission.
      hostCheckin = params.api?.minor >= 1;
      const offered = Array.isArray(params?.offered) ? params.offered : [];
      const creds = params?.grants?.credentials;
      const hasCheckinCreds = creds === undefined
        || (Array.isArray(creds['auth.checkin']) && creds['auth.checkin'].length > 0);
      hostCheckinGranted = !hostCheckin || (offered.includes('auth.checkin@1') && hasCheckinCreds);
    },
  };
}

export function createDispatch(methods = handlers) {
  return createPlugin(createOptions(methods));
}

if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  serve(createOptions(handlers));
}
